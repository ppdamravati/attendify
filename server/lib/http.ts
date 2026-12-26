import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerConfig, getServerDb } from './env';
import { sha256Hex } from './crypto';
import { getRedisKeyPrefix, redisClaimTurnstileTokenOnce, redisConsumeRateLimit } from './redis';
import * as redisMod from './redis';

const backgroundTasksStorage = new AsyncLocalStorage<Promise<unknown>[]>();

export function runWithRequestScope<T>(fn: () => Promise<T>): Promise<T> {
  return backgroundTasksStorage.run([], fn);
}

export async function flushBackgroundTasks(options?: { timeoutMs?: number }): Promise<void> {
  const pending = backgroundTasksStorage.getStore();
  if (!pending || pending.length === 0) return;
  const snapshot = pending.splice(0, pending.length);
  const timeoutMs = options?.timeoutMs ?? 2500;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(snapshot),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const SESSION_COOKIE_NAME = 'attendify_sid';
export const TRUSTED_DEVICE_COOKIE_NAME = 'attendify_td';

export const CAPACITOR_NATIVE_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
]);

export function getAllowedCorsOrigin(req: IncomingMessage): string | null {
  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!rawOrigin) return null;
  if (CAPACITOR_NATIVE_ORIGINS.has(rawOrigin)) {
    return rawOrigin;
  }
  const cfg = getServerConfig();
  if (cfg.appUrl) {
    try {
      if (new URL(cfg.appUrl).origin === rawOrigin) {
        return rawOrigin;
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return null;
}

export function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): boolean {
  const allowedOrigin = getAllowedCorsOrigin(req);
  if (!allowedOrigin) return false;
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, Authorization, X-Attendify-CSRF, X-Request-Id, X-Attendify-Client'
  );
  res.setHeader('Vary', 'Origin');
  return true;
}

export function isCapacitorOriginRequest(req: IncomingMessage): boolean {
  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  return CAPACITOR_NATIVE_ORIGINS.has(rawOrigin);
}

export interface ServerRequestLike extends IncomingMessage {
  body?: unknown;
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function readRawBody(req: ServerRequestLike, maxBytes = 256_000): Promise<string> {
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
      throw new HttpError(413, 'Request payload exceeds maximum allowed size.');
    }
    return req.body;
  }
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) {
      throw new HttpError(413, 'Request payload exceeds maximum allowed size.');
    }
    return req.body.toString('utf8');
  }
  if (req.body && typeof req.body === 'object') {
    return JSON.stringify(req.body);
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(413, 'Request payload exceeds maximum allowed size.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readJsonBody(req: ServerRequestLike, maxBytes = 65_536): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  const text = (await readRawBody(req, maxBytes)).trim();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'Malformed JSON request payload.');
  }
}

export function sendJson(
  res: ServerResponse,
  status: number,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string | string[]>
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(payload));
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie ?? '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function appendSetCookieHeader(res: ServerResponse, cookieValue: string): void {
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
  if (!existing) {
    res.setHeader('Set-Cookie', cookieValue);
    return;
  }
  const list = Array.isArray(existing) ? existing.map(String) : [String(existing)];
  const cookieName = cookieValue.split('=')[0];
  const filtered = list.filter((c) => !c.startsWith(`${cookieName}=`));
  filtered.push(cookieValue);
  res.setHeader('Set-Cookie', filtered);
}

export function buildSessionCookie(
  rawToken: string,
  maxAgeSeconds: number | null,
  req: IncomingMessage
): string {
  const isNativeOrigin = isCapacitorOriginRequest(req);
  const isProd =
    isNativeOrigin ||
    process.env.NODE_ENV === 'production' ||
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'Path=/',
    isNativeOrigin ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (maxAgeSeconds !== null) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  }
  if (isProd) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildTrustedDeviceCookie(
  rawToken: string,
  maxAgeSeconds: number,
  req: IncomingMessage
): string {
  const isNativeOrigin = isCapacitorOriginRequest(req);
  const isProd =
    isNativeOrigin ||
    process.env.NODE_ENV === 'production' ||
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);

  const parts = [
    `${TRUSTED_DEVICE_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'Path=/',
    isNativeOrigin ? 'SameSite=None' : 'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isProd) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie(req: IncomingMessage): string {
  return buildSessionCookie('', 0, req);
}

export function clearTrustedDeviceCookie(req: IncomingMessage): string {
  return buildTrustedDeviceCookie('', 0, req);
}

export function getClientIp(req: IncomingMessage): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return req.socket?.remoteAddress ?? 'unknown';
}

export function getIpHash(req: IncomingMessage): string {
  return sha256Hex(`ip:${getClientIp(req)}`);
}

export function getUserAgentLabel(req: IncomingMessage): string {
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'Web Browser';
  return ua.slice(0, 180);
}

const fallbackTurnstileReplayCache = new Map<string, number>();

function claimTurnstileReplayFallback(tokenHash: string, ttlMs = 360_000): boolean {
  const now = Date.now();
  if (fallbackTurnstileReplayCache.size > 1000) {
    for (const [k, exp] of fallbackTurnstileReplayCache.entries()) {
      if (exp <= now) fallbackTurnstileReplayCache.delete(k);
    }
  }
  const existing = fallbackTurnstileReplayCache.get(tokenHash);
  if (existing && existing > now) return false;
  fallbackTurnstileReplayCache.set(tokenHash, now + ttlMs);
  return true;
}

export async function verifyTurnstileServer(
  token: string | undefined,
  req: IncomingMessage,
  options?: { expectedAction?: string }
): Promise<{ verified: boolean; skipped?: boolean; error?: string }> {
  const cfg = getServerConfig();
  if (!cfg.turnstileSecretKey) {
    return { verified: true, skipped: true };
  }
  const cleanToken = String(token ?? '').trim();
  if (cleanToken.length < 10) {
    return { verified: false, error: 'Please complete the human verification security check before continuing.' };
  }

  const tokenHash = sha256Hex(`ts:${cleanToken}`);
  const claimedRedis = await redisClaimTurnstileTokenOnce(tokenHash, 360);
  const claimed = claimedRedis !== null ? claimedRedis : claimTurnstileReplayFallback(tokenHash);
  if (!claimed) {
    return { verified: false, error: 'Security check token already used or expired. Please refresh and try again.' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const form = new URLSearchParams();
    form.set('secret', cfg.turnstileSecretKey);
    form.set('response', cleanToken);
    const ip = getClientIp(req);
    if (ip !== 'unknown') form.set('remoteip', ip);

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { verified: false, error: 'Bot verification service unavailable.' };
    const json = (await res.json()) as {
      success?: boolean;
      action?: string;
      hostname?: string;
      'error-codes'?: string[];
    };
    if (!json.success) {
      return { verified: false, error: 'Security verification failed or expired. Please retry.' };
    }
    if (options?.expectedAction && json.action && json.action !== options.expectedAction) {
      return { verified: false, error: 'Security verification action mismatch. Please reload and retry.' };
    }
    if (json.hostname) {
      const gotHost = json.hostname.toLowerCase();
      const allowedHosts = new Set<string>();
      if (process.env.VERCEL !== '1') {
        allowedHosts.add('localhost');
        allowedHosts.add('127.0.0.1');
      }
      try {
        if (cfg.appUrl) allowedHosts.add(new URL(cfg.appUrl).hostname.toLowerCase());
      } catch {
        // ignore invalid APP_URL
      }
      for (const envHost of [
        process.env.VERCEL_URL,
        process.env.VERCEL_BRANCH_URL,
        process.env.VERCEL_PROJECT_PRODUCTION_URL,
      ]) {
        if (typeof envHost === 'string' && envHost.trim()) {
          allowedHosts.add(envHost.trim().replace(/^https?:\/\//i, '').split('/')[0].toLowerCase());
        }
      }
      if (process.env.VERCEL_ENV === 'preview') {
        allowedHosts.add('attendify-staging-ppdamravati-8475.vercel.app');
        allowedHosts.add('attendify-git-android-development-ppdamravati-8475.vercel.app');
      }
      if (!allowedHosts.has(gotHost)) {
        return { verified: false, error: 'Security verification hostname mismatch.' };
      }
    }
    return { verified: true };
  } catch {
    return { verified: false, error: 'Unable to verify human check right now. Please try again.' };
  }
}

export async function consumeRateLimit(
  bucketKey: string,
  maxAttempts: number,
  windowSeconds: number,
  cooldownSeconds: number
): Promise<{ allowed: boolean; attemptCount: number; retryAfterSeconds: number }> {
  // Primary distributed limiter: Upstash Redis (8-35ms vs 300ms DB, protects shared Wi-Fi concurrency)
  const redisRes = await redisConsumeRateLimit(bucketKey, maxAttempts, windowSeconds, cooldownSeconds);
  if (redisRes) {
    return redisRes;
  }

  // Automatic security-preserving fallback to PostgreSQL auth_rate_limits if Redis is unavailable
  const db = getServerDb();
  const now = new Date();

  const { data: existing } = await db
    .from('auth_rate_limits')
    .select('*')
    .eq('bucket_key', bucketKey)
    .maybeSingle();

  if (existing) {
    if (existing.blocked_until && new Date(existing.blocked_until) > now) {
      const retry = Math.ceil((new Date(existing.blocked_until).getTime() - now.getTime()) / 1000);
      return { allowed: false, attemptCount: existing.attempt_count, retryAfterSeconds: Math.max(1, retry) };
    }

    const ageSec = (now.getTime() - new Date(existing.window_start).getTime()) / 1000;
    if (ageSec > windowSeconds) {
      await db
        .from('auth_rate_limits')
        .update({ window_start: now.toISOString(), attempt_count: 1, blocked_until: null, updated_at: now.toISOString() })
        .eq('bucket_key', bucketKey);
      return { allowed: true, attemptCount: 1, retryAfterSeconds: 0 };
    }

    const nextCount = Number(existing.attempt_count) + 1;
    const shouldBlock = nextCount > maxAttempts;
    const blockedUntil = shouldBlock ? new Date(now.getTime() + cooldownSeconds * 1000).toISOString() : null;

    await db
      .from('auth_rate_limits')
      .update({ attempt_count: nextCount, blocked_until: blockedUntil, updated_at: now.toISOString() })
      .eq('bucket_key', bucketKey);

    return { allowed: !shouldBlock, attemptCount: nextCount, retryAfterSeconds: shouldBlock ? cooldownSeconds : 0 };
  }

  await db.from('auth_rate_limits').insert({
    bucket_key: bucketKey,
    window_start: now.toISOString(),
    attempt_count: 1,
    blocked_until: null,
  });
  return { allowed: true, attemptCount: 1, retryAfterSeconds: 0 };
}

export function runInBackground(
  task: Promise<unknown> | (() => Promise<unknown>),
  options?: { label?: string }
): void {
  const label = options?.label ?? 'background';
  let rawPromise: Promise<unknown>;
  try {
    rawPromise = typeof task === 'function' ? Promise.resolve().then(task) : Promise.resolve(task);
  } catch (syncErr) {
    console.error(`[runInBackground:${label}] sync error:`, syncErr instanceof Error ? syncErr.message : String(syncErr));
    return;
  }

  const promise = rawPromise.catch((err) => {
    console.error(`[runInBackground:${label}] async error:`, err instanceof Error ? err.message : String(err));
  });

  const store = backgroundTasksStorage.getStore();
  if (store) {
    store.push(promise);
  }

  const vercelCtxSym = Symbol.for('@vercel/request-context');
  const ctxStore = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } } | undefined>)[vercelCtxSym];
  const waitUntil = ctxStore?.get?.()?.waitUntil;
  if (typeof waitUntil === 'function') {
    waitUntil(promise);
  }
}

const SENSITIVE_AUDIT_KEY_PATTERN =
  /password|otp|token|secret|recovery_?code|private_?key|authorization|cookie|session_?id|raw_?ip|document_?content|file_?content/i;
const IPV4_OR_IPV6_PATTERN =
  /(?:\b(?:\d{1,3}\.){3}\d{1,3}\b)|(?:[a-f0-9]{0,4}:){3,7}[a-f0-9]{0,4}/gi;

export function sanitizeAuditMetadata(raw?: Record<string, unknown>): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SENSITIVE_AUDIT_KEY_PATTERN.test(k)) continue;
    if (v === null || v === undefined) continue;
    if (typeof v === 'string') {
      clean[k] = v.replace(IPV4_OR_IPV6_PATTERN, '[redacted-network]').slice(0, 240);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      clean[k] = v;
    } else if (Array.isArray(v)) {
      clean[k] = v.slice(0, 12).map((item) =>
        typeof item === 'string'
          ? item.replace(IPV4_OR_IPV6_PATTERN, '[redacted-network]').slice(0, 80)
          : typeof item === 'number' || typeof item === 'boolean'
            ? item
            : String(item).slice(0, 40)
      );
    } else if (typeof v === 'object') {
      clean[k] = sanitizeAuditMetadata(v as Record<string, unknown>);
    }
  }
  return clean;
}

export type SecurityOutcome = 'success' | 'failure' | 'blocked' | 'warning' | 'info';

export function inferSecurityOutcome(
  eventType: string,
  severity?: string
): SecurityOutcome {
  const upper = eventType.toUpperCase();
  if (upper.includes('BLOCKED') || upper.includes('REJECTED') || upper.includes('DENIED')) {
    return 'blocked';
  }
  if (upper.includes('FAILED') || upper.includes('FAILURE') || upper.includes('REUSE_REVOKED')) {
    return 'failure';
  }
  if (severity === 'warning' || severity === 'high' || severity === 'critical') {
    return 'warning';
  }
  return 'success';
}

export async function logSecurityEvent(params: {
  actorId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  eventType: string;
  severity?: 'info' | 'warning' | 'high' | 'critical';
  outcome?: 'success' | 'failure' | 'blocked' | 'warning' | 'info';
  targetUserId?: string | null;
  targetResource?: string | null;
  ipHash?: string | null;
  userAgent?: string | null;
  aalLevel?: string | null;
  idempotencyKey?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<boolean> {
  try {
    const db = getServerDb();
    const safeOutcome = params.outcome ?? inferSecurityOutcome(params.eventType, params.severity);
    const safeIdempotency = params.idempotencyKey ? params.idempotencyKey.trim().slice(0, 140) : null;
    const safeMetadata = sanitizeAuditMetadata(params.metadata);

    if (safeIdempotency) {
      const dedupeKey = `${getRedisKeyPrefix()}:audit_idem:${sha256Hex(safeIdempotency)}`;
      let dedupeHit = false;
      try {
        const guardFn = (redisMod as Record<string, unknown>).withRedisGuard;
        if (typeof guardFn === 'function') {
          const seenRes = await (guardFn as typeof redisMod.withRedisGuard)(async (client) => {
            const setRes = await client.set(dedupeKey, '1', { nx: true, ex: 120 });
            return setRes === null;
          }, 1);
          dedupeHit = Boolean(seenRes.ok && seenRes.value);
        }
      } catch {
        dedupeHit = false;
      }
      if (dedupeHit) {
        return true;
      }
    }

    const baseRow = {
      actor_id: params.actorId ?? null,
      actor_email: params.actorEmail ?? null,
      actor_role: params.actorRole ?? null,
      event_type: params.eventType,
      severity: params.severity ?? 'info',
      target_user_id: params.targetUserId ?? null,
      target_resource: params.targetResource ?? null,
      ip_hash: params.ipHash ?? null,
      user_agent: params.userAgent ?? null,
      aal_level: params.aalLevel ?? null,
      metadata: safeMetadata,
    };

    const enrichedRow = {
      ...baseRow,
      outcome: safeOutcome,
      ...(safeIdempotency ? { idempotency_key: safeIdempotency } : {}),
    };

    const auditTable = db.from('security_audit_logs') as unknown as {
      upsert?: (row: Record<string, unknown>, opts: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>;
      insert: (row: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>;
    };
    let { error } =
      safeIdempotency && typeof auditTable.upsert === 'function'
        ? await auditTable.upsert(enrichedRow, { onConflict: 'idempotency_key', ignoreDuplicates: true })
        : await auditTable.insert(enrichedRow);

    // Graceful compatibility if migration 024 columns have not yet been applied
    if (error && /outcome|idempotency_key|column|42703/i.test(error.message ?? '')) {
      const fallbackRes = await db.from('security_audit_logs').insert(baseRow);
      error = fallbackRes.error;
    }

    if (error) {
      console.error(`[security_audit_logs] insert error (${params.eventType}):`, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[security_audit_logs] exception (${params.eventType}):`, err instanceof Error ? err.message : String(err));
    return false;
  }
}

const FORBIDDEN_EMBEDDED_RESOURCES = [
  'auth_credentials',
  'auth_sessions',
  'native_auth_codes',
  'native_refresh_tokens',
  'otp_challenges',
  'mfa_totp_factors',
  'mfa_recovery_codes',
  'auth_rate_limits',
  'security_audit_logs',
  'email_delivery_logs',
  'notification_outbox',
  'backup_logs',
  'student_registration_applications',
  'teacher_invitations',
  'android_ota_releases',
  'android_apk_releases',
  'android_ota_device_events',
];

const PUBLIC_DISALLOWED_EMBEDS = [
  ...FORBIDDEN_EMBEDDED_RESOURCES,
  'profiles',
  'students',
  'student_enrollments',
  'attendance_records',
  'fine_assessments',
  'fine_payments',
  'leave_applications',
  'attendance_corrections',
  'login_history',
  'trusted_devices',
  'notifications',
  'qr_attendance_tokens',
];

/**
 * Blocks PostgREST nested resource embedding (`?select=...,secret_table(*)`) via service_role.
 */
export function hasForbiddenSelectEmbedding(selectExpr: string | null | undefined, scope: 'public' | 'non_admin' | 'admin'): boolean {
  if (!selectExpr) return false;
  const normalized = selectExpr.toLowerCase();
  if (FORBIDDEN_EMBEDDED_RESOURCES.some((tbl) => normalized.includes(tbl))) {
    return scope !== 'admin' || ['auth_credentials', 'auth_sessions', 'native_auth_codes', 'native_refresh_tokens', 'otp_challenges', 'mfa_totp_factors', 'mfa_recovery_codes', 'auth_rate_limits'].some((tbl) => normalized.includes(tbl));
  }
  if (scope === 'public') {
    if (/[():]/.test(normalized) || PUBLIC_DISALLOWED_EMBEDS.some((tbl) => normalized.includes(tbl))) {
      return true;
    }
  }
  if (scope === 'non_admin') {
    // Prevent non-admin users from joining admin/student/credential tables via PostgREST FK expansion
    const sensitiveNonAdmin = ['profile_change_requests', 'login_history', 'trusted_devices', 'hod_departments', 'parent_student_links'];
    if (sensitiveNonAdmin.some((tbl) => normalized.includes(tbl))) {
      return true;
    }
  }
  return false;
}
