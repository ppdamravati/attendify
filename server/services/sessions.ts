import type { IncomingMessage, ServerResponse } from 'node:http';
import { getCachedInstitutionSettings, getServerDb } from '../lib/env';
import { constantTimeEqualHex, generateOpaqueToken, hashToken, sha256Hex } from '../lib/crypto';
import { getRedisKeyPrefix, redisDeleteKeys, redisGetJson, redisSetJson } from '../lib/redis';
import * as redisMod from '../lib/redis';

async function safeTouchPresenceHeartbeat(userId: string): Promise<void> {
  try {
    const fn = (redisMod as Record<string, unknown>).touchUserPresenceHeartbeat;
    if (typeof fn === 'function') {
      await (fn as (id: string) => Promise<void>)(userId);
    }
  } catch {
    // Graceful no-op under partial test mocks or Redis hiccups
  }
}
import {
  appendSetCookieHeader,
  buildSessionCookie,
  clearSessionCookie,
  getIpHash,
  getUserAgentLabel,
  parseCookies,
  SESSION_COOKIE_NAME,
} from '../lib/http';

const SESSION_CACHE_TTL_SEC = 60;
const inflightSessionLookups = new Map<string, Promise<ActiveSessionContext | null>>();

function sessionCacheKey(tokenHash: string): string {
  return `${getRedisKeyPrefix()}:sess:${tokenHash}`;
}

interface CachedSessionPayload {
  context: ActiveSessionContext;
  idleExpiresAtMs: number;
  absoluteExpiresAtMs: number;
}

export interface ActiveSessionContext {
  sessionId: string;
  userId: string;
  email: string;
  role: 'admin' | 'teacher' | 'student' | 'hod' | 'parent';
  profileStatus: string;
  aalLevel: 'aal1' | 'aal2';
  hasVerifiedMfa: boolean;
  isRestricted: boolean;
  pendingChallengeId: string | null;
  csrfToken: string;
  deviceHash: string;
  authChannel?: 'web_cookie' | 'native_bearer';
  createdAt: string;
  teacherId?: string | null;
  studentId?: string | null;
  studentDivisionId?: string | null;
  studentAcademicYearId?: string | null;
  studentSemesterId?: string | null;
  studentCourseId?: string | null;
}

export async function createServerSession(params: {
  req: IncomingMessage;
  res: ServerResponse;
  userId: string;
  deviceFingerprint?: string;
  channel?: 'web_cookie' | 'native_bearer';
  aalLevel?: 'aal1' | 'aal2';
  isRestricted?: boolean;
  pendingChallengeId?: string | null;
  rememberMe?: boolean;
  idleMinutes?: number;
  maxHours?: number;
}): Promise<{ sessionId: string; csrfToken: string; accessToken?: string }> {
  const db = getServerDb();

  let idleMinutes = params.idleMinutes;
  let maxHours = params.maxHours;
  if (idleMinutes === undefined || (params.rememberMe !== false && maxHours === undefined)) {
    const settings = await getCachedInstitutionSettings();
    idleMinutes = idleMinutes ?? Number(settings?.auth_session_idle_minutes ?? 120);
    maxHours = params.rememberMe === false ? 8 : (maxHours ?? Number(settings?.auth_session_max_hours ?? 24));
  } else if (params.rememberMe === false) {
    maxHours = 8;
  }

  const effectiveIdle = idleMinutes ?? 120;
  const effectiveMax = maxHours ?? 24;

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const csrfToken = generateOpaqueToken(24);
  const ua = getUserAgentLabel(params.req);
  const deviceHash = sha256Hex(`dev:${params.userId}:${params.deviceFingerprint || ua}`);
  const ipHash = getIpHash(params.req);

  const now = Date.now();
  const idleExpiresAt = new Date(now + effectiveIdle * 60_000).toISOString();
  const absoluteExpiresAt = new Date(now + effectiveMax * 3_600_000).toISOString();

  const channel = params.channel ?? 'web_cookie';

  const { data, error } = await db
    .from('auth_sessions')
    .insert({
      user_id: params.userId,
      token_hash: tokenHash,
      csrf_token: csrfToken,
      device_hash: deviceHash,
      device_label: ua,
      ip_hash: ipHash,
      auth_channel: channel,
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

  if (channel === 'native_bearer') {
    return { sessionId: data.id, csrfToken, accessToken: rawToken };
  }

  // Session-only cookie (omits Max-Age) unless user explicitly opted into persistent login,
  // ensuring closing the browser clears the session cookie automatically.
  const maxAgeSeconds = params.isRestricted ? 600 : params.rememberMe === true ? effectiveMax * 3600 : null;
  appendSetCookieHeader(params.res, buildSessionCookie(rawToken, maxAgeSeconds, params.req));
  return { sessionId: data.id, csrfToken };
}

function extractBearerToken(req: IncomingMessage): string | null {
  const raw = req.headers.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (!header) return null;
  const m = header.match(/^Bearer\s+(\S+)$/i);
  return m?.[1]?.trim() || null;
}

export async function getSessionFromRequest(
  req: IncomingMessage,
  options?: { allowRestricted?: boolean; touchActivity?: boolean }
): Promise<ActiveSessionContext | null> {
  const bearerToken = extractBearerToken(req);
  const cookies = bearerToken ? {} : parseCookies(req);
  const rawToken = bearerToken ?? cookies[SESSION_COOKIE_NAME];
  const expectedChannel: 'native_bearer' | 'web_cookie' = bearerToken ? 'native_bearer' : 'web_cookie';
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const cacheKey = sessionCacheKey(tokenHash);

  if (!options?.allowRestricted) {
    const cached = await redisGetJson<CachedSessionPayload>(cacheKey);
    const nowMs = Date.now();
    if (
      cached?.context &&
      !cached.context.isRestricted &&
      (cached.context.authChannel ?? 'web_cookie') === expectedChannel &&
      cached.idleExpiresAtMs > nowMs &&
      cached.absoluteExpiresAtMs > nowMs &&
      !['suspended', 'inactive', 'disabled'].includes(cached.context.profileStatus)
    ) {
      if (options?.touchActivity !== false) {
        await safeTouchPresenceHeartbeat(cached.context.userId);
      }
      return cached.context;
    }

    const existing = inflightSessionLookups.get(tokenHash);
    if (existing) {
      return existing;
    }
  }

  const resolveFromDb = async (): Promise<ActiveSessionContext | null> => {
    const db = getServerDb();

    const { data: sessionRow } = await db
      .from('auth_sessions')
      .select('*, profile:profiles(id, email, role, status, mfa_totp_factors(verified_at))')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (!sessionRow) return null;
    if (sessionRow.revoked_at) return null;
    const rowChannel = sessionRow.auth_channel === 'native_bearer' ? 'native_bearer' : 'web_cookie';
    if (rowChannel !== expectedChannel) return null;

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

    const embedded = (sessionRow as unknown as {
      profile?:
        | {
            id: string;
            email: string;
            role: ActiveSessionContext['role'];
            status: string;
            mfa_totp_factors?: { verified_at: string | null } | Array<{ verified_at: string | null }> | null;
          }
        | Array<{
            id: string;
            email: string;
            role: ActiveSessionContext['role'];
            status: string;
            mfa_totp_factors?: { verified_at: string | null } | Array<{ verified_at: string | null }> | null;
          }>
        | null;
    }).profile;
    const profile = Array.isArray(embedded) ? embedded[0] : embedded;

    if (!profile) return null;

    // Immediately reject sessions belonging to suspended/disabled users
    if (['suspended', 'inactive', 'disabled'].includes(profile.status)) {
      await db
        .from('auth_sessions')
        .update({ revoked_at: now.toISOString(), revoked_reason: 'Account suspended/disabled' })
        .eq('id', sessionRow.id);
      return null;
    }

    const [roleEntityRes] = await Promise.all([
      profile.role === 'teacher'
        ? db
            .from('teachers')
            .select('id')
            .eq('profile_id', profile.id)
            .eq('approval_status', 'approved')
            .eq('is_active', true)
            .maybeSingle()
        : profile.role === 'student'
          ? db
              .from('students')
              .select('id, division_id, academic_year_id, semester_id, course_id')
              .eq('profile_id', profile.id)
              .eq('verification_status', 'verified')
              .eq('is_active', true)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      options?.touchActivity !== false &&
      now.getTime() - new Date(sessionRow.last_activity_at).getTime() > 60_000
        ? (async () => {
            const settings = await getCachedInstitutionSettings();
            const idleMinutes = Number(settings?.auth_session_idle_minutes ?? 120);
            await db
              .from('auth_sessions')
              .update({
                last_activity_at: now.toISOString(),
                idle_expires_at: new Date(now.getTime() + idleMinutes * 60_000).toISOString(),
              })
              .eq('id', sessionRow.id);
          })()
        : Promise.resolve(),
      options?.touchActivity !== false && !sessionRow.is_restricted
        ? safeTouchPresenceHeartbeat(profile.id)
        : Promise.resolve(),
    ]);

    const mfaNode = profile.mfa_totp_factors;
    const hasVerifiedMfa = Array.isArray(mfaNode)
      ? mfaNode.some((f) => Boolean(f?.verified_at))
      : Boolean(mfaNode?.verified_at);

    const roleData = roleEntityRes?.data as
      | { id?: string; division_id?: string; academic_year_id?: string; semester_id?: string; course_id?: string }
      | null
      | undefined;

    const context: ActiveSessionContext = {
      sessionId: sessionRow.id,
      userId: profile.id,
      email: profile.email,
      role: profile.role,
      profileStatus: profile.status,
      aalLevel: sessionRow.aal_level === 'aal2' ? 'aal2' : 'aal1',
      hasVerifiedMfa,
      isRestricted: Boolean(sessionRow.is_restricted),
      pendingChallengeId: sessionRow.pending_challenge_id ?? null,
      csrfToken: sessionRow.csrf_token,
      deviceHash: sessionRow.device_hash,
      authChannel: rowChannel,
      createdAt: sessionRow.created_at,
      teacherId: profile.role === 'teacher' ? (roleData?.id ?? null) : null,
      studentId: profile.role === 'student' ? (roleData?.id ?? null) : null,
      studentDivisionId: profile.role === 'student' ? (roleData?.division_id ?? null) : null,
      studentAcademicYearId: profile.role === 'student' ? (roleData?.academic_year_id ?? null) : null,
      studentSemesterId: profile.role === 'student' ? (roleData?.semester_id ?? null) : null,
      studentCourseId: profile.role === 'student' ? (roleData?.course_id ?? null) : null,
    };

    if (!context.isRestricted) {
      await redisSetJson(
        cacheKey,
        {
          context,
          idleExpiresAtMs: new Date(sessionRow.idle_expires_at).getTime(),
          absoluteExpiresAtMs: new Date(sessionRow.absolute_expires_at).getTime(),
        } satisfies CachedSessionPayload,
        SESSION_CACHE_TTL_SEC
      );
    }

    return context;
  };

  if (options?.allowRestricted) {
    return resolveFromDb();
  }

  const lookupPromise = resolveFromDb().finally(() => {
    inflightSessionLookups.delete(tokenHash);
  });
  inflightSessionLookups.set(tokenHash, lookupPromise);
  return lookupPromise;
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

  const created = await createServerSession({
    req: params.req,
    res: params.res,
    userId: params.userId,
    aalLevel: params.aalLevel,
    isRestricted: false,
    pendingChallengeId: null,
    rememberMe: params.rememberMe,
  });
  return { newSessionId: created.sessionId, csrfToken: created.csrfToken };
}

export async function revokeCurrentSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const bearerToken = extractBearerToken(req);
  const cookies = parseCookies(req);
  const rawToken = bearerToken ?? cookies[SESSION_COOKIE_NAME];
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    const db = getServerDb();
    await Promise.all([
      db
        .from('auth_sessions')
        .update({ revoked_at: new Date().toISOString(), revoked_reason: 'User sign-out' })
        .eq('token_hash', tokenHash),
      redisDeleteKeys([sessionCacheKey(tokenHash)]),
    ]);
  }
  if (!bearerToken) {
    appendSetCookieHeader(res, clearSessionCookie(req));
  }
}

export async function revokeUserSessions(
  userId: string,
  exceptSessionId: string | null,
  reason: string
): Promise<number> {
  const db = getServerDb();
  const nowIso = new Date().toISOString();
  let hashQuery = db
    .from('auth_sessions')
    .select('id, token_hash')
    .eq('user_id', userId)
    .is('revoked_at', null);
  if (exceptSessionId) {
    hashQuery = hashQuery.neq('id', exceptSessionId);
  }
  const { data: activeRows } = await hashQuery;
  const cacheKeys = ((activeRows ?? []) as Array<{ token_hash: string }>).map((row) =>
    sessionCacheKey(row.token_hash)
  );

  const [{ data }] = await Promise.all([
    db.rpc('revoke_user_auth_sessions', {
      p_user_id: userId,
      p_except_session_id: exceptSessionId,
      p_reason: reason,
    }),
    !exceptSessionId
      ? db
          .from('native_refresh_tokens')
          .update({ revoked_at: nowIso, revoked_reason: reason })
          .eq('user_id', userId)
          .is('revoked_at', null)
      : Promise.resolve(null),
    cacheKeys.length > 0 ? redisDeleteKeys(cacheKeys) : Promise.resolve(0),
  ]);
  return Number(data ?? 0);
}

/**
 * Fail-closed administrator MFA enforcement:
 * Whenever institutional policy requires admin MFA (default: true unless explicitly set to false)
 * OR the admin account has a verified TOTP factor enrolled, access requires BOTH
 * `hasVerifiedMfa === true` AND `aalLevel === 'aal2'`.
 */
export async function isAdminMfaSatisfied(session: ActiveSessionContext): Promise<boolean> {
  if (session.role !== 'admin') return true;
  if (session.hasVerifiedMfa && session.aalLevel === 'aal2') return true;
  if (session.hasVerifiedMfa && session.aalLevel !== 'aal2') return false;

  const settings = await getCachedInstitutionSettings();
  const requireAdminMfa = (settings as { require_admin_mfa?: boolean } | null)?.require_admin_mfa !== false;
  if (requireAdminMfa) {
    return false;
  }
  return true;
}
