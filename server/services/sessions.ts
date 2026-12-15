import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerDb } from '../lib/env';
import { constantTimeEqualHex, generateOpaqueToken, hashToken, sha256Hex } from '../lib/crypto';
import {
  buildSessionCookie,
  clearSessionCookie,
  getIpHash,
  getUserAgentLabel,
  parseCookies,
  SESSION_COOKIE_NAME,
} from '../lib/http';

export interface ActiveSessionContext {
  sessionId: string;
  userId: string;
  email: string;
  role: 'admin' | 'teacher' | 'student' | 'hod' | 'parent';
  profileStatus: string;
  aalLevel: 'aal1' | 'aal2';
  isRestricted: boolean;
  pendingChallengeId: string | null;
  csrfToken: string;
  deviceHash: string;
  createdAt: string;
}

export async function createServerSession(params: {
  req: IncomingMessage;
  res: ServerResponse;
  userId: string;
  deviceFingerprint?: string;
  aalLevel?: 'aal1' | 'aal2';
  isRestricted?: boolean;
  pendingChallengeId?: string | null;
  rememberMe?: boolean;
}): Promise<{ sessionId: string; csrfToken: string }> {
  const db = getServerDb();

  const { data: settings } = await db
    .from('institution_settings')
    .select('auth_session_idle_minutes, auth_session_max_hours')
    .limit(1)
    .maybeSingle();

  const idleMinutes = Number(settings?.auth_session_idle_minutes ?? 120);
  const maxHours = params.rememberMe === false ? 8 : Number(settings?.auth_session_max_hours ?? 24);

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const csrfToken = generateOpaqueToken(24);
  const ua = getUserAgentLabel(params.req);
  const deviceHash = sha256Hex(`dev:${params.userId}:${params.deviceFingerprint || ua}`);
  const ipHash = getIpHash(params.req);

  const now = Date.now();
  const idleExpiresAt = new Date(now + idleMinutes * 60_000).toISOString();
  const absoluteExpiresAt = new Date(now + maxHours * 3_600_000).toISOString();

  const { data, error } = await db
    .from('auth_sessions')
    .insert({
      user_id: params.userId,
      token_hash: tokenHash,
      csrf_token: csrfToken,
      device_hash: deviceHash,
      device_label: ua,
      ip_hash: ipHash,
      aal_level: params.aalLevel ?? 'aal1',
      is_restricted: Boolean(params.isRestricted),
      pending_challenge_id: params.pendingChallengeId ?? null,
      idle_expires_at: idleExpiresAt,
      absolute_expires_at: absoluteExpiresAt,
    })
    .select('id')
    .single();

  if (error || !data) {
    throw new Error('Failed to persist session');
  }

  const maxAgeSeconds = params.isRestricted ? 600 : maxHours * 3600;
  params.res.setHeader('Set-Cookie', buildSessionCookie(rawToken, maxAgeSeconds, params.req));
  return { sessionId: data.id, csrfToken };
}

export async function getSessionFromRequest(
  req: IncomingMessage,
  options?: { allowRestricted?: boolean; touchActivity?: boolean }
): Promise<ActiveSessionContext | null> {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const db = getServerDb();
  const tokenHash = hashToken(rawToken);

  const { data: sessionRow } = await db
    .from('auth_sessions')
    .select('*')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!sessionRow) return null;
  if (sessionRow.revoked_at) return null;

  const now = new Date();
  if (new Date(sessionRow.idle_expires_at) <= now || new Date(sessionRow.absolute_expires_at) <= now) {
    await db
      .from('auth_sessions')
      .update({ revoked_at: now.toISOString(), revoked_reason: 'Expired' })
      .eq('id', sessionRow.id);
    return null;
  }

  if (sessionRow.is_restricted && !options?.allowRestricted) {
    return null;
  }

  const { data: profile } = await db
    .from('profiles')
    .select('id, email, role, status')
    .eq('id', sessionRow.user_id)
    .maybeSingle();

  if (!profile) return null;

  // Immediately reject sessions belonging to suspended/disabled users
  if (['suspended', 'inactive', 'disabled'].includes(profile.status)) {
    await db
      .from('auth_sessions')
      .update({ revoked_at: now.toISOString(), revoked_reason: 'Account suspended/disabled' })
      .eq('id', sessionRow.id);
    return null;
  }

  if (options?.touchActivity !== false) {
    const lastActiveMs = new Date(sessionRow.last_activity_at).getTime();
    // Skip redundant DB write when session activity was updated within the last 5 minutes
    if (now.getTime() - lastActiveMs > 5 * 60_000) {
      const { data: settings } = await db
        .from('institution_settings')
        .select('auth_session_idle_minutes')
        .limit(1)
        .maybeSingle();
      const idleMinutes = Number(settings?.auth_session_idle_minutes ?? 120);
      await db
        .from('auth_sessions')
        .update({
          last_activity_at: now.toISOString(),
          idle_expires_at: new Date(now.getTime() + idleMinutes * 60_000).toISOString(),
        })
        .eq('id', sessionRow.id);
    }
  }

  return {
    sessionId: sessionRow.id,
    userId: profile.id,
    email: profile.email,
    role: profile.role,
    profileStatus: profile.status,
    aalLevel: sessionRow.aal_level === 'aal2' ? 'aal2' : 'aal1',
    isRestricted: Boolean(sessionRow.is_restricted),
    pendingChallengeId: sessionRow.pending_challenge_id ?? null,
    csrfToken: sessionRow.csrf_token,
    deviceHash: sessionRow.device_hash,
    createdAt: sessionRow.created_at,
  };
}

export function verifyCsrfHeader(req: IncomingMessage, session: ActiveSessionContext): boolean {
  const headerVal = req.headers['x-attendify-csrf'];
  const provided = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (!provided) return false;
  return constantTimeEqualHex(provided, session.csrfToken);
}

export async function promoteRestrictedSession(params: {
  req: IncomingMessage;
  res: ServerResponse;
  sessionId: string;
  userId: string;
  aalLevel: 'aal1' | 'aal2';
  rememberMe?: boolean;
}): Promise<{ newSessionId: string; csrfToken: string }> {
  const db = getServerDb();
  // Rotate token (prevents session fixation)
  await db
    .from('auth_sessions')
    .update({ revoked_at: new Date().toISOString(), revoked_reason: 'Rotated after challenge completion' })
    .eq('id', params.sessionId);

  return createServerSession({
    req: params.req,
    res: params.res,
    userId: params.userId,
    aalLevel: params.aalLevel,
    isRestricted: false,
    pendingChallengeId: null,
    rememberMe: params.rememberMe,
  });
}

export async function revokeCurrentSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (rawToken) {
    const db = getServerDb();
    await db
      .from('auth_sessions')
      .update({ revoked_at: new Date().toISOString(), revoked_reason: 'User sign-out' })
      .eq('token_hash', hashToken(rawToken));
  }
  res.setHeader('Set-Cookie', clearSessionCookie(req));
}

export async function revokeUserSessions(
  userId: string,
  exceptSessionId: string | null,
  reason: string
): Promise<number> {
  const db = getServerDb();
  const { data } = await db.rpc('revoke_user_auth_sessions', {
    p_user_id: userId,
    p_except_session_id: exceptSessionId,
    p_reason: reason,
  });
  return Number(data ?? 0);
}
