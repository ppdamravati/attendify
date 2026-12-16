import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerDb } from '../lib/env';
import { generateOpaqueToken, hashToken, sha256Hex } from '../lib/crypto';
import { getRedisKeyPrefix, redisDeleteKeys, redisGetJson, redisSetJson } from '../lib/redis';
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
  | { trusted: true; deviceId: string; tokenHash: string; expiresAtIso: string }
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
    };
  }

  const db = getServerDb();
  const { data: row } = await db
    .from('trusted_devices')
    .select('id, user_id, device_label, user_agent_summary, expires_at, revoked_at, is_trusted')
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

  const remainingSec = Math.max(1, Math.min(300, Math.floor((expiresAtMs - nowMs) / 1000)));
  await redisSetJson(
    cacheKey,
    {
      id: row.id,
      userId: params.userId,
      browserFamily: storedFamily,
      expiresAtMs,
    } satisfies CachedTrustedDeviceEntry,
    remainingSec
  );

  return {
    trusted: true,
    deviceId: row.id,
    tokenHash,
    expiresAtIso: new Date(expiresAtMs).toISOString(),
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
      .select('id')
      .maybeSingle();

    await redisSetJson(
      trustedDeviceCacheKey(params.userId, newTokenHash),
      {
        id: updated?.id ?? params.existingDeviceId,
        userId: params.userId,
        browserFamily: family,
        expiresAtMs: new Date(expiresAtIso).getTime(),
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

  if (inserted?.id) {
    await redisSetJson(
      trustedDeviceCacheKey(params.userId, newTokenHash),
      {
        id: inserted.id,
        userId: params.userId,
        browserFamily: family,
        expiresAtMs: new Date(expiresAtIso).getTime(),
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
}>> {
  const cookies = parseCookies(req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  const currentHash = rawToken && rawToken.trim().length >= 20 ? hashToken(rawToken) : null;

  const db = getServerDb();
  const nowIso = new Date().toISOString();
  const { data } = await db
    .from('trusted_devices')
    .select('id, device_label, user_agent_summary, first_seen_at, last_seen_at, expires_at, token_hash')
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
  }>).map((row) => ({
    id: row.id,
    deviceLabel: row.device_label || parseUserAgentSummary(row.user_agent_summary || ''),
    userAgentSummary: row.user_agent_summary || row.device_label || 'Browser Device',
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    isCurrent: Boolean(currentHash && row.token_hash && currentHash === row.token_hash),
  }));
}
