import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getCachedInstitutionSettings, getServerConfig, getServerDb } from '../lib/env';
import { hashToken, generateOpaqueToken, sha256Hex } from '../lib/crypto';
import { getIpHash, getUserAgentLabel, logSecurityEvent } from '../lib/http';
import { createServerSession, isAdminMfaSatisfied, revokeUserSessions, type ActiveSessionContext } from './sessions';

export const NATIVE_CLIENT_ID = 'attendify_android';
export const NATIVE_ALLOWED_REDIRECT_URIS = new Set([
  'com.attendify.app://auth/callback',
]);

const AUTH_CODE_TTL_MS = 60_000;
const REFRESH_TOKEN_TTL_DAYS = 30;
const NATIVE_ACCESS_IDLE_MINUTES = 30;
const NATIVE_ACCESS_MAX_HOURS = 8;

export function isValidNativeRedirectUri(uri: string): boolean {
  return NATIVE_ALLOWED_REDIRECT_URIS.has(uri.trim());
}

export function isValidPkceChallenge(challenge: string): boolean {
  return /^[A-Za-z0-9_-]{43,128}$/.test(challenge);
}

export function isValidPkceVerifier(verifier: string): boolean {
  return /^[A-Za-z0-9._~-]{43,128}$/.test(verifier);
}

export function computePkceS256Challenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

export function verifyKeystoreEcdsaSignature(params: {
  publicKeySpkiBase64: string;
  challenge: string;
  signatureBase64: string;
}): { ok: boolean; error?: string } {
  try {
    const spkiBuf = Buffer.from(params.publicKeySpkiBase64.trim(), 'base64');
    const sigBuf = Buffer.from(params.signatureBase64.trim(), 'base64');
    if (spkiBuf.length < 40 || spkiBuf.length > 512 || sigBuf.length < 32 || sigBuf.length > 256) {
      return { ok: false, error: 'Invalid hardware key or signature length.' };
    }
    const pubKey = crypto.createPublicKey({ key: spkiBuf, format: 'der', type: 'spki' });
    if (pubKey.asymmetricKeyType !== 'ec') {
      return { ok: false, error: 'Unsupported Keystore key algorithm (ECDSA P-256 required).' };
    }
    const valid = crypto.verify('sha256', Buffer.from(params.challenge, 'utf8'), pubKey, sigBuf);
    if (!valid) {
      return { ok: false, error: 'Device cryptographic signature verification failed.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Malformed Android Keystore public key or signature.' };
  }
}

export async function createNativeAuthorizationCode(params: {
  req: IncomingMessage;
  session: ActiveSessionContext;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
}): Promise<{ ok: true; redirectUrl: string } | { ok: false; status: number; error: string }> {
  if (params.clientId !== NATIVE_CLIENT_ID) {
    return { ok: false, status: 400, error: 'Unknown native application client identifier.' };
  }
  if (!isValidNativeRedirectUri(params.redirectUri)) {
    return { ok: false, status: 400, error: 'Unauthorized redirect URI.' };
  }
  if (params.codeChallengeMethod !== 'S256' || !isValidPkceChallenge(params.codeChallenge)) {
    return { ok: false, status: 400, error: 'Valid S256 PKCE code challenge is required.' };
  }
  if (!params.state || params.state.length < 16 || params.state.length > 160) {
    return { ok: false, status: 400, error: 'Valid CSRF authorization state is required.' };
  }
  if (params.session.isRestricted || params.session.profileStatus !== 'active') {
    return { ok: false, status: 403, error: 'Complete account verification before authorizing mobile access.' };
  }
  if (params.session.role === 'admin' && !(await isAdminMfaSatisfied(params.session))) {
    return { ok: false, status: 403, error: 'Administrator TOTP MFA (AAL2) verification is required first.' };
  }

  const db = getServerDb();
  const rawCode = generateOpaqueToken(48);
  const codeHash = hashToken(`ncode:${rawCode}`);
  const stateHash = sha256Hex(`nstate:${params.state}`);
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString();

  const { error } = await db.from('native_auth_codes').insert({
    code_hash: codeHash,
    user_id: params.session.userId,
    session_id: params.session.sessionId,
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
    state_hash: stateHash,
    aal_level: params.session.aalLevel,
    expires_at: expiresAt,
  });

  if (error) {
    return { ok: false, status: 500, error: 'Unable to issue native authorization code.' };
  }

  await logSecurityEvent({
    actorId: params.session.userId,
    actorEmail: params.session.email,
    actorRole: params.session.role,
    eventType: 'NATIVE_AUTH_CODE_ISSUED',
    severity: 'info',
    aalLevel: params.session.aalLevel,
    ipHash: getIpHash(params.req),
    userAgent: getUserAgentLabel(params.req),
  });

  const redirect = new URL(params.redirectUri);
  redirect.searchParams.set('code', rawCode);
  redirect.searchParams.set('state', params.state);
  return { ok: true, redirectUrl: redirect.toString() };
}

export async function exchangeNativeAuthorizationCode(params: {
  req: IncomingMessage;
  res: ServerResponse;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  keystoreKeyId?: string;
}): Promise<
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      csrfToken: string;
      expiresInSeconds: number;
      userId: string;
      aalLevel: 'aal1' | 'aal2';
    }
  | { ok: false; status: number; error: string }
> {
  if (params.clientId !== NATIVE_CLIENT_ID || !isValidNativeRedirectUri(params.redirectUri)) {
    return { ok: false, status: 400, error: 'Invalid native client or redirect URI.' };
  }
  if (!params.code || params.code.length < 24 || !isValidPkceVerifier(params.codeVerifier)) {
    return { ok: false, status: 400, error: 'Invalid authorization code or PKCE code verifier.' };
  }

  const db = getServerDb();
  const codeHash = hashToken(`ncode:${params.code}`);
  const now = new Date();
  const nowIso = now.toISOString();

  // Atomically consume single-use code
  const { data: consumedRow } = await db
    .from('native_auth_codes')
    .update({ used_at: nowIso })
    .eq('code_hash', codeHash)
    .is('used_at', null)
    .is('revoked_at', null)
    .select('*')
    .maybeSingle();

  if (!consumedRow) {
    // Check whether this code was already consumed (authorization code replay!)
    const { data: existingRow } = await db
      .from('native_auth_codes')
      .select('id, user_id, used_at')
      .eq('code_hash', codeHash)
      .maybeSingle();
    if (existingRow?.used_at) {
      await revokeUserSessions(existingRow.user_id, null, 'Native PKCE authorization code replay detected');
      await logSecurityEvent({
        actorId: existingRow.user_id,
        eventType: 'NATIVE_AUTH_CODE_REPLAY_DETECTED',
        severity: 'critical',
        ipHash: getIpHash(params.req),
        userAgent: getUserAgentLabel(params.req),
      });
    }
    return { ok: false, status: 401, error: 'Authorization code is invalid, expired, or already used.' };
  }

  if (
    consumedRow.client_id !== params.clientId ||
    consumedRow.redirect_uri !== params.redirectUri ||
    new Date(consumedRow.expires_at) <= now
  ) {
    return { ok: false, status: 401, error: 'Authorization code has expired or does not match client context.' };
  }

  const computedChallenge = computePkceS256Challenge(params.codeVerifier);
  const aBuf = Buffer.from(computedChallenge, 'utf8');
  const bBuf = Buffer.from(String(consumedRow.code_challenge), 'utf8');
  if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
    await logSecurityEvent({
      actorId: consumedRow.user_id,
      eventType: 'NATIVE_PKCE_VERIFICATION_FAILED',
      severity: 'high',
      ipHash: getIpHash(params.req),
      userAgent: getUserAgentLabel(params.req),
    });
    return { ok: false, status: 401, error: 'PKCE code verifier validation failed.' };
  }

  const [{ data: profile }, settings] = await Promise.all([
    db.from('profiles').select('id, email, role, status').eq('id', consumedRow.user_id).maybeSingle(),
    getCachedInstitutionSettings(),
  ]);

  if (!profile || profile.status !== 'active') {
    return { ok: false, status: 403, error: 'User account is no longer active.' };
  }

  const aalLevel = consumedRow.aal_level === 'aal2' ? 'aal2' : 'aal1';
  const requireAdminMfa = (settings as { require_admin_mfa?: boolean } | null)?.require_admin_mfa !== false;
  if (profile.role === 'admin' && requireAdminMfa && aalLevel !== 'aal2') {
    return { ok: false, status: 403, error: 'Administrator AAL2 MFA is required.' };
  }

  const createdSess = await createServerSession({
    req: params.req,
    res: params.res,
    userId: profile.id,
    channel: 'native_bearer',
    aalLevel,
    isRestricted: false,
    rememberMe: true,
    idleMinutes: NATIVE_ACCESS_IDLE_MINUTES,
    maxHours: NATIVE_ACCESS_MAX_HOURS,
  });

  if (!createdSess.accessToken) {
    return { ok: false, status: 500, error: 'Failed to issue native session token.' };
  }

  const rawRefresh = generateOpaqueToken(48);
  const refreshHash = hashToken(`nref:${rawRefresh}`);
  const familyId = crypto.randomUUID();
  const refreshExpires = new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 86_400_000).toISOString();
  const cleanKeyId = params.keystoreKeyId ? params.keystoreKeyId.trim().slice(0, 128) : null;

  const { error: refErr } = await db.from('native_refresh_tokens').insert({
    family_id: familyId,
    user_id: profile.id,
    session_id: createdSess.sessionId,
    token_hash: refreshHash,
    keystore_key_id: cleanKeyId,
    device_label: getUserAgentLabel(params.req),
    aal_level: aalLevel,
    expires_at: refreshExpires,
    last_used_at: nowIso,
  });

  if (refErr) {
    return { ok: false, status: 500, error: 'Unable to persist native refresh credential.' };
  }

  await logSecurityEvent({
    actorId: profile.id,
    actorEmail: profile.email,
    actorRole: profile.role,
    eventType: 'NATIVE_TOKEN_ISSUED',
    severity: 'info',
    aalLevel,
    ipHash: getIpHash(params.req),
    userAgent: getUserAgentLabel(params.req),
    metadata: { familyId, hasKeystoreKey: Boolean(cleanKeyId) },
  });

  return {
    ok: true,
    accessToken: createdSess.accessToken,
    refreshToken: rawRefresh,
    csrfToken: createdSess.csrfToken,
    expiresInSeconds: NATIVE_ACCESS_IDLE_MINUTES * 60,
    userId: profile.id,
    aalLevel,
  };
}

export async function rotateNativeRefreshToken(params: {
  req: IncomingMessage;
  res: ServerResponse;
  refreshToken: string;
  keystoreKeyId?: string;
}): Promise<
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      csrfToken: string;
      expiresInSeconds: number;
      userId: string;
      aalLevel: 'aal1' | 'aal2';
    }
  | { ok: false; status: number; error: string }
> {
  if (!params.refreshToken || params.refreshToken.trim().length < 32) {
    return { ok: false, status: 401, error: 'Missing or invalid refresh credential.' };
  }

  const db = getServerDb();
  const tokenHash = hashToken(`nref:${params.refreshToken.trim()}`);
  const now = new Date();
  const nowIso = now.toISOString();

  const { data: existing } = await db
    .from('native_refresh_tokens')
    .select('*')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!existing) {
    return { ok: false, status: 401, error: 'Session refresh credential not recognized.' };
  }

  // Theft / replay protection: an already-rotated or revoked refresh token invalidates the whole family!
  if (existing.rotated_at || existing.revoked_at) {
    await Promise.all([
      db
        .from('native_refresh_tokens')
        .update({ revoked_at: nowIso, revoked_reason: 'Refresh token reuse detected' })
        .eq('family_id', existing.family_id)
        .is('revoked_at', null),
      revokeUserSessions(existing.user_id, null, 'Native refresh token reuse detected'),
      logSecurityEvent({
        actorId: existing.user_id,
        eventType: 'NATIVE_REFRESH_REUSE_REVOKED',
        severity: 'critical',
        ipHash: getIpHash(params.req),
        userAgent: getUserAgentLabel(params.req),
        metadata: { familyId: existing.family_id, tokenId: existing.id },
      }),
    ]);
    return { ok: false, status: 401, error: 'Session security verification failed. Please sign in again.' };
  }

  if (new Date(existing.expires_at) <= now) {
    return { ok: false, status: 401, error: 'Mobile session expired. Please sign in again.' };
  }

  if (
    existing.keystore_key_id &&
    params.keystoreKeyId &&
    existing.keystore_key_id !== params.keystoreKeyId.trim()
  ) {
    return { ok: false, status: 403, error: 'Hardware device key mismatch.' };
  }

  const [{ data: profile }, settings] = await Promise.all([
    db.from('profiles').select('id, email, role, status').eq('id', existing.user_id).maybeSingle(),
    getCachedInstitutionSettings(),
  ]);

  if (!profile || profile.status !== 'active') {
    await db
      .from('native_refresh_tokens')
      .update({ revoked_at: nowIso, revoked_reason: 'Account inactive or suspended' })
      .eq('family_id', existing.family_id);
    return { ok: false, status: 403, error: 'Account is suspended or inactive.' };
  }

  const aalLevel = existing.aal_level === 'aal2' ? 'aal2' : 'aal1';
  const requireAdminMfa = (settings as { require_admin_mfa?: boolean } | null)?.require_admin_mfa !== false;
  if (profile.role === 'admin' && requireAdminMfa && aalLevel !== 'aal2') {
    return { ok: false, status: 403, error: 'Administrator AAL2 MFA is required.' };
  }

  // Atomically mark old token rotated before issuing replacement
  const { data: lockedOld } = await db
    .from('native_refresh_tokens')
    .update({ rotated_at: nowIso, last_used_at: nowIso })
    .eq('id', existing.id)
    .is('rotated_at', null)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();

  if (!lockedOld) {
    return { ok: false, status: 401, error: 'Concurrent refresh conflict. Please sign in again.' };
  }

  const nextSess = await createServerSession({
    req: params.req,
    res: params.res,
    userId: profile.id,
    channel: 'native_bearer',
    aalLevel,
    isRestricted: false,
    rememberMe: true,
    idleMinutes: NATIVE_ACCESS_IDLE_MINUTES,
    maxHours: NATIVE_ACCESS_MAX_HOURS,
  });

  if (!nextSess.accessToken) {
    return { ok: false, status: 500, error: 'Failed to create rotated native session.' };
  }

  // Revoke previous ephemeral Bearer session if any so old access tokens cannot linger
  if (existing.session_id) {
    await db
      .from('auth_sessions')
      .update({ revoked_at: nowIso, revoked_reason: 'Rotated via native refresh' })
      .eq('id', existing.session_id)
      .is('revoked_at', null);
  }

  const nextRawRefresh = generateOpaqueToken(48);
  const nextRefreshHash = hashToken(`nref:${nextRawRefresh}`);
  await db.from('native_refresh_tokens').insert({
    family_id: existing.family_id,
    user_id: profile.id,
    session_id: nextSess.sessionId,
    trusted_device_id: existing.trusted_device_id ?? null,
    token_hash: nextRefreshHash,
    parent_token_id: existing.id,
    keystore_key_id: existing.keystore_key_id ?? null,
    device_label: getUserAgentLabel(params.req),
    aal_level: aalLevel,
    expires_at: existing.expires_at,
    last_used_at: nowIso,
  });

  return {
    ok: true,
    accessToken: nextSess.accessToken,
    refreshToken: nextRawRefresh,
    csrfToken: nextSess.csrfToken,
    expiresInSeconds: NATIVE_ACCESS_IDLE_MINUTES * 60,
    userId: profile.id,
    aalLevel,
  };
}

export async function revokeNativeRefreshToken(params: {
  refreshToken?: string;
  userId?: string;
  reason: string;
}): Promise<void> {
  const db = getServerDb();
  const nowIso = new Date().toISOString();
  if (params.refreshToken && params.refreshToken.trim().length >= 32) {
    const tokenHash = hashToken(`nref:${params.refreshToken.trim()}`);
    const { data: row } = await db
      .from('native_refresh_tokens')
      .select('family_id')
      .eq('token_hash', tokenHash)
      .maybeSingle();
    if (row?.family_id) {
      await db
        .from('native_refresh_tokens')
        .update({ revoked_at: nowIso, revoked_reason: params.reason })
        .eq('family_id', row.family_id)
        .is('revoked_at', null);
    }
  }
  if (params.userId) {
    await db
      .from('native_refresh_tokens')
      .update({ revoked_at: nowIso, revoked_reason: params.reason })
      .eq('user_id', params.userId)
      .is('revoked_at', null);
  }
}

export function getNativeAuthPublicStatus() {
  const cfg = getServerConfig();
  return Boolean(cfg.sessionSecret);
}
