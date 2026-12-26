import { Redis } from '@upstash/redis';
import { getCachedInstitutionSettings, getServerConfig, invalidateInstitutionSettingsCache } from './env';

const REDIS_TIMEOUT_MS = 2500;
const CIRCUIT_OPEN_MS = 15_000;
const CIRCUIT_ERROR_THRESHOLD = 3;

export const CACHE_TTL = {
  DASHBOARD_SUMMARY: 30,
  SUBJECT_ATTENDANCE: 60,
  TIMETABLE: 300,
  ACADEMIC_SETTINGS: 600,
  NOTIFICATION_COUNT: 15,
  ATTENDANCE_HISTORY: 45,
} as const;

let cachedClient: Redis | null = null;
let cachedClientKey = '';
let circuitOpenUntil = 0;
let consecutiveRedisErrors = 0;
const inflightRedisGets = new Map<string, Promise<unknown>>();

interface RedisTelemetry {
  hits: number;
  misses: number;
  sets: number;
  invalidations: number;
  rateLimitOps: number;
  errors: number;
  bypassedByCircuit: number;
  commandsEstimated: number;
  lastLatencyMs: number | null;
  lastErrorMessage: string | null;
  lastErrorAt: string | null;
}

const telemetry: RedisTelemetry = {
  hits: 0,
  misses: 0,
  sets: 0,
  invalidations: 0,
  rateLimitOps: 0,
  errors: 0,
  bypassedByCircuit: 0,
  commandsEstimated: 0,
  lastLatencyMs: null,
  lastErrorMessage: null,
  lastErrorAt: null,
};

export function getRedisClient(): Redis | null {
  const cfg = getServerConfig();
  if (!cfg.upstashRedisUrl || !cfg.upstashRedisToken) {
    return null;
  }
  const cacheSig = `${cfg.upstashRedisUrl}:${cfg.upstashRedisToken.length}`;
  if (!cachedClient || cachedClientKey !== cacheSig) {
    cachedClient = new Redis({
      url: cfg.upstashRedisUrl,
      token: cfg.upstashRedisToken,
    });
    cachedClientKey = cacheSig;
  }
  return cachedClient;
}

export function isRedisCircuitOpen(): boolean {
  return Date.now() < circuitOpenUntil;
}

export async function withRedisGuard<T>(
  operation: (client: Redis) => Promise<T>,
  cmdWeight = 1
): Promise<{ ok: true; value: T; durationMs: number } | { ok: false; reason: string }> {
  const client = getRedisClient();
  if (!client) {
    return { ok: false, reason: 'not_configured' };
  }
  if (isRedisCircuitOpen()) {
    telemetry.bypassedByCircuit += 1;
    return { ok: false, reason: 'circuit_open' };
  }

  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      operation(client),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Redis operation timeout')), REDIS_TIMEOUT_MS);
      }),
    ]);
    if (timer) clearTimeout(timer);
    const durationMs = Number((performance.now() - started).toFixed(1));
    consecutiveRedisErrors = 0;
    telemetry.lastLatencyMs = durationMs;
    telemetry.commandsEstimated += cmdWeight;
    return { ok: true, value, durationMs };
  } catch (err) {
    if (timer) clearTimeout(timer);
    telemetry.errors += 1;
    consecutiveRedisErrors += 1;
    telemetry.lastErrorMessage = err instanceof Error ? err.message : 'Redis error';
    telemetry.lastErrorAt = new Date().toISOString();
    if (consecutiveRedisErrors >= CIRCUIT_ERROR_THRESHOLD) {
      circuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS;
    }
    return { ok: false, reason: telemetry.lastErrorMessage };
  }
}

export function getRedisKeyPrefix(): string {
  const explicit = (process.env.REDIS_KEY_NAMESPACE || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (explicit) return `attendify:${explicit}:v1`;
  if (process.env.VERCEL_ENV === 'preview') return 'attendify:preview:v1';
  return 'attendify:v1';
}

export function buildCacheKey(institutionId: string, ...parts: Array<string | number>): string {
  const safeInst = institutionId.trim() || 'default';
  return `${getRedisKeyPrefix()}:inst:${safeInst}:${parts.map((p) => String(p).replace(/[^a-zA-Z0-9_-]/g, '_')).join(':')}`;
}

export async function redisGetJson<T>(key: string): Promise<T | null> {
  const existing = inflightRedisGets.get(key);
  if (existing) {
    const val = (await existing) as T | null;
    if (val !== null && val !== undefined) {
      telemetry.hits += 1;
      return val;
    }
    return null;
  }

  const getPromise = (async () => {
    const res = await withRedisGuard((r) => r.get<T>(key), 1);
    if (!res.ok) return null;
    return res.value ?? null;
  })();

  inflightRedisGets.set(key, getPromise);
  let value: T | null = null;
  try {
    value = (await getPromise) as T | null;
  } finally {
    inflightRedisGets.delete(key);
  }

  if (value !== null && value !== undefined) {
    telemetry.hits += 1;
    return value;
  }
  telemetry.misses += 1;
  return null;
}

export async function redisSetJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
  inflightRedisGets.delete(key);
  const res = await withRedisGuard((r) => r.set(key, value, { ex: Math.max(1, Math.floor(ttlSeconds)) }), 1);
  if (res.ok) {
    telemetry.sets += 1;
    return true;
  }
  return false;
}

export async function redisDeleteKeys(keys: string[]): Promise<number> {
  const unique = [...new Set(keys.filter(Boolean))];
  if (unique.length === 0) return 0;
  for (const k of unique) inflightRedisGets.delete(k);
  const res = await withRedisGuard((r) => r.del(...unique), 1);
  if (res.ok) {
    telemetry.invalidations += unique.length;
    return Number(res.value ?? 0);
  }
  return 0;
}

const inflightCacheFetches = new Map<string, Promise<{ data: unknown; cacheStatus: 'hit' | 'miss' | 'bypass' }>>();

/**
 * Concurrency-safe cache-aside wrapper with single-flight coalescing:
 * - On cache HIT: 1 Redis GET command.
 * - On cache MISS: coalesces concurrent fetches for the same key so 500 concurrent requests
 *   execute PostgreSQL fetcher ONCE instead of stampeding the DB.
 * - With optional `fenceKey`: checks mutation timestamp before writing to prevent stale snapshots.
 */
export async function redisCacheGetOrSet<T>(params: {
  key: string;
  ttlSeconds: number;
  fenceKey?: string;
  fetcher: () => Promise<T>;
}): Promise<{ data: T; cacheStatus: 'hit' | 'miss' | 'bypass' }> {
  const cached = await redisGetJson<T>(params.key);
  if (cached !== null) {
    return { data: cached, cacheStatus: 'hit' };
  }

  const existingInflight = inflightCacheFetches.get(params.key);
  if (existingInflight) {
    return (await existingInflight) as { data: T; cacheStatus: 'hit' | 'miss' | 'bypass' };
  }

  const runFetch = (async (): Promise<{ data: T; cacheStatus: 'hit' | 'miss' | 'bypass' }> => {
    const fetchStartMs = Date.now();
    const freshData = await params.fetcher();

    let skipWrite = false;
    if (params.fenceKey) {
      const fenceRes = await withRedisGuard((r) => r.get<number>(params.fenceKey!), 1);
      if (fenceRes.ok && typeof fenceRes.value === 'number' && fenceRes.value >= fetchStartMs - 50) {
        skipWrite = true;
      }
    }

    if (!skipWrite) {
      await redisSetJson(params.key, freshData, params.ttlSeconds);
    }

    return { data: freshData, cacheStatus: getRedisClient() ? 'miss' : 'bypass' };
  })();

  inflightCacheFetches.set(params.key, runFetch as Promise<{ data: unknown; cacheStatus: 'hit' | 'miss' | 'bypass' }>);
  try {
    return await runFetch;
  } finally {
    inflightCacheFetches.delete(params.key);
  }
}

/**
 * Targeted cache invalidation after attendance submission or correction.
 * Never flushes Redis globally; only deletes affected user/role keys and writes
 * a short 15s mutation timestamp fence so concurrent reads cannot restore stale values.
 */
export async function invalidateAttendanceMutationCaches(params: {
  institutionId?: string;
  studentIds: string[];
  teacherId?: string | null;
  sessionDate?: string | null;
}): Promise<{ keysInvalidated: number }> {
  const inst = params.institutionId || 'default';
  const todayStr =
    params.sessionDate ||
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const keysToDelete: string[] = [
    buildCacheKey(inst, 'admin', 'overview'),
    buildCacheKey(inst, 'sessions', 'today', todayStr),
  ];
  if (params.teacherId) {
    keysToDelete.push(buildCacheKey(inst, 'teacher', params.teacherId, 'overview'));
  }
  for (const sid of params.studentIds) {
    keysToDelete.push(buildCacheKey(inst, 'student', sid, 'overview'));
    keysToDelete.push(buildCacheKey(inst, 'student', sid, 'subjects'));
  }

  const fenceKey = buildCacheKey(inst, 'fence', 'attendance');
  const nowMs = Date.now();
  const cmdCount = Math.ceil(keysToDelete.length / 100) + 1;
  const res = await withRedisGuard(async (r) => {
    const pipe = r.pipeline();
    // Chunk DEL calls neatly (up to 100 keys/command -> 1 command for a 60-student class)
    for (let i = 0; i < keysToDelete.length; i += 100) {
      pipe.del(...keysToDelete.slice(i, i + 100));
    }
    // Single 15s mutation timestamp fence prevents concurrent reads from restoring pre-commit data
    pipe.set(fenceKey, nowMs, { ex: 15 });
    return pipe.exec();
  }, cmdCount);

  if (res.ok) {
    telemetry.invalidations += keysToDelete.length;
    return { keysInvalidated: keysToDelete.length };
  }
  return { keysInvalidated: 0 };
}

export async function invalidateNotificationUnreadCache(userId: string, institutionId = 'default'): Promise<void> {
  await redisDeleteKeys([buildCacheKey(institutionId, 'notif', 'unread', userId)]);
}

let settingsL1Cache: { data: Record<string, unknown> | null; fetchedAt: number } | null = null;
const SETTINGS_L1_TTL_MS = 30_000;

export async function invalidateInstitutionSettingsRedisCache(institutionId = 'default'): Promise<void> {
  settingsL1Cache = null;
  invalidateInstitutionSettingsCache();
  await redisDeleteKeys([buildCacheKey(institutionId, 'settings')]);
}

export async function getInstitutionSettingsWithRedis(institutionId = 'default'): Promise<Record<string, unknown> | null> {
  const now = Date.now();
  if (settingsL1Cache && now - settingsL1Cache.fetchedAt < SETTINGS_L1_TTL_MS) {
    return settingsL1Cache.data;
  }
  const key = buildCacheKey(institutionId, 'settings');
  const cached = await redisGetJson<Record<string, unknown>>(key);
  if (cached) {
    settingsL1Cache = { data: cached, fetchedAt: now };
    return cached;
  }
  const fresh = await getCachedInstitutionSettings();
  if (fresh) {
    settingsL1Cache = { data: fresh, fetchedAt: now };
    await redisSetJson(key, fresh, CACHE_TTL.ACADEMIC_SETTINGS);
  }
  return fresh;
}

const ttEpochL1 = new Map<string, { epoch: number; fetchedAt: number }>();
const ttEpochInflight = new Map<string, Promise<number>>();

export async function getTimetableEpoch(institutionId = 'default'): Promise<number> {
  const cached = ttEpochL1.get(institutionId);
  if (cached && Date.now() - cached.fetchedAt < 3_000) {
    return cached.epoch;
  }
  const existing = ttEpochInflight.get(institutionId);
  if (existing) return existing;

  const key = buildCacheKey(institutionId, 'tt', 'epoch');
  const p = (async () => {
    const res = await withRedisGuard((r) => r.get<number>(key), 1);
    const epoch = res.ok && typeof res.value === 'number' ? res.value : 1;
    ttEpochL1.set(institutionId, { epoch, fetchedAt: Date.now() });
    return epoch;
  })().finally(() => {
    ttEpochInflight.delete(institutionId);
  });

  ttEpochInflight.set(institutionId, p);
  return p;
}

export async function invalidateTimetableCaches(institutionId = 'default'): Promise<void> {
  ttEpochL1.delete(institutionId);
  const key = buildCacheKey(institutionId, 'tt', 'epoch');
  await withRedisGuard((r) => r.incr(key), 1);
}

/**
 * Peek rate-limit counters in 1 single Redis MGET command (~8-35ms).
 * Returns null if Redis is unavailable so caller cleanly falls back to PostgreSQL.
 */
export async function redisPeekRateBuckets(
  bucketKeys: string[]
): Promise<Record<string, number> | null> {
  if (bucketKeys.length === 0) return {};
  const prefix = getRedisKeyPrefix();
  const prefixed = bucketKeys.map((k) => `${prefix}:rl:${k}`);
  const res = await withRedisGuard((r) => r.mget<Array<number | string | null>>(...prefixed), 1);
  if (!res.ok) return null;
  const out: Record<string, number> = {};
  bucketKeys.forEach((k, idx) => {
    const val = res.value[idx];
    out[k] = val ? Number(val) : 0;
  });
  return out;
}

export async function redisConsumeRateLimit(
  bucketKey: string,
  maxAttempts: number,
  windowSeconds: number,
  cooldownSeconds: number
): Promise<{ allowed: boolean; attemptCount: number; retryAfterSeconds: number } | null> {
  const safeKey = `${getRedisKeyPrefix()}:rl:${bucketKey}`;
  const res = await withRedisGuard(async (r) => {
    const pipe = r.pipeline();
    pipe.incr(safeKey);
    pipe.ttl(safeKey);
    return (await pipe.exec()) as [number, number];
  }, 2);

  if (!res.ok) return null;
  telemetry.rateLimitOps += 1;

  const [count, ttl] = res.value;
  if (ttl < 0 || count === 1) {
    // Initialize TTL cleanly
    await withRedisGuard((r) => r.expire(safeKey, windowSeconds), 1);
  }

  const shouldBlock = Number(count) > maxAttempts;
  if (shouldBlock && Number(count) === maxAttempts + 1 && cooldownSeconds > windowSeconds) {
    await withRedisGuard((r) => r.expire(safeKey, cooldownSeconds), 1);
  }

  return {
    allowed: !shouldBlock,
    attemptCount: Number(count),
    retryAfterSeconds: shouldBlock ? Math.max(1, ttl > 0 ? ttl : cooldownSeconds) : 0,
  };
}

export async function pingRedisHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  pingMs: number | null;
  dbSize: number | null;
  circuitOpen: boolean;
  telemetry: RedisTelemetry & { hitRatePct: number };
}> {
  const cfg = getServerConfig();
  const configured = Boolean(cfg.upstashRedisUrl && cfg.upstashRedisToken);
  const totalLookups = telemetry.hits + telemetry.misses;
  const hitRatePct = totalLookups > 0 ? Number(((telemetry.hits / totalLookups) * 100).toFixed(1)) : 0;

  if (!configured) {
    return {
      configured: false,
      connected: false,
      pingMs: null,
      dbSize: null,
      circuitOpen: false,
      telemetry: { ...telemetry, hitRatePct },
    };
  }

  const started = performance.now();
  const res = await withRedisGuard(async (r) => {
    const pipe = r.pipeline();
    pipe.ping();
    pipe.dbsize();
    return (await pipe.exec()) as [string, number];
  }, 2);

  if (!res.ok) {
    return {
      configured: true,
      connected: false,
      pingMs: null,
      dbSize: null,
      circuitOpen: isRedisCircuitOpen(),
      telemetry: { ...telemetry, hitRatePct },
    };
  }

  const [pong, size] = res.value;
  return {
    configured: true,
    connected: pong === 'PONG',
    pingMs: Number((performance.now() - started).toFixed(1)),
    dbSize: Number(size ?? 0),
    circuitOpen: isRedisCircuitOpen(),
    telemetry: { ...telemetry, hitRatePct },
  };
}

export function getRedisTelemetrySnapshot() {
  const totalLookups = telemetry.hits + telemetry.misses;
  const hitRatePct = totalLookups > 0 ? Number(((telemetry.hits / totalLookups) * 100).toFixed(1)) : 0;
  return {
    ...telemetry,
    hitRatePct,
    circuitOpen: isRedisCircuitOpen(),
  };
}

/**
 * Prevents Turnstile token replay via single-use atomic SET NX EX.
 * Returns true if token is fresh, false if already used, or null if Redis is unavailable.
 */
export async function redisClaimTurnstileTokenOnce(tokenHash: string, ttlSeconds = 360): Promise<boolean | null> {
  const res = await withRedisGuard(async (r) => {
    const out = await r.set(`${getRedisKeyPrefix()}:ts_used:${tokenHash}`, '1', { nx: true, ex: ttlSeconds });
    return out === 'OK';
  }, 1);
  if (!res.ok) return null;
  telemetry.rateLimitOps += 1;
  return res.value;
}

/**
 * Increments a daily operational counter in Redis (used for free-tier QStash / FCM awareness).
 */
export async function redisIncrementDailyCounter(scope: string, dayKey: string): Promise<number | null> {
  const key = `${getRedisKeyPrefix()}:quota:${scope}:${dayKey}`;
  const res = await withRedisGuard(async (r) => {
    const count = await r.incr(key);
    if (count === 1) {
      await r.expire(key, 172_800);
    }
    return Number(count);
  }, 2);
  if (!res.ok) return null;
  return res.value;
}

/**
 * Lightweight Redis NX cooldown lock for periodic background sweeps without spamming DB.
 * Returns true if lock acquired; false if still in cooldown or Redis unavailable.
 */
export async function redisAcquireCooldownLock(scope: string, ttlSeconds = 300): Promise<boolean> {
  const res = await withRedisGuard(async (r) => {
    const out = await r.set(`${getRedisKeyPrefix()}:lock:${scope}`, '1', { nx: true, ex: ttlSeconds });
    return out === 'OK';
  }, 1);
  return res.ok ? Boolean(res.value) : false;
}

const localLastPresenceTouchMs = new Map<string, number>();

/**
 * Records an estimated user activity timestamp in an Upstash Redis sorted set (throttled per user to 25s).
 * Safely no-ops if Redis is offline.
 */
export async function touchUserPresenceHeartbeat(userId: string): Promise<void> {
  if (!userId) return;
  const nowMs = Date.now();
  const prevMs = localLastPresenceTouchMs.get(userId) ?? 0;
  if (nowMs - prevMs < 25_000) return;
  localLastPresenceTouchMs.set(userId, nowMs);
  if (localLastPresenceTouchMs.size > 2000) {
    const cutoff = nowMs - 30 * 60_000;
    for (const [uid, ts] of localLastPresenceTouchMs.entries()) {
      if (ts < cutoff) localLastPresenceTouchMs.delete(uid);
    }
  }

  const key = `${getRedisKeyPrefix()}:live_presence_users`;
  await withRedisGuard(async (r) => {
    await r.zadd(key, { score: nowMs, member: userId });
    await r.zremrangebyscore(key, 0, nowMs - 31 * 60_000);
    await r.expire(key, 2400);
    return true;
  }, 3);
}

export async function getRedisRecentActiveUserIds(sinceMs: number): Promise<string[]> {
  const key = `${getRedisKeyPrefix()}:live_presence_users`;
  const res = await withRedisGuard(async (r) => {
    const members = await r.zrange<string[]>(key, sinceMs, '+inf', { byScore: true });
    return Array.isArray(members) ? members : [];
  }, 1);
  if (res.ok) return res.value;
  return [];
}
