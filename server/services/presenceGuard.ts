import crypto from 'node:crypto';
import { getServerConfig, getServerDb } from '../lib/env';
import {
  getRedisKeyPrefix,
  redisDeleteKeys,
  redisGetJson,
  redisSetJson,
} from '../lib/redis';

export const DEFAULT_QR_ROTATION_SECONDS = 5;
export const DEFAULT_CAMPUS_RADIUS_METERS = 100;
export const DEFAULT_MAX_LOCATION_ACCURACY_METERS = 100;
export const DEFAULT_LIVE_SESSION_MINUTES = 2;
export const DEFAULT_APPROVED_DEVICES_LIMIT = 1;

export interface CampusSecuritySnapshot {
  enable_presence_guard: boolean;
  campus_name: string;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number;
  geofencing_enabled: boolean;
  max_accuracy_meters: number;
  approved_devices_limit: number;
  session_duration_minutes: number;
  rotation_seconds: number;
  snapshotted_at: string;
}

export interface AttemptChallengePayload {
  v: 1;
  uid: string;
  sid: string;
  qid: string;
  devId: string;
  iat: number;
  exp: number;
}

export function isPresenceGuardFeatureEnabled(settings?: Record<string, unknown> | null): boolean {
  const cfg = getServerConfig();
  if (cfg.disablePresenceGuard) return false;
  if (settings && settings.enable_presence_guard === false) return false;
  return true;
}

export function buildCampusSnapshot(settings?: Record<string, unknown> | null): CampusSecuritySnapshot {
  const latRaw = settings?.campus_latitude;
  const lngRaw = settings?.campus_longitude;
  const lat = typeof latRaw === 'number' && Number.isFinite(latRaw) ? latRaw : null;
  const lng = typeof lngRaw === 'number' && Number.isFinite(lngRaw) ? lngRaw : null;

  return {
    enable_presence_guard: settings?.enable_presence_guard !== false && !getServerConfig().disablePresenceGuard,
    campus_name: String(settings?.campus_name || 'Main Campus').trim().slice(0, 120) || 'Main Campus',
    latitude: lat,
    longitude: lng,
    radius_meters: Math.min(5000, Math.max(20, Math.round(Number(settings?.campus_radius_meters ?? DEFAULT_CAMPUS_RADIUS_METERS)))),
    geofencing_enabled: Boolean(settings?.geofencing_enabled),
    max_accuracy_meters: Math.min(
      1000,
      Math.max(10, Math.round(Number(settings?.max_location_accuracy_meters ?? DEFAULT_MAX_LOCATION_ACCURACY_METERS)))
    ),
    approved_devices_limit: Math.min(
      5,
      Math.max(1, Math.round(Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT)))
    ),
    session_duration_minutes: Math.min(
      60,
      Math.max(1, Math.round(Number(settings?.live_attendance_session_minutes ?? DEFAULT_LIVE_SESSION_MINUTES)))
    ),
    rotation_seconds: DEFAULT_QR_ROTATION_SECONDS,
    snapshotted_at: new Date().toISOString(),
  };
}

export function validateCoordinates(lat: unknown, lng: unknown): { ok: true; lat: number; lng: number } | { ok: false; error: string } {
  const nLat = typeof lat === 'number' ? lat : Number(lat);
  const nLng = typeof lng === 'number' ? lng : Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    return { ok: false, error: 'Latitude and longitude must be valid numbers.' };
  }
  if (nLat < -90 || nLat > 90) {
    return { ok: false, error: 'Latitude must be between -90 and 90 degrees.' };
  }
  if (nLng < -180 || nLng > 180) {
    return { ok: false, error: 'Longitude must be between -180 and 180 degrees.' };
  }
  return { ok: true, lat: nLat, lng: nLng };
}

export function computeHaversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function getCurrentQrSlot(nowMs = Date.now(), rotationSeconds = DEFAULT_QR_ROTATION_SECONDS): number {
  const stepMs = Math.max(5, rotationSeconds) * 1000;
  return Math.floor(nowMs / stepMs);
}

function constantTimeStrEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export function signQrSlotToken(params: {
  sessionId: string;
  secretSalt: string;
  slot: number;
  rotationSeconds?: number;
}): { token: string; slot: number; validFromMs: number; validUntilMs: number } {
  const rotSec = Math.max(5, params.rotationSeconds ?? DEFAULT_QR_ROTATION_SECONDS);
  const { qrSigningSecret } = getServerConfig();
  const expSec = (params.slot + 1) * rotSec;
  const nonce = crypto
    .createHmac('sha256', qrSigningSecret)
    .update(`nonce:v1:${params.sessionId}:${params.slot}:${params.secretSalt}`)
    .digest('hex')
    .slice(0, 12);

  const sig = crypto
    .createHmac('sha256', qrSigningSecret)
    .update(`pgqr:v1:${params.sessionId}:${params.slot}:${expSec}:${nonce}:${params.secretSalt}`)
    .digest('base64url')
    .slice(0, 22);

  return {
    token: `PG1.${params.sessionId}.${params.slot}.${expSec}.${nonce}.${sig}`,
    slot: params.slot,
    validFromMs: params.slot * rotSec * 1000,
    validUntilMs: expSec * 1000,
  };
}

export function generateQrSlotBatch(params: {
  sessionId: string;
  secretSalt: string;
  rotationSeconds?: number;
  count?: number;
  nowMs?: number;
}): {
  serverNowMs: number;
  rotationSeconds: number;
  currentSlot: number;
  slots: Array<{ token: string; slot: number; validFromMs: number; validUntilMs: number }>;
} {
  const serverNowMs = params.nowMs ?? Date.now();
  const rotSec = Math.max(5, params.rotationSeconds ?? DEFAULT_QR_ROTATION_SECONDS);
  const currentSlot = getCurrentQrSlot(serverNowMs, rotSec);
  const total = Math.min(12, Math.max(1, params.count ?? 6));
  const slots = [];
  for (let i = 0; i < total; i += 1) {
    slots.push(
      signQrSlotToken({
        sessionId: params.sessionId,
        secretSalt: params.secretSalt,
        slot: currentSlot + i,
        rotationSeconds: rotSec,
      })
    );
  }
  return { serverNowMs, rotationSeconds: rotSec, currentSlot, slots };
}

export function extractPresenceQrToken(rawInput: string): string {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('pg=') || trimmed.includes('token=')) {
    try {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://attendify.local/?${trimmed.split('?').pop()}`);
      const pg = parsed.searchParams.get('pg') || parsed.searchParams.get('token');
      if (pg) return pg.trim();
    } catch {
      const m = trimmed.match(/[?&]?(?:pg|token)=([^&#\s]+)/i);
      if (m?.[1]) return decodeURIComponent(m[1]).trim();
    }
  }
  return trimmed;
}

export function verifyQrSlotToken(params: {
  rawToken: string;
  expectedSessionId: string;
  secretSalt: string;
  rotationSeconds?: number;
  nowMs?: number;
}):
  | { ok: true; slot: number; expSec: number }
  | {
      ok: false;
      code: 'QR_INVALID_FORMAT' | 'QR_SCOPE_MISMATCH' | 'QR_TAMPERED' | 'QR_FUTURE_DATED' | 'QR_EXPIRED';
      slot: number | null;
      error: string;
    } {
  const clean = extractPresenceQrToken(params.rawToken);
  const parts = clean.split('.');
  if (parts.length !== 6 || parts[0] !== 'PG1') {
    return { ok: false, code: 'QR_INVALID_FORMAT', slot: null, error: 'Unrecognized QR token format. Scan the live projector QR code.' };
  }

  const [, sid, slotStr, expStr, nonce, sig] = parts;
  if (sid !== params.expectedSessionId) {
    return { ok: false, code: 'QR_SCOPE_MISMATCH', slot: null, error: 'This QR code belongs to a different lecture session.' };
  }

  const slot = Number(slotStr);
  const expSec = Number(expStr);
  if (!Number.isInteger(slot) || slot < 0 || !Number.isInteger(expSec) || expSec <= 0) {
    return { ok: false, code: 'QR_TAMPERED', slot: null, error: 'Malformed QR challenge window.' };
  }

  const rotSec = Math.max(5, params.rotationSeconds ?? DEFAULT_QR_ROTATION_SECONDS);
  if (expSec !== (slot + 1) * rotSec) {
    return { ok: false, code: 'QR_TAMPERED', slot, error: 'QR window binding mismatch.' };
  }

  const { qrSigningSecret } = getServerConfig();
  const expectedNonce = crypto
    .createHmac('sha256', qrSigningSecret)
    .update(`nonce:v1:${sid}:${slot}:${params.secretSalt}`)
    .digest('hex')
    .slice(0, 12);

  const expectedSig = crypto
    .createHmac('sha256', qrSigningSecret)
    .update(`pgqr:v1:${sid}:${slot}:${expSec}:${expectedNonce}:${params.secretSalt}`)
    .digest('base64url')
    .slice(0, 22);

  if (!constantTimeStrEqual(nonce, expectedNonce) || !constantTimeStrEqual(sig, expectedSig)) {
    return { ok: false, code: 'QR_TAMPERED', slot, error: 'Invalid cryptographic QR signature.' };
  }

  const nowMs = params.nowMs ?? Date.now();
  const currentSlot = getCurrentQrSlot(nowMs, rotSec);

  if (slot > currentSlot) {
    return { ok: false, code: 'QR_FUTURE_DATED', slot, error: 'QR challenge timestamp is ahead of server clock.' };
  }

  if (slot < currentSlot || nowMs >= expSec * 1000) {
    return {
      ok: false,
      code: 'QR_EXPIRED',
      slot,
      error: 'This 5-second QR code expired before check-in completed. Keep your camera aimed at the projector for the next code.',
    };
  }

  return { ok: true, slot, expSec };
}

export function issueAttemptChallenge(params: {
  userId: string;
  studentId: string;
  sessionId: string;
  deviceId: string;
  ttlMs?: number;
  nowMs?: number;
}): string {
  const { qrSigningSecret } = getServerConfig();
  const iat = params.nowMs ?? Date.now();
  const payload: AttemptChallengePayload = {
    v: 1,
    uid: params.userId,
    sid: params.studentId,
    qid: params.sessionId,
    devId: params.deviceId,
    iat,
    exp: iat + (params.ttlMs ?? 120_000),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', qrSigningSecret)
    .update(`pg_attempt:v1:${body}`)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function issueDeviceBindChallenge(userId: string, nowMs = Date.now()): string {
  const { qrSigningSecret } = getServerConfig();
  const exp = nowMs + 120_000;
  const nonce = crypto.randomBytes(12).toString('hex');
  const body = Buffer.from(JSON.stringify({ v: 1, uid: userId, nonce, exp }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', qrSigningSecret)
    .update(`pg_devbind:v1:${body}`)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyDeviceBindChallenge(
  userId: string,
  token: string,
  nowMs = Date.now()
): { ok: true } | { ok: false; error: string } {
  const raw = String(token ?? '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 10) {
    return { ok: false, error: 'Missing or invalid device registration challenge.' };
  }
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const { qrSigningSecret } = getServerConfig();
  const expected = crypto
    .createHmac('sha256', qrSigningSecret)
    .update(`pg_devbind:v1:${body}`)
    .digest('base64url');
  if (!constantTimeStrEqual(sig, expected)) {
    return { ok: false, error: 'Invalid device registration challenge signature.' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      v?: number;
      uid?: string;
      exp?: number;
    };
    if (parsed.v !== 1 || parsed.uid !== userId || !parsed.exp || nowMs > parsed.exp) {
      return { ok: false, error: 'Device registration challenge expired. Tap Sync and try again.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Malformed device registration challenge.' };
  }
}

export function verifyAttemptChallenge(params: {
  token: string;
  userId: string;
  studentId: string;
  sessionId: string;
  deviceId: string;
  nowMs?: number;
}): { ok: true; payload: AttemptChallengePayload } | { ok: false; error: string } {
  const raw = String(params.token ?? '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 10) {
    return { ok: false, error: 'Missing or malformed attendance verification challenge. Tap Scan QR again.' };
  }
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const { qrSigningSecret } = getServerConfig();
  const expectedSig = crypto
    .createHmac('sha256', qrSigningSecret)
    .update(`pg_attempt:v1:${body}`)
    .digest('base64url');

  if (!constantTimeStrEqual(sig, expectedSig)) {
    return { ok: false, error: 'Invalid attendance attempt challenge signature.' };
  }

  let parsed: AttemptChallengePayload;
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AttemptChallengePayload;
  } catch {
    return { ok: false, error: 'Malformed attendance challenge payload.' };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (
    parsed.v !== 1 ||
    parsed.uid !== params.userId ||
    parsed.sid !== params.studentId ||
    parsed.qid !== params.sessionId ||
    parsed.devId !== params.deviceId
  ) {
    return { ok: false, error: 'Attendance verification challenge scope mismatch. Refresh and retry.' };
  }
  if (parsed.iat > nowMs + 5_000) {
    return { ok: false, error: 'Attendance challenge timestamp invalid.' };
  }
  if (parsed.exp < nowMs) {
    return { ok: false, error: 'Location verification window expired. Re-verify location before scanning.' };
  }
  return { ok: true, payload: parsed };
}

export function activeDivisionCacheKey(divisionId: string): string {
  return `${getRedisKeyPrefix()}:pg:active:${divisionId}`;
}

export async function invalidateLiveSessionDivisionCache(divisionId: string): Promise<void> {
  await redisDeleteKeys([activeDivisionCacheKey(divisionId)]);
}

export async function broadcastDivisionSessionSignal(params: {
  divisionId: string;
  event: 'started' | 'extended' | 'ended' | 'finalized';
  sessionId: string;
}): Promise<void> {
  try {
    if (getServerConfig().usesAmplify) return;
    const { supabaseUrl, supabaseSecretKey } = getServerConfig();
    if (!supabaseUrl || !supabaseSecretKey || !params.divisionId) return;
    await fetch(`${supabaseUrl.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseSecretKey,
        Authorization: `Bearer ${supabaseSecretKey}`,
      },
      body: JSON.stringify({
        messages: [
          {
            topic: `pg-division-${params.divisionId}`,
            event: 'session_update',
            payload: {
              divisionId: params.divisionId,
              sessionId: params.sessionId,
              action: params.event,
              sentAtMs: Date.now(),
            },
          },
        ],
      }),
      signal: AbortSignal.timeout(800),
    });
  } catch {
    // Non-blocking best-effort wakeup; foreground adaptive polling handles recovery cleanly
  }
}

export async function getCachedActiveLiveSessionsByDivision<T>(
  divisionId: string,
  fetcher: () => Promise<T>,
  options?: { forceRefresh?: boolean }
): Promise<{ data: T; cacheHit: boolean }> {
  const key = activeDivisionCacheKey(divisionId);
  if (!options?.forceRefresh) {
    const hit = await redisGetJson<T>(key);
    if (hit !== null) {
      return { data: hit, cacheHit: true };
    }
  }
  const fresh = await fetcher();
  const ttlSeconds = Array.isArray(fresh) && fresh.length === 0 ? 3 : 5;
  await redisSetJson(key, fresh, ttlSeconds);
  return { data: fresh, cacheHit: false };
}

export async function recordPresenceAttempt(params: {
  qrTokenId: string;
  studentId: string;
  trustedDeviceId?: string | null;
  outcome: 'verified' | 'pending_teacher' | 'assisted_verified' | 'rejected';
  failureCode?: string | null;
  failureReason?: string | null;
  distanceMeters?: number | null;
  reportedAccuracyMeters?: number | null;
  withinGeofence?: boolean | null;
  deviceVerified: boolean;
  qrWindowSlot?: number | null;
  resolvedBy?: string | null;
  resolutionReason?: string | null;
}): Promise<void> {
  try {
    const db = getServerDb();
    // Privacy-safe ledger: NEVER store raw latitude or longitude of students
    await db.from('presence_guard_attempts').insert({
      qr_token_id: params.qrTokenId,
      student_id: params.studentId,
      trusted_device_id: params.trustedDeviceId ?? null,
      verification_outcome: params.outcome,
      failure_code: params.failureCode ?? null,
      failure_reason: params.failureReason ?? null,
      distance_meters: typeof params.distanceMeters === 'number' ? Math.round(params.distanceMeters) : null,
      reported_accuracy_meters:
        typeof params.reportedAccuracyMeters === 'number' ? Math.round(params.reportedAccuracyMeters) : null,
      within_geofence: params.withinGeofence ?? null,
      device_verified: params.deviceVerified,
      qr_window_slot: typeof params.qrWindowSlot === 'number' ? params.qrWindowSlot : null,
      resolved_by: params.resolvedBy ?? null,
      resolution_reason: params.resolutionReason ?? null,
    });
  } catch (err) {
    console.error('[presence-guard-attempt-log-error]', err instanceof Error ? err.message : err);
  }
}
