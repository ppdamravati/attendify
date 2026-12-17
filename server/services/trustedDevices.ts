import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerDb } from '../lib/env';
import { generateOpaqueToken, hashToken, sha256Hex } from '../lib/crypto';
import { getRedisKeyPrefix, redisDeleteKeys, redisGetJson, redisSetJson } from '../lib/redis';
import { verifyKeystoreEcdsaSignature } from './nativeAuth';
import {
  appendSetCookieHeader,
  buildTrustedDeviceCookie,
  clearTrustedDeviceCookie,
  getIpHash,
  getUserAgentLabel,
  parseCookies,
  TRUSTED_DEVICE_COOKIE_NAME,
} from '../lib/http';

export const DEFAULT_TRUSTED_DEVICE_DAYS = 90;

interface CachedTrustedDeviceEntry {
  id: string;
  userId: string;
  browserFamily: string;
  expiresAtMs: number;
  isAttendanceApproved: boolean;
}

export function getBrowserFamily(ua: string): string {
  const s = ua || '';
  if (/Edg\//i.test(s)) return 'Edge';
  if (/OPR\/|Opera/i.test(s)) return 'Opera';
  if (/Firefox\//i.test(s)) return 'Firefox';
  if (/Chrome\/|CriOS\//i.test(s)) return 'Chrome';
  if (/Safari\//i.test(s) && !/Chrome\//i.test(s)) return 'Safari';
  if (/node|curl|playwright|headless/i.test(s)) return 'Automation';
  return 'Other';
}

export function parseUserAgentSummary(ua: string): string {
  const browser = getBrowserFamily(ua);
  let os = 'Browser';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  return browser === 'Other' ? `${os} Browser` : `${browser} on ${os}`;
}

export function trustedDeviceCacheKey(userId: string, tokenHash: string): string {
  return `${getRedisKeyPrefix()}:td:${userId}:${tokenHash}`;
}

function resolveTtlDays(rawDays?: unknown): number {
  const n = Number(rawDays ?? DEFAULT_TRUSTED_DEVICE_DAYS);
  if (!Number.isFinite(n)) return DEFAULT_TRUSTED_DEVICE_DAYS;
  return Math.min(365, Math.max(1, Math.floor(n)));
}

export async function verifyStudentTrustedDevice(params: {
  req: IncomingMessage;
  userId: string;
  ua: string;
  recentFailCount?: number;
}): Promise<
  | { trusted: true; deviceId: string; tokenHash: string; expiresAtIso: string; isAttendanceApproved: boolean }
  | { trusted: false; reason: 'no_cookie' | 'suspicious_activity' | 'not_found' | 'expired' | 'revoked' | 'browser_mismatch' }
> {
  const cookies = parseCookies(params.req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  if (!rawToken || rawToken.trim().length < 20) {
    return { trusted: false, reason: 'no_cookie' };
  }

  if ((params.recentFailCount ?? 0) >= 3) {
    return { trusted: false, reason: 'suspicious_activity' };
  }

  const tokenHash = hashToken(rawToken);
  const currentFamily = getBrowserFamily(params.ua);
  const cacheKey = trustedDeviceCacheKey(params.userId, tokenHash);
  const nowMs = Date.now();

  const cached = await redisGetJson<CachedTrustedDeviceEntry>(cacheKey);
  if (cached && cached.userId === params.userId) {
    if (cached.expiresAtMs <= nowMs) {
      await redisDeleteKeys([cacheKey]);
      return { trusted: false, reason: 'expired' };
    }
    if (cached.browserFamily !== 'Other' && currentFamily !== 'Other' && cached.browserFamily !== currentFamily) {
      return { trusted: false, reason: 'browser_mismatch' };
    }
    return {
      trusted: true,
      deviceId: cached.id,
      tokenHash,
      expiresAtIso: new Date(cached.expiresAtMs).toISOString(),
      isAttendanceApproved: Boolean(cached.isAttendanceApproved),
    };
  }

  const db = getServerDb();
  const { data: row } = await db
    .from('trusted_devices')
    .select(
      'id, user_id, device_label, user_agent_summary, expires_at, revoked_at, is_trusted, is_attendance_approved, attendance_device_revoked_at'
    )
    .eq('token_hash', tokenHash)
    .eq('user_id', params.userId)
    .maybeSingle();

  if (!row) {
    return { trusted: false, reason: 'not_found' };
  }

  if (!row.is_trusted || row.revoked_at) {
    return { trusted: false, reason: 'revoked' };
  }

  const expiresAtMs = row.expires_at ? new Date(row.expires_at).getTime() : 0;
  if (!expiresAtMs || expiresAtMs <= nowMs) {
    return { trusted: false, reason: 'expired' };
  }

  const storedFamily = getBrowserFamily(String(row.user_agent_summary || row.device_label || ''));
  if (storedFamily !== 'Other' && currentFamily !== 'Other' && storedFamily !== currentFamily) {
    return { trusted: false, reason: 'browser_mismatch' };
  }

  const isAttendanceApproved = Boolean(row.is_attendance_approved && !row.attendance_device_revoked_at);
  const remainingSec = Math.max(1, Math.min(300, Math.floor((expiresAtMs - nowMs) / 1000)));
  await redisSetJson(
    cacheKey,
    {
      id: row.id,
      userId: params.userId,
      browserFamily: storedFamily,
      expiresAtMs,
      isAttendanceApproved,
    } satisfies CachedTrustedDeviceEntry,
    remainingSec
  );

  return {
    trusted: true,
    deviceId: row.id,
    tokenHash,
    expiresAtIso: new Date(expiresAtMs).toISOString(),
    isAttendanceApproved,
  };
}

export async function issueOrRotateStudentTrustedDevice(params: {
  req: IncomingMessage;
  res: ServerResponse;
  userId: string;
  deviceFingerprint?: string;
  ttlDays?: number;
  existingDeviceId?: string;
  oldTokenHash?: string;
  existingExpiresAtIso?: string;
  verifiedOtpNow?: boolean;
}): Promise<{ deviceId: string | null; expiresAtIso: string }> {
  const db = getServerDb();
  const ua = getUserAgentLabel(params.req);
  const ipHash = getIpHash(params.req);
  const effectiveTtlDays = resolveTtlDays(params.ttlDays);
  const nowDt = new Date();
  const nowIso = nowDt.toISOString();

  const rawToken = generateOpaqueToken(32);
  const newTokenHash = hashToken(rawToken);
  const expiresAtIso = params.verifiedOtpNow || !params.existingExpiresAtIso
    ? new Date(nowDt.getTime() + effectiveTtlDays * 86_400_000).toISOString()
    : params.existingExpiresAtIso;

  const remainingSec = Math.max(60, Math.floor((new Date(expiresAtIso).getTime() - nowDt.getTime()) / 1000));
  const summary = parseUserAgentSummary(ua);
  const family = getBrowserFamily(ua);
  const deviceHash = sha256Hex(`td:${params.userId}:${params.deviceFingerprint || summary}:${Date.now()}:${rawToken.slice(0, 8)}`);

  if (params.existingDeviceId) {
    if (params.oldTokenHash) {
      await redisDeleteKeys([trustedDeviceCacheKey(params.userId, params.oldTokenHash)]);
    }
    const { data: updated } = await db
      .from('trusted_devices')
      .update({
        token_hash: newTokenHash,
        device_label: summary,
        user_agent_summary: ua,
        last_ip_hash: ipHash,
        last_seen_at: nowIso,
      })
      .eq('id', params.existingDeviceId)
      .eq('user_id', params.userId)
      .select('id, is_attendance_approved, attendance_device_revoked_at')
      .maybeSingle();

    const rotatedAttApproved = Boolean(
      (updated as { is_attendance_approved?: boolean; attendance_device_revoked_at?: string | null } | null)
        ?.is_attendance_approved &&
        !(updated as { attendance_device_revoked_at?: string | null } | null)?.attendance_device_revoked_at
    );

    await redisSetJson(
      trustedDeviceCacheKey(params.userId, newTokenHash),
      {
        id: updated?.id ?? params.existingDeviceId,
        userId: params.userId,
        browserFamily: family,
        expiresAtMs: new Date(expiresAtIso).getTime(),
        isAttendanceApproved: rotatedAttApproved,
      } satisfies CachedTrustedDeviceEntry,
      Math.min(300, remainingSec)
    );
    appendSetCookieHeader(params.res, buildTrustedDeviceCookie(rawToken, remainingSec, params.req));
    return { deviceId: updated?.id ?? params.existingDeviceId, expiresAtIso };
  }

  // Freshly verified OTP device registration (distinct row keyed by token_hash / fallback unique key)
  const { data: inserted } = await db
    .from('trusted_devices')
    .insert({
      user_id: params.userId,
      device_hash: deviceHash,
      token_hash: newTokenHash,
      device_label: summary,
      user_agent_summary: ua,
      last_ip_hash: ipHash,
      first_seen_at: nowIso,
      last_seen_at: nowIso,
      last_verified_otp_at: nowIso,
      expires_at: expiresAtIso,
      is_trusted: true,
      revoked_at: null,
      revoked_reason: null,
    })
    .select('id')
    .maybeSingle();

  const cacheEntry: CachedTrustedDeviceEntry | null = null;
  void cacheEntry;
  if (inserted?.id) {
    const isAttApp = Boolean((inserted as { is_attendance_approved?: boolean }).is_attendance_approved);
    await redisSetJson(
      trustedDeviceCacheKey(params.userId, newTokenHash),
      {
        id: inserted.id,
        userId: params.userId,
        browserFamily: family,
        expiresAtMs: new Date(expiresAtIso).getTime(),
        isAttendanceApproved: isAttApp,
      } satisfies CachedTrustedDeviceEntry,
      Math.min(300, remainingSec)
    );
  }
  appendSetCookieHeader(params.res, buildTrustedDeviceCookie(rawToken, remainingSec, params.req));
  return { deviceId: inserted?.id ?? null, expiresAtIso };
}

export async function forgetCurrentTrustedDevice(
  req: IncomingMessage,
  res: ServerResponse,
  userId?: string,
  reason = 'User forgot current device'
): Promise<boolean> {
  const cookies = parseCookies(req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  appendSetCookieHeader(res, clearTrustedDeviceCookie(req));
  if (!rawToken || rawToken.trim().length < 20) return false;

  const tokenHash = hashToken(rawToken);
  const db = getServerDb();
  let query = db
    .from('trusted_devices')
    .update({
      is_trusted: false,
      revoked_at: new Date().toISOString(),
      revoked_reason: reason,
      is_attendance_approved: false,
      attendance_device_revoked_at: new Date().toISOString(),
      attendance_device_revoked_reason: reason,
    })
    .eq('token_hash', tokenHash)
    .is('revoked_at', null);

  if (userId) {
    query = query.eq('user_id', userId);
    await redisDeleteKeys([trustedDeviceCacheKey(userId, tokenHash)]);
  }
  const { data } = await query.select('id, user_id').maybeSingle();
  if (!userId && data?.user_id) {
    await redisDeleteKeys([trustedDeviceCacheKey(data.user_id, tokenHash)]);
  }
  return Boolean(data);
}

export async function revokeTrustedDevicesForUser(
  userId: string,
  reason: string,
  exceptDeviceId?: string | null
): Promise<number> {
  const db = getServerDb();
  let sel = db
    .from('trusted_devices')
    .select('id, token_hash')
    .eq('user_id', userId)
    .eq('is_trusted', true)
    .is('revoked_at', null);
  if (exceptDeviceId) {
    sel = sel.neq('id', exceptDeviceId);
  }
  const { data: activeRows } = await sel;
  const rows = (activeRows ?? []) as Array<{ id: string; token_hash: string | null }>;
  if (rows.length === 0) return 0;

  const cacheKeys = rows
    .filter((r) => Boolean(r.token_hash))
    .map((r) => trustedDeviceCacheKey(userId, r.token_hash!));

  let upd = db
    .from('trusted_devices')
    .update({
      is_trusted: false,
      revoked_at: new Date().toISOString(),
      revoked_reason: reason,
      is_attendance_approved: false,
      attendance_device_revoked_at: new Date().toISOString(),
      attendance_device_revoked_reason: reason,
    })
    .eq('user_id', userId)
    .eq('is_trusted', true)
    .is('revoked_at', null);

  if (exceptDeviceId) {
    upd = upd.neq('id', exceptDeviceId);
  }

  await Promise.all([
    upd,
    cacheKeys.length > 0 ? redisDeleteKeys(cacheKeys) : Promise.resolve(0),
  ]);
  return rows.length;
}

export async function revokeTrustedDeviceById(
  req: IncomingMessage,
  res: ServerResponse,
  userId: string,
  deviceId: string,
  reason = 'Removed by user'
): Promise<{ revoked: boolean; wasCurrent: boolean }> {
  const cookies = parseCookies(req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  const currentHash = rawToken && rawToken.trim().length >= 20 ? hashToken(rawToken) : null;

  const db = getServerDb();
  const { data: target } = await db
    .from('trusted_devices')
    .select('id, token_hash')
    .eq('id', deviceId)
    .eq('user_id', userId)
    .is('revoked_at', null)
    .maybeSingle();

  if (!target) {
    return { revoked: false, wasCurrent: false };
  }

  const wasCurrent = Boolean(currentHash && target.token_hash && currentHash === target.token_hash);
  await Promise.all([
    db
      .from('trusted_devices')
      .update({
        is_trusted: false,
        revoked_at: new Date().toISOString(),
        revoked_reason: reason,
        is_attendance_approved: false,
        attendance_device_revoked_at: new Date().toISOString(),
        attendance_device_revoked_reason: reason,
      })
      .eq('id', deviceId)
      .eq('user_id', userId),
    target.token_hash ? redisDeleteKeys([trustedDeviceCacheKey(userId, target.token_hash)]) : Promise.resolve(0),
  ]);

  if (wasCurrent) {
    appendSetCookieHeader(res, clearTrustedDeviceCookie(req));
  }
  return { revoked: true, wasCurrent };
}

export async function listTrustedDevicesForUser(
  req: IncomingMessage,
  userId: string
): Promise<Array<{
  id: string;
  deviceLabel: string;
  userAgentSummary: string;
  firstSeenAt: string;
  lastSeenAt: string;
  expiresAt: string | null;
  isCurrent: boolean;
  isAttendanceApproved: boolean;
  attendanceApprovedAt: string | null;
}>> {
  const cookies = parseCookies(req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  const currentHash = rawToken && rawToken.trim().length >= 20 ? hashToken(rawToken) : null;

  const db = getServerDb();
  const nowIso = new Date().toISOString();
  const { data } = await db
    .from('trusted_devices')
    .select(
      'id, device_label, user_agent_summary, first_seen_at, last_seen_at, expires_at, token_hash, is_attendance_approved, attendance_approved_at, attendance_device_revoked_at'
    )
    .eq('user_id', userId)
    .eq('is_trusted', true)
    .is('revoked_at', null)
    .not('token_hash', 'is', null)
    .gt('expires_at', nowIso)
    .order('last_seen_at', { ascending: false });

  return ((data ?? []) as Array<{
    id: string;
    device_label: string | null;
    user_agent_summary: string | null;
    first_seen_at: string;
    last_seen_at: string;
    expires_at: string | null;
    token_hash: string | null;
    is_attendance_approved?: boolean | null;
    attendance_approved_at?: string | null;
    attendance_device_revoked_at?: string | null;
  }>).map((row) => ({
    id: row.id,
    deviceLabel: row.device_label || parseUserAgentSummary(row.user_agent_summary || ''),
    userAgentSummary: row.user_agent_summary || row.device_label || 'Browser Device',
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    isCurrent: Boolean(currentHash && row.token_hash && currentHash === row.token_hash),
    isAttendanceApproved: Boolean(row.is_attendance_approved && !row.attendance_device_revoked_at),
    attendanceApprovedAt: row.attendance_approved_at ?? null,
  }));
}

export async function verifyApprovedAttendanceDevice(params: {
  req: IncomingMessage;
  userId: string;
  ua: string;
}): Promise<
  | { approved: true; deviceId: string; tokenHash: string }
  | {
      approved: false;
      code:
        | 'NO_DEVICE_COOKIE'
        | 'DEVICE_NOT_TRUSTED'
        | 'ATTENDANCE_NOT_APPROVED'
        | 'BOUND_TO_OTHER_STUDENT'
        | 'BROWSER_MISMATCH';
      deviceId?: string;
      error: string;
    }
> {
  const cookies = parseCookies(params.req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  if (!rawToken || rawToken.trim().length < 20) {
    return {
      approved: false,
      code: 'NO_DEVICE_COOKIE',
      error: 'No trusted device credential found in this browser. Sign in with Email OTP first.',
    };
  }

  const verified = await verifyStudentTrustedDevice({ req: params.req, userId: params.userId, ua: params.ua });
  if (!verified.trusted) {
    if (verified.reason === 'not_found') {
      // Check explicitly whether this cookie belongs to a DIFFERENT user (anti account-switching guard)
      const tokenHash = hashToken(rawToken);
      const db = getServerDb();
      const { data: foreign } = await db
        .from('trusted_devices')
        .select('id, user_id')
        .eq('token_hash', tokenHash)
        .maybeSingle();
      if (foreign && foreign.user_id !== params.userId) {
        return {
          approved: false,
          code: 'BOUND_TO_OTHER_STUDENT',
          error: 'This device credential is bound to another student account. Sign out cleanly and authenticate your own device.',
        };
      }
    }
    if (verified.reason === 'browser_mismatch') {
      return {
        approved: false,
        code: 'BROWSER_MISMATCH',
        error: 'Browser signature changed. Re-verify this device before marking attendance.',
      };
    }
    return {
      approved: false,
      code: 'DEVICE_NOT_TRUSTED',
      error: 'This browser is not currently a verified trusted device.',
    };
  }

  if (!verified.isAttendanceApproved) {
    return {
      approved: false,
      code: 'ATTENDANCE_NOT_APPROVED',
      deviceId: verified.deviceId,
      error: 'This browser is trusted for login, but not yet approved as your registered attendance device.',
    };
  }

  return { approved: true, deviceId: verified.deviceId, tokenHash: verified.tokenHash };
}

export async function inspectAndRegisterAttendanceDevice(params: {
  req: IncomingMessage;
  userId: string;
  ua: string;
  deviceFingerprint?: string;
  maxApprovedDevices: number;
}): Promise<{
  ok: boolean;
  code:
    | 'APPROVED'
    | 'ALREADY_APPROVED'
    | 'APPROVAL_REQUIRED'
    | 'BOUND_TO_OTHER_STUDENT'
    | 'DEVICE_NOT_TRUSTED';
  deviceId?: string;
  error?: string;
}> {
  const verified = await verifyStudentTrustedDevice({ req: params.req, userId: params.userId, ua: params.ua });
  if (!verified.trusted) {
    return {
      ok: false,
      code: 'DEVICE_NOT_TRUSTED',
      error: 'Verify this browser with Email OTP sign-in before registering it as an attendance device.',
    };
  }

  if (verified.isAttendanceApproved) {
    return { ok: true, code: 'ALREADY_APPROVED', deviceId: verified.deviceId };
  }

  const db = getServerDb();
  // Prevent unauthorized account-switching: reject if the same physical browser fingerprint is already approved for another student
  if (params.deviceFingerprint && params.deviceFingerprint.trim().length >= 8) {
    const devHash = sha256Hex(`dev:${params.deviceFingerprint.trim()}`);
    const { data: conflict } = await db
      .from('trusted_devices')
      .select('id, user_id')
      .eq('device_hash', devHash)
      .neq('user_id', params.userId)
      .eq('is_trusted', true)
      .eq('is_attendance_approved', true)
      .is('revoked_at', null)
      .is('attendance_device_revoked_at', null)
      .maybeSingle();

    if (conflict) {
      return {
        ok: false,
        code: 'BOUND_TO_OTHER_STUDENT',
        error:
          'This device is already registered as an attendance device for another student. Request teacher or administrator approval to transfer it.',
      };
    }
  }

  const nowIso = new Date().toISOString();
  const { count: currentApprovedCount } = await db
    .from('trusted_devices')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', params.userId)
    .eq('is_trusted', true)
    .eq('is_attendance_approved', true)
    .is('revoked_at', null)
    .is('attendance_device_revoked_at', null)
    .gt('expires_at', nowIso);

  if ((currentApprovedCount ?? 0) >= Math.max(1, params.maxApprovedDevices)) {
    return {
      ok: false,
      code: 'APPROVAL_REQUIRED',
      deviceId: verified.deviceId,
      error: `Your account already has ${currentApprovedCount} approved attendance device(s) (limit: ${params.maxApprovedDevices}). Submit a device replacement request for teacher or admin approval.`,
    };
  }

  const { error: updErr } = await db
    .from('trusted_devices')
    .update({
      is_attendance_approved: true,
      attendance_approved_at: nowIso,
      attendance_approved_by: params.userId,
      attendance_device_revoked_at: null,
      attendance_device_revoked_reason: null,
    })
    .eq('id', verified.deviceId)
    .eq('user_id', params.userId);

  if (updErr) {
    return { ok: false, code: 'DEVICE_NOT_TRUSTED', error: 'Unable to approve current device.' };
  }

  await redisDeleteKeys([trustedDeviceCacheKey(params.userId, verified.tokenHash)]);
  return { ok: true, code: 'APPROVED', deviceId: verified.deviceId };
}

export async function inspectNativeKeystoreDeviceStatus(params: {
  userId: string;
  keystoreKeyId?: string | null;
  maxApprovedDevices: number;
}): Promise<{
  state: 'approved' | 'unregistered_eligible' | 'limit_reached_needs_approval' | 'key_required';
  deviceId: string | null;
}> {
  const cleanKey = params.keystoreKeyId?.trim();
  if (!cleanKey) {
    return { state: 'key_required', deviceId: null };
  }
  const db = getServerDb();
  const nowIso = new Date().toISOString();

  const { data: ownRow } = await db
    .from('trusted_devices')
    .select('id, is_trusted, is_attendance_approved, revoked_at, attendance_device_revoked_at, expires_at')
    .eq('user_id', params.userId)
    .eq('device_platform', 'android_native')
    .eq('keystore_key_id', cleanKey)
    .maybeSingle();

  if (
    ownRow &&
    ownRow.is_trusted &&
    !ownRow.revoked_at &&
    !ownRow.attendance_device_revoked_at &&
    (!ownRow.expires_at || new Date(ownRow.expires_at).toISOString() > nowIso)
  ) {
    if (ownRow.is_attendance_approved) {
      return { state: 'approved', deviceId: ownRow.id };
    }
  }

  const { count } = await db
    .from('trusted_devices')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', params.userId)
    .eq('is_trusted', true)
    .eq('is_attendance_approved', true)
    .is('revoked_at', null)
    .is('attendance_device_revoked_at', null);

  const limit = Math.min(5, Math.max(1, params.maxApprovedDevices));
  return {
    state: (count ?? 0) < limit ? 'unregistered_eligible' : 'limit_reached_needs_approval',
    deviceId: ownRow?.id ?? null,
  };
}

export async function registerOrInspectNativeKeystoreDevice(params: {
  userId: string;
  ua: string;
  keystoreKeyId: string;
  publicKeySpkiBase64: string;
  proofChallenge: string;
  signatureBase64: string;
  hardwareBacked: boolean;
  securityLevel?: string;
  deviceLabel?: string;
  maxApprovedDevices: number;
}): Promise<{
  ok: boolean;
  code:
    | 'APPROVED'
    | 'ALREADY_APPROVED'
    | 'APPROVAL_REQUIRED'
    | 'BOUND_TO_OTHER_STUDENT'
    | 'INVALID_KEY_PROOF';
  deviceId?: string;
  error?: string;
}> {
  const cleanKeyId = params.keystoreKeyId.trim();
  const cleanSpki = params.publicKeySpkiBase64.trim();
  if (!cleanKeyId || cleanKeyId.length > 128) {
    return { ok: false, code: 'INVALID_KEY_PROOF', error: 'Invalid hardware device key identifier.' };
  }

  const sigCheck = verifyKeystoreEcdsaSignature({
    publicKeySpkiBase64: cleanSpki,
    challenge: params.proofChallenge,
    signatureBase64: params.signatureBase64,
  });
  if (!sigCheck.ok) {
    return { ok: false, code: 'INVALID_KEY_PROOF', error: sigCheck.error ?? 'Cryptographic key proof failed.' };
  }

  const db = getServerDb();
  const nowDt = new Date();
  const nowIso = nowDt.toISOString();
  const expiresAtIso = new Date(nowDt.getTime() + DEFAULT_TRUSTED_DEVICE_DAYS * 86_400_000).toISOString();
  const label = (params.deviceLabel?.trim() || `Attendify Android (${params.hardwareBacked ? 'Hardware Keystore' : 'Android Keystore'})`).slice(0, 120);

  // Enforce 1-student-per-hardware-key anti-sharing check
  const { data: foreign } = await db
    .from('trusted_devices')
    .select('id, user_id')
    .eq('keystore_key_id', cleanKeyId)
    .neq('user_id', params.userId)
    .is('revoked_at', null)
    .is('attendance_device_revoked_at', null)
    .maybeSingle();

  if (foreign) {
    return {
      ok: false,
      code: 'BOUND_TO_OTHER_STUDENT',
      error:
        'This physical Android device key is already bound to another student account. Request teacher or administrator approval to transfer it.',
    };
  }

  const { data: existingOwn } = await db
    .from('trusted_devices')
    .select('id, is_attendance_approved, revoked_at, attendance_device_revoked_at')
    .eq('user_id', params.userId)
    .eq('keystore_key_id', cleanKeyId)
    .maybeSingle();

  if (
    existingOwn &&
    existingOwn.is_attendance_approved &&
    !existingOwn.revoked_at &&
    !existingOwn.attendance_device_revoked_at
  ) {
    return { ok: true, code: 'ALREADY_APPROVED', deviceId: existingOwn.id };
  }

  const { count: currentApprovedCount } = await db
    .from('trusted_devices')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', params.userId)
    .eq('is_trusted', true)
    .eq('is_attendance_approved', true)
    .is('revoked_at', null)
    .is('attendance_device_revoked_at', null);

  const canAutoApprove = (currentApprovedCount ?? 0) < Math.max(1, params.maxApprovedDevices);
  const deviceHash = sha256Hex(`android_ks:${params.userId}:${cleanKeyId}`);

  if (existingOwn) {
    await db
      .from('trusted_devices')
      .update({
        device_platform: 'android_native',
        device_public_key_spki: cleanSpki,
        hardware_backed: Boolean(params.hardwareBacked),
        security_level: params.securityLevel?.slice(0, 48) ?? null,
        key_bound_at: nowIso,
        device_label: label,
        user_agent_summary: `Attendify Android APK (${params.hardwareBacked ? 'Hardware Keystore' : 'Keystore'})`,
        is_trusted: true,
        revoked_at: null,
        revoked_reason: null,
        expires_at: expiresAtIso,
        is_attendance_approved: canAutoApprove,
        attendance_approved_at: canAutoApprove ? nowIso : null,
        attendance_approved_by: canAutoApprove ? params.userId : null,
        attendance_device_revoked_at: null,
        attendance_device_revoked_reason: null,
        last_seen_at: nowIso,
      })
      .eq('id', existingOwn.id);

    if (!canAutoApprove) {
      return {
        ok: false,
        code: 'APPROVAL_REQUIRED',
        deviceId: existingOwn.id,
        error: `Your account already has ${currentApprovedCount} approved attendance device(s) (limit: ${params.maxApprovedDevices}). Submit a replacement request for teacher or admin approval.`,
      };
    }
    return { ok: true, code: 'APPROVED', deviceId: existingOwn.id };
  }

  const { data: inserted, error: insErr } = await db
    .from('trusted_devices')
    .insert({
      user_id: params.userId,
      device_hash: deviceHash,
      device_label: label,
      user_agent_summary: `Attendify Android APK (${params.hardwareBacked ? 'Hardware Keystore' : 'Keystore'})`,
      device_platform: 'android_native',
      keystore_key_id: cleanKeyId,
      device_public_key_spki: cleanSpki,
      hardware_backed: Boolean(params.hardwareBacked),
      security_level: params.securityLevel?.slice(0, 48) ?? null,
      key_bound_at: nowIso,
      is_trusted: true,
      expires_at: expiresAtIso,
      is_attendance_approved: canAutoApprove,
      attendance_approved_at: canAutoApprove ? nowIso : null,
      attendance_approved_by: canAutoApprove ? params.userId : null,
      last_seen_at: nowIso,
    })
    .select('id')
    .single();

  if (insErr || !inserted) {
    return { ok: false, code: 'INVALID_KEY_PROOF', error: 'Unable to bind Android Keystore device.' };
  }

  if (!canAutoApprove) {
    return {
      ok: false,
      code: 'APPROVAL_REQUIRED',
      deviceId: inserted.id,
      error: `Your account already has ${currentApprovedCount} approved attendance device(s) (limit: ${params.maxApprovedDevices}). Submit a replacement request for teacher or admin approval.`,
    };
  }
  return { ok: true, code: 'APPROVED', deviceId: inserted.id };
}

export async function verifyNativeKeystoreAttendanceDevice(params: {
  userId: string;
  keystoreKeyId?: string | null;
  challenge?: string;
  signatureBase64?: string;
  requireSignature?: boolean;
}): Promise<
  | { approved: true; deviceId: string; keystoreKeyId: string; hardwareBacked: boolean }
  | {
      approved: false;
      code:
        | 'KEYSTORE_KEY_REQUIRED'
        | 'BOUND_TO_OTHER_STUDENT'
        | 'ATTENDANCE_NOT_APPROVED'
        | 'DEVICE_REVOKED'
        | 'KEYSTORE_SIGNATURE_INVALID';
      deviceId?: string;
      error: string;
    }
> {
  const cleanKeyId = params.keystoreKeyId?.trim() || '';
  if (!cleanKeyId) {
    return {
      approved: false,
      code: 'KEYSTORE_KEY_REQUIRED',
      error: 'Hardware-backed Android Keystore key ID is required for mobile attendance.',
    };
  }

  const db = getServerDb();
  const { data: row } = await db
    .from('trusted_devices')
    .select(
      'id, user_id, keystore_key_id, device_public_key_spki, hardware_backed, is_trusted, is_attendance_approved, revoked_at, attendance_device_revoked_at, expires_at'
    )
    .eq('keystore_key_id', cleanKeyId)
    .maybeSingle();

  if (!row) {
    return {
      approved: false,
      code: 'ATTENDANCE_NOT_APPROVED',
      error: 'This Android phone is not yet registered as an approved attendance device.',
    };
  }
  if (row.user_id !== params.userId) {
    return {
      approved: false,
      code: 'BOUND_TO_OTHER_STUDENT',
      error: 'This hardware device key is bound to another student account.',
    };
  }
  if (!row.is_trusted || row.revoked_at || row.attendance_device_revoked_at) {
    return {
      approved: false,
      code: 'DEVICE_REVOKED',
      error: 'This Android device approval has been revoked. Request re-approval from your teacher or admin.',
    };
  }
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return {
      approved: false,
      code: 'DEVICE_REVOKED',
      error: 'This Android device authorization has expired. Re-register this device.',
    };
  }
  if (!row.is_attendance_approved) {
    return {
      approved: false,
      code: 'ATTENDANCE_NOT_APPROVED',
      deviceId: row.id,
      error: 'This Android device is awaiting teacher or administrator approval.',
    };
  }

  if (params.requireSignature) {
    if (!row.device_public_key_spki || !params.challenge || !params.signatureBase64) {
      return {
        approved: false,
        code: 'KEYSTORE_SIGNATURE_INVALID',
        deviceId: row.id,
        error: 'Cryptographic Android Keystore assertion signature is required.',
      };
    }
    const sigRes = verifyKeystoreEcdsaSignature({
      publicKeySpkiBase64: row.device_public_key_spki,
      challenge: params.challenge,
      signatureBase64: params.signatureBase64,
    });
    if (!sigRes.ok) {
      return {
        approved: false,
        code: 'KEYSTORE_SIGNATURE_INVALID',
        deviceId: row.id,
        error: sigRes.error ?? 'Android Keystore signature verification failed.',
      };
    }
  }

  return {
    approved: true,
    deviceId: row.id,
    keystoreKeyId: cleanKeyId,
    hardwareBacked: Boolean(row.hardware_backed),
  };
}
