import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerConfig, getServerDb } from './env';
import { sha256Hex } from './crypto';
import { redisConsumeRateLimit } from './redis';

export const SESSION_COOKIE_NAME = 'attendify_sid';

export interface ServerRequestLike extends IncomingMessage {
  body?: unknown;
}

export async function readJsonBody(req: ServerRequestLike, maxBytes = 65_536): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body || '{}') as Record<string, unknown>;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Request payload exceeds maximum allowed size');
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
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

export function buildSessionCookie(
  rawToken: string,
  maxAgeSeconds: number | null,
  req: IncomingMessage
): string {
  const isProd =
    process.env.NODE_ENV === 'production' ||
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
  ];
  if (maxAgeSeconds !== null) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  }
  if (isProd) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie(req: IncomingMessage): string {
  return buildSessionCookie('', 0, req);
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

export async function verifyTurnstileServer(
  token: string | undefined,
  req: IncomingMessage
): Promise<{ verified: boolean; skipped?: boolean; error?: string }> {
  const { turnstileSecretKey } = getServerConfig();
  if (!turnstileSecretKey) {
    return { verified: true, skipped: true };
  }
  if (!token || token.trim().length < 10) {
    return { verified: false, error: 'Please complete the security check before continuing.' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const form = new URLSearchParams();
    form.set('secret', turnstileSecretKey);
    form.set('response', token.trim());
    const ip = getClientIp(req);
    if (ip !== 'unknown') form.set('remoteip', ip);

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { verified: false, error: 'Bot verification service unavailable.' };
    const json = (await res.json()) as { success?: boolean };
    return json.success ? { verified: true } : { verified: false, error: 'Security verification failed. Please retry.' };
  } catch {
    return { verified: false, error: 'Unable to reach bot verification service.' };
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

export function runInBackground(task: Promise<unknown> | (() => Promise<unknown>)): void {
  const promise = (typeof task === 'function' ? task() : task).catch(() => undefined);
  const vercelCtxSym = Symbol.for('@vercel/request-context');
  const ctxStore = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } } | undefined>)[vercelCtxSym];
  const waitUntil = ctxStore?.get?.()?.waitUntil;
  if (typeof waitUntil === 'function') {
    waitUntil(promise);
  }
}

export async function logSecurityEvent(params: {
  actorId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  eventType: string;
  severity?: 'info' | 'warning' | 'high' | 'critical';
  targetUserId?: string | null;
  targetResource?: string | null;
  ipHash?: string | null;
  userAgent?: string | null;
  aalLevel?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const db = getServerDb();
    await db.from('security_audit_logs').insert({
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
      metadata: params.metadata ?? {},
    });
  } catch {
    // Non-fatal if audit insert fails in partial setups
  }
}
