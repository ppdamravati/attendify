// server/lib/env.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
var envLoaded = false;
var cachedServerConfig = null;
function ensureServerEnvLoaded() {
  if (envLoaded) return;
  envLoaded = true;
  const envPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, quiet: true });
  }
}
function hkdfFallback(domain) {
  const rootKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "dev-ephemeral-attendify-key-not-for-production";
  return Buffer.from(crypto.hkdfSync("sha256", Buffer.from(rootKey), Buffer.from("attendify-5.0"), Buffer.from(domain), 32));
}
function computeServerConfig() {
  ensureServerEnvLoaded();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const supabaseSecretKey = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || "").trim();
  const supabaseAnonKey = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();
  const brevoApiKey = (process.env.BREVO_API_KEY || "").trim();
  const brevoSenderEmail = (process.env.BREVO_SENDER_EMAIL || "").trim();
  const brevoSenderName = (process.env.BREVO_SENDER_NAME || "Attendify").trim();
  const appUrl = (process.env.APP_URL || process.env.APP_PUBLIC_URL || "http://localhost:5173").trim().replace(/\/$/, "");
  const turnstileSecretKey = (process.env.TURNSTILE_SECRET_KEY || "").trim();
  const upstashRedisUrl = (process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const upstashRedisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  const otpHmacSecret = process.env.OTP_HMAC_SECRET?.trim() ? Buffer.from(process.env.OTP_HMAC_SECRET.trim(), "utf8") : hkdfFallback("otp-hmac-v1");
  const sessionSecret = process.env.SESSION_SECRET?.trim() ? Buffer.from(process.env.SESSION_SECRET.trim(), "utf8") : hkdfFallback("session-hmac-v1");
  const mfaEncryptionKey = process.env.MFA_ENCRYPTION_KEY?.trim() ? crypto.createHash("sha256").update(process.env.MFA_ENCRYPTION_KEY.trim()).digest() : hkdfFallback("mfa-aes256-v1");
  return {
    supabaseUrl,
    supabaseSecretKey,
    supabaseAnonKey,
    brevoApiKey,
    brevoSenderEmail,
    brevoSenderName,
    appUrl,
    turnstileSecretKey,
    upstashRedisUrl,
    upstashRedisToken,
    otpHmacSecret,
    sessionSecret,
    mfaEncryptionKey,
    statusReport: {
      hasSupabaseUrl: Boolean(supabaseUrl),
      hasSupabaseSecretKey: Boolean(supabaseSecretKey),
      supabaseConfigured: Boolean(supabaseUrl && supabaseSecretKey),
      redisConfigured: Boolean(upstashRedisUrl && upstashRedisToken),
      brevoConfigured: Boolean(brevoApiKey && brevoSenderEmail),
      brevoSenderConfigured: Boolean(brevoSenderEmail),
      turnstileConfigured: Boolean(turnstileSecretKey),
      explicitOtpSecret: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
      explicitSessionSecret: Boolean(process.env.SESSION_SECRET?.trim()),
      explicitMfaKey: Boolean(process.env.MFA_ENCRYPTION_KEY?.trim())
    }
  };
}
function getServerConfig() {
  if (!cachedServerConfig) {
    cachedServerConfig = computeServerConfig();
  }
  return cachedServerConfig;
}
var cachedAdminDb = null;
var cachedSettingsRow = null;
var SETTINGS_CACHE_TTL_MS = 3e4;
function getServerDb() {
  const cfg = getServerConfig();
  if (!cfg.supabaseUrl || !cfg.supabaseSecretKey) {
    throw new Error("Server database credentials are not configured");
  }
  if (!cachedAdminDb) {
    cachedAdminDb = createClient(cfg.supabaseUrl, cfg.supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return cachedAdminDb;
}
async function getCachedInstitutionSettings() {
  const now = Date.now();
  if (cachedSettingsRow && now - cachedSettingsRow.fetchedAt < SETTINGS_CACHE_TTL_MS) {
    return cachedSettingsRow.data;
  }
  const db = getServerDb();
  const { data } = await db.from("institution_settings").select("*").limit(1).maybeSingle();
  cachedSettingsRow = { data: data ?? null, fetchedAt: now };
  return cachedSettingsRow.data;
}
function invalidateInstitutionSettingsCache() {
  cachedSettingsRow = null;
}

// server/lib/crypto.ts
import crypto2 from "node:crypto";
import argon2 from "argon2";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import * as OTPAuth from "otpauth";
var MAX_CONCURRENT_ARGON2 = 6;
var activeHashes = 0;
var waitQueue = [];
async function withArgon2Slot(fn) {
  if (activeHashes >= MAX_CONCURRENT_ARGON2) {
    if (waitQueue.length > 32) {
      throw new Error("Password hashing capacity busy; please retry in a moment.");
    }
    await new Promise((resolve) => waitQueue.push(resolve));
  }
  activeHashes += 1;
  try {
    return await fn();
  } finally {
    activeHashes -= 1;
    const next = waitQueue.shift();
    if (next) next();
  }
}
var ARGON2ID_PARAMS = {
  m: 19456,
  // 19 MiB (OWASP recommended minimum memory for Argon2id)
  t: 2,
  // 2 iterations
  p: 1,
  // 1 lane
  dkLen: 32
};
async function hashPasswordArgon2id(password, options) {
  const minLen = options?.allowLegacyLength ? 6 : 12;
  if (password.length < minLen || password.length > 128) {
    throw new Error(`Password must be between ${minLen} and 128 characters.`);
  }
  return withArgon2Slot(async () => {
    try {
      return await argon2.hash(password, {
        type: argon2.argon2id,
        memoryCost: ARGON2ID_PARAMS.m,
        timeCost: ARGON2ID_PARAMS.t,
        parallelism: ARGON2ID_PARAMS.p,
        hashLength: ARGON2ID_PARAMS.dkLen
      });
    } catch {
      const saltBuf = crypto2.randomBytes(16);
      const safeSalt = Uint8Array.from(saltBuf);
      const safePwd = new TextEncoder().encode(password);
      const derived = await argon2idAsync(safePwd, safeSalt, ARGON2ID_PARAMS);
      const saltB64 = saltBuf.toString("base64").replace(/=+$/, "");
      const hashB64 = Buffer.from(derived).toString("base64").replace(/=+$/, "");
      return `$argon2id$v=19$m=${ARGON2ID_PARAMS.m},t=${ARGON2ID_PARAMS.t},p=${ARGON2ID_PARAMS.p}$${saltB64}$${hashB64}`;
    }
  });
}
async function verifyPasswordArgon2id(password, phcHash) {
  if (!password || !phcHash.startsWith("$argon2id$")) return false;
  return withArgon2Slot(async () => {
    try {
      return await argon2.verify(phcHash, password);
    } catch {
      const parts = phcHash.split("$");
      if (parts.length !== 6) return false;
      const paramMap = Object.fromEntries(
        parts[3].split(",").map((kv) => {
          const [k, v] = kv.split("=");
          return [k, Number(v)];
        })
      );
      const m = Number(paramMap.m);
      const t = Number(paramMap.t);
      const p = Number(paramMap.p);
      if (!Number.isFinite(m) || !Number.isFinite(t) || !Number.isFinite(p)) return false;
      const salt = Uint8Array.from(Buffer.from(parts[4], "base64"));
      const expected = Buffer.from(parts[5], "base64");
      const actual = Buffer.from(
        await argon2idAsync(new TextEncoder().encode(password), salt, { m, t, p, dkLen: expected.length })
      );
      if (actual.length !== expected.length) return false;
      return crypto2.timingSafeEqual(actual, expected);
    }
  });
}
function generateNumericOtp() {
  return String(crypto2.randomInt(0, 1e6)).padStart(6, "0");
}
function computeOtpHmac(purpose, email, challengeId, otp) {
  const { otpHmacSecret } = getServerConfig();
  return crypto2.createHmac("sha256", otpHmacSecret).update(`${purpose}:${email.trim().toLowerCase()}:${challengeId}:${otp.trim()}`).digest("hex");
}
function generateOpaqueToken(bytes = 32) {
  return crypto2.randomBytes(bytes).toString("base64url");
}
function hashToken(rawToken) {
  const { sessionSecret } = getServerConfig();
  return crypto2.createHmac("sha256", sessionSecret).update(rawToken).digest("hex");
}
function hashOpaqueSecret(rawSecret) {
  const { otpHmacSecret } = getServerConfig();
  return crypto2.createHmac("sha256", otpHmacSecret).update(rawSecret).digest("hex");
}
function sha256Hex(value) {
  return crypto2.createHash("sha256").update(value).digest("hex");
}
function constantTimeEqualHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto2.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  } catch {
    return false;
  }
}
function maskEmail(email) {
  const parts = email.trim().split("@");
  if (parts.length !== 2) return "***";
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0] ?? "*"}***@${domain}`;
  return `${local.slice(0, 2)}${"*".repeat(Math.min(6, local.length - 2))}@${domain}`;
}
function encryptMfaSecret(base32Secret) {
  const { mfaEncryptionKey } = getServerConfig();
  const iv = crypto2.randomBytes(12);
  const cipher = crypto2.createCipheriv("aes-256-gcm", mfaEncryptionKey, iv);
  const enc = Buffer.concat([cipher.update(base32Secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encryptedSecret: enc.toString("base64"),
    iv: iv.toString("base64"),
    authTag: tag.toString("base64")
  };
}
function decryptMfaSecret(encryptedSecret, iv, authTag) {
  const { mfaEncryptionKey } = getServerConfig();
  const decipher = crypto2.createDecipheriv(
    "aes-256-gcm",
    mfaEncryptionKey,
    Buffer.from(iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(authTag, "base64"));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(encryptedSecret, "base64")),
    decipher.final()
  ]);
  return dec.toString("utf8");
}
function createTotpSetup(email) {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: "Attendify",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret
  });
  return {
    secretBase32: secret.base32,
    otpauthUri: totp.toString()
  };
}
function verifyTotpCode(secretBase32, code, lastUsedTimestep) {
  const cleanCode = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) {
    return { valid: false, timestep: null };
  }
  const totp = new OTPAuth.TOTP({
    issuer: "Attendify",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32)
  });
  const delta = totp.validate({ token: cleanCode, window: 1 });
  if (delta === null) {
    return { valid: false, timestep: null };
  }
  const currentTimestep = Math.floor(Date.now() / 1e3 / 30) + delta;
  if (lastUsedTimestep !== null && currentTimestep <= lastUsedTimestep) {
    return { valid: false, timestep: currentTimestep, replayed: true };
  }
  return { valid: true, timestep: currentTimestep };
}
function generateRecoveryCodes(count = 8) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    let raw = "";
    for (let j = 0; j < 8; j += 1) {
      raw += alphabet[crypto2.randomInt(0, alphabet.length)];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}

// server/lib/redis.ts
import { Redis } from "@upstash/redis";
var REDIS_TIMEOUT_MS = 2500;
var CIRCUIT_OPEN_MS = 15e3;
var CIRCUIT_ERROR_THRESHOLD = 3;
var CACHE_TTL = {
  DASHBOARD_SUMMARY: 30,
  SUBJECT_ATTENDANCE: 60,
  TIMETABLE: 300,
  ACADEMIC_SETTINGS: 600,
  NOTIFICATION_COUNT: 15,
  ATTENDANCE_HISTORY: 45
};
var cachedClient = null;
var cachedClientKey = "";
var circuitOpenUntil = 0;
var consecutiveRedisErrors = 0;
var inflightRedisGets = /* @__PURE__ */ new Map();
var telemetry = {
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
  lastErrorAt: null
};
function getRedisClient() {
  const cfg = getServerConfig();
  if (!cfg.upstashRedisUrl || !cfg.upstashRedisToken) {
    return null;
  }
  const cacheSig = `${cfg.upstashRedisUrl}:${cfg.upstashRedisToken.length}`;
  if (!cachedClient || cachedClientKey !== cacheSig) {
    cachedClient = new Redis({
      url: cfg.upstashRedisUrl,
      token: cfg.upstashRedisToken
    });
    cachedClientKey = cacheSig;
  }
  return cachedClient;
}
function isRedisCircuitOpen() {
  return Date.now() < circuitOpenUntil;
}
async function withRedisGuard(operation, cmdWeight = 1) {
  const client = getRedisClient();
  if (!client) {
    return { ok: false, reason: "not_configured" };
  }
  if (isRedisCircuitOpen()) {
    telemetry.bypassedByCircuit += 1;
    return { ok: false, reason: "circuit_open" };
  }
  const started = performance.now();
  let timer;
  try {
    const value = await Promise.race([
      operation(client),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Redis operation timeout")), REDIS_TIMEOUT_MS);
      })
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
    telemetry.lastErrorMessage = err instanceof Error ? err.message : "Redis error";
    telemetry.lastErrorAt = (/* @__PURE__ */ new Date()).toISOString();
    if (consecutiveRedisErrors >= CIRCUIT_ERROR_THRESHOLD) {
      circuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS;
    }
    return { ok: false, reason: telemetry.lastErrorMessage };
  }
}
function buildCacheKey(institutionId, ...parts) {
  const safeInst = institutionId.trim() || "default";
  return `attendify:v1:inst:${safeInst}:${parts.map((p) => String(p).replace(/[^a-zA-Z0-9_-]/g, "_")).join(":")}`;
}
async function redisGetJson(key) {
  const existing = inflightRedisGets.get(key);
  if (existing) {
    const val = await existing;
    if (val !== null && val !== void 0) {
      telemetry.hits += 1;
      return val;
    }
    return null;
  }
  const getPromise = (async () => {
    const res = await withRedisGuard((r) => r.get(key), 1);
    if (!res.ok) return null;
    return res.value ?? null;
  })();
  inflightRedisGets.set(key, getPromise);
  let value = null;
  try {
    value = await getPromise;
  } finally {
    inflightRedisGets.delete(key);
  }
  if (value !== null && value !== void 0) {
    telemetry.hits += 1;
    return value;
  }
  telemetry.misses += 1;
  return null;
}
async function redisSetJson(key, value, ttlSeconds) {
  inflightRedisGets.delete(key);
  const res = await withRedisGuard((r) => r.set(key, value, { ex: Math.max(1, Math.floor(ttlSeconds)) }), 1);
  if (res.ok) {
    telemetry.sets += 1;
    return true;
  }
  return false;
}
async function redisDeleteKeys(keys) {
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
var inflightCacheFetches = /* @__PURE__ */ new Map();
async function redisCacheGetOrSet(params) {
  const cached = await redisGetJson(params.key);
  if (cached !== null) {
    return { data: cached, cacheStatus: "hit" };
  }
  const existingInflight = inflightCacheFetches.get(params.key);
  if (existingInflight) {
    return await existingInflight;
  }
  const runFetch = (async () => {
    const fetchStartMs = Date.now();
    const freshData = await params.fetcher();
    let skipWrite = false;
    if (params.fenceKey) {
      const fenceRes = await withRedisGuard((r) => r.get(params.fenceKey), 1);
      if (fenceRes.ok && typeof fenceRes.value === "number" && fenceRes.value >= fetchStartMs - 50) {
        skipWrite = true;
      }
    }
    if (!skipWrite) {
      await redisSetJson(params.key, freshData, params.ttlSeconds);
    }
    return { data: freshData, cacheStatus: getRedisClient() ? "miss" : "bypass" };
  })();
  inflightCacheFetches.set(params.key, runFetch);
  try {
    return await runFetch;
  } finally {
    inflightCacheFetches.delete(params.key);
  }
}
async function invalidateAttendanceMutationCaches(params) {
  const inst = params.institutionId || "default";
  const todayStr = params.sessionDate || new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(/* @__PURE__ */ new Date());
  const keysToDelete = [
    buildCacheKey(inst, "admin", "overview"),
    buildCacheKey(inst, "sessions", "today", todayStr)
  ];
  if (params.teacherId) {
    keysToDelete.push(buildCacheKey(inst, "teacher", params.teacherId, "overview"));
  }
  for (const sid of params.studentIds) {
    keysToDelete.push(buildCacheKey(inst, "student", sid, "overview"));
    keysToDelete.push(buildCacheKey(inst, "student", sid, "subjects"));
  }
  const fenceKey = buildCacheKey(inst, "fence", "attendance");
  const nowMs = Date.now();
  const cmdCount = Math.ceil(keysToDelete.length / 100) + 1;
  const res = await withRedisGuard(async (r) => {
    const pipe = r.pipeline();
    for (let i = 0; i < keysToDelete.length; i += 100) {
      pipe.del(...keysToDelete.slice(i, i + 100));
    }
    pipe.set(fenceKey, nowMs, { ex: 15 });
    return pipe.exec();
  }, cmdCount);
  if (res.ok) {
    telemetry.invalidations += keysToDelete.length;
    return { keysInvalidated: keysToDelete.length };
  }
  return { keysInvalidated: 0 };
}
async function invalidateNotificationUnreadCache(userId, institutionId = "default") {
  await redisDeleteKeys([buildCacheKey(institutionId, "notif", "unread", userId)]);
}
var settingsL1Cache = null;
var SETTINGS_L1_TTL_MS = 3e4;
async function invalidateInstitutionSettingsRedisCache(institutionId = "default") {
  settingsL1Cache = null;
  invalidateInstitutionSettingsCache();
  await redisDeleteKeys([buildCacheKey(institutionId, "settings")]);
}
async function getInstitutionSettingsWithRedis(institutionId = "default") {
  const now = Date.now();
  if (settingsL1Cache && now - settingsL1Cache.fetchedAt < SETTINGS_L1_TTL_MS) {
    return settingsL1Cache.data;
  }
  const key = buildCacheKey(institutionId, "settings");
  const cached = await redisGetJson(key);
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
var ttEpochL1 = /* @__PURE__ */ new Map();
var ttEpochInflight = /* @__PURE__ */ new Map();
async function getTimetableEpoch(institutionId = "default") {
  const cached = ttEpochL1.get(institutionId);
  if (cached && Date.now() - cached.fetchedAt < 3e3) {
    return cached.epoch;
  }
  const existing = ttEpochInflight.get(institutionId);
  if (existing) return existing;
  const key = buildCacheKey(institutionId, "tt", "epoch");
  const p = (async () => {
    const res = await withRedisGuard((r) => r.get(key), 1);
    const epoch = res.ok && typeof res.value === "number" ? res.value : 1;
    ttEpochL1.set(institutionId, { epoch, fetchedAt: Date.now() });
    return epoch;
  })().finally(() => {
    ttEpochInflight.delete(institutionId);
  });
  ttEpochInflight.set(institutionId, p);
  return p;
}
async function invalidateTimetableCaches(institutionId = "default") {
  ttEpochL1.delete(institutionId);
  const key = buildCacheKey(institutionId, "tt", "epoch");
  await withRedisGuard((r) => r.incr(key), 1);
}
async function redisPeekRateBuckets(bucketKeys) {
  if (bucketKeys.length === 0) return {};
  const prefixed = bucketKeys.map((k) => `attendify:v1:rl:${k}`);
  const res = await withRedisGuard((r) => r.mget(...prefixed), 1);
  if (!res.ok) return null;
  const out = {};
  bucketKeys.forEach((k, idx) => {
    const val = res.value[idx];
    out[k] = val ? Number(val) : 0;
  });
  return out;
}
async function redisConsumeRateLimit(bucketKey, maxAttempts, windowSeconds, cooldownSeconds) {
  const safeKey = `attendify:v1:rl:${bucketKey}`;
  const res = await withRedisGuard(async (r) => {
    const pipe = r.pipeline();
    pipe.incr(safeKey);
    pipe.ttl(safeKey);
    return await pipe.exec();
  }, 2);
  if (!res.ok) return null;
  telemetry.rateLimitOps += 1;
  const [count, ttl] = res.value;
  if (ttl < 0 || count === 1) {
    await withRedisGuard((r) => r.expire(safeKey, windowSeconds), 1);
  }
  const shouldBlock = Number(count) > maxAttempts;
  if (shouldBlock && Number(count) === maxAttempts + 1 && cooldownSeconds > windowSeconds) {
    await withRedisGuard((r) => r.expire(safeKey, cooldownSeconds), 1);
  }
  return {
    allowed: !shouldBlock,
    attemptCount: Number(count),
    retryAfterSeconds: shouldBlock ? Math.max(1, ttl > 0 ? ttl : cooldownSeconds) : 0
  };
}
async function pingRedisHealth() {
  const cfg = getServerConfig();
  const configured = Boolean(cfg.upstashRedisUrl && cfg.upstashRedisToken);
  const totalLookups = telemetry.hits + telemetry.misses;
  const hitRatePct = totalLookups > 0 ? Number((telemetry.hits / totalLookups * 100).toFixed(1)) : 0;
  if (!configured) {
    return {
      configured: false,
      connected: false,
      pingMs: null,
      dbSize: null,
      circuitOpen: false,
      telemetry: { ...telemetry, hitRatePct }
    };
  }
  const started = performance.now();
  const res = await withRedisGuard(async (r) => {
    const pipe = r.pipeline();
    pipe.ping();
    pipe.dbsize();
    return await pipe.exec();
  }, 2);
  if (!res.ok) {
    return {
      configured: true,
      connected: false,
      pingMs: null,
      dbSize: null,
      circuitOpen: isRedisCircuitOpen(),
      telemetry: { ...telemetry, hitRatePct }
    };
  }
  const [pong, size] = res.value;
  return {
    configured: true,
    connected: pong === "PONG",
    pingMs: Number((performance.now() - started).toFixed(1)),
    dbSize: Number(size ?? 0),
    circuitOpen: isRedisCircuitOpen(),
    telemetry: { ...telemetry, hitRatePct }
  };
}

// server/lib/http.ts
var SESSION_COOKIE_NAME = "attendify_sid";
async function readJsonBody(req, maxBytes = 65536) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === "string") {
    return JSON.parse(req.body || "{}");
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request payload exceeds maximum allowed size");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}
function sendJson(res, status, payload, extraHeaders) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(payload));
}
function parseCookies(req) {
  const header = req.headers.cookie ?? "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}
function buildSessionCookie(rawToken, maxAgeSeconds, req) {
  const isProd = process.env.NODE_ENV === "production" || req.headers["x-forwarded-proto"] === "https" || Boolean(req.socket?.encrypted);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax"
  ];
  if (maxAgeSeconds !== null) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  }
  if (isProd) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
function clearSessionCookie(req) {
  return buildSessionCookie("", 0, req);
}
function getClientIp(req) {
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && cf.trim()) return cf.trim();
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) return xff.split(",")[0].trim();
  return req.socket?.remoteAddress ?? "unknown";
}
function getIpHash(req) {
  return sha256Hex(`ip:${getClientIp(req)}`);
}
function getUserAgentLabel(req) {
  const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "Web Browser";
  return ua.slice(0, 180);
}
async function verifyTurnstileServer(token, req) {
  const { turnstileSecretKey } = getServerConfig();
  if (!turnstileSecretKey) {
    return { verified: true, skipped: true };
  }
  if (!token || token.trim().length < 10) {
    return { verified: false, error: "Please complete the security check before continuing." };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5e3);
    const form = new URLSearchParams();
    form.set("secret", turnstileSecretKey);
    form.set("response", token.trim());
    const ip = getClientIp(req);
    if (ip !== "unknown") form.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!res.ok) return { verified: false, error: "Bot verification service unavailable." };
    const json = await res.json();
    return json.success ? { verified: true } : { verified: false, error: "Security verification failed. Please retry." };
  } catch {
    return { verified: false, error: "Unable to reach bot verification service." };
  }
}
async function consumeRateLimit(bucketKey, maxAttempts, windowSeconds, cooldownSeconds) {
  const redisRes = await redisConsumeRateLimit(bucketKey, maxAttempts, windowSeconds, cooldownSeconds);
  if (redisRes) {
    return redisRes;
  }
  const db = getServerDb();
  const now = /* @__PURE__ */ new Date();
  const { data: existing } = await db.from("auth_rate_limits").select("*").eq("bucket_key", bucketKey).maybeSingle();
  if (existing) {
    if (existing.blocked_until && new Date(existing.blocked_until) > now) {
      const retry = Math.ceil((new Date(existing.blocked_until).getTime() - now.getTime()) / 1e3);
      return { allowed: false, attemptCount: existing.attempt_count, retryAfterSeconds: Math.max(1, retry) };
    }
    const ageSec = (now.getTime() - new Date(existing.window_start).getTime()) / 1e3;
    if (ageSec > windowSeconds) {
      await db.from("auth_rate_limits").update({ window_start: now.toISOString(), attempt_count: 1, blocked_until: null, updated_at: now.toISOString() }).eq("bucket_key", bucketKey);
      return { allowed: true, attemptCount: 1, retryAfterSeconds: 0 };
    }
    const nextCount = Number(existing.attempt_count) + 1;
    const shouldBlock = nextCount > maxAttempts;
    const blockedUntil = shouldBlock ? new Date(now.getTime() + cooldownSeconds * 1e3).toISOString() : null;
    await db.from("auth_rate_limits").update({ attempt_count: nextCount, blocked_until: blockedUntil, updated_at: now.toISOString() }).eq("bucket_key", bucketKey);
    return { allowed: !shouldBlock, attemptCount: nextCount, retryAfterSeconds: shouldBlock ? cooldownSeconds : 0 };
  }
  await db.from("auth_rate_limits").insert({
    bucket_key: bucketKey,
    window_start: now.toISOString(),
    attempt_count: 1,
    blocked_until: null
  });
  return { allowed: true, attemptCount: 1, retryAfterSeconds: 0 };
}
function runInBackground(task) {
  const promise = (typeof task === "function" ? task() : task).catch(() => void 0);
  const vercelCtxSym = Symbol.for("@vercel/request-context");
  const ctxStore = globalThis[vercelCtxSym];
  const waitUntil = ctxStore?.get?.()?.waitUntil;
  if (typeof waitUntil === "function") {
    waitUntil(promise);
  }
}
async function logSecurityEvent(params) {
  try {
    const db = getServerDb();
    await db.from("security_audit_logs").insert({
      actor_id: params.actorId ?? null,
      actor_email: params.actorEmail ?? null,
      actor_role: params.actorRole ?? null,
      event_type: params.eventType,
      severity: params.severity ?? "info",
      target_user_id: params.targetUserId ?? null,
      target_resource: params.targetResource ?? null,
      ip_hash: params.ipHash ?? null,
      user_agent: params.userAgent ?? null,
      aal_level: params.aalLevel ?? null,
      metadata: params.metadata ?? {}
    });
  } catch {
  }
}

// server/lib/perf.ts
var MAX_SAMPLES = 250;
var samples = [];
function recordApiTiming(sample) {
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) {
    samples.shift();
  }
}
function getApiPerformanceSummary() {
  const byRoute = /* @__PURE__ */ new Map();
  for (const s of samples) {
    const key = `${s.method} ${s.route}`;
    const list = byRoute.get(key) ?? [];
    list.push(s);
    byRoute.set(key, list);
  }
  const routes = [...byRoute.entries()].map(([route, list]) => {
    const sorted = list.map((x) => x.durationMs).sort((a, b) => a - b);
    const sum = sorted.reduce((acc, n) => acc + n, 0);
    const p50Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.5));
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return {
      route,
      count: list.length,
      avgMs: Number((sum / list.length).toFixed(1)),
      p50Ms: Number((sorted[p50Idx] ?? 0).toFixed(1)),
      p95Ms: Number((sorted[p95Idx] ?? 0).toFixed(1)),
      maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(1)),
      errorCount: list.filter((x) => x.status >= 500).length
    };
  }).sort((a, b) => b.avgMs - a.avgMs);
  const recentSlowRequests = [...samples].filter((s) => s.durationMs >= 800).slice(-15).reverse();
  return {
    sampleCount: samples.length,
    routes,
    recentSlowRequests
  };
}

// server/routes/authRoutes.ts
import crypto4 from "node:crypto";
import { z } from "zod";

// server/services/otp.ts
import crypto3 from "node:crypto";
var OTP_VALIDITY_SECONDS = 300;
var OTP_RESEND_COOLDOWN_SECONDS = 60;
var OTP_MAX_ATTEMPTS = 5;
async function createOtpChallenge(params) {
  const email = params.email.trim().toLowerCase();
  const emailHash = sha256Hex(email);
  const ipHash = params.req ? getIpHash(params.req) : "internal";
  const db = getServerDb();
  const [cooldown, dailyAccountCap, ipCap] = await Promise.all([
    consumeRateLimit(`otp_cd:${params.purpose}:${emailHash}`, 1, OTP_RESEND_COOLDOWN_SECONDS, OTP_RESEND_COOLDOWN_SECONDS),
    consumeRateLimit(`otp_day:${params.purpose}:${emailHash}`, 12, 86400, 3600),
    // Shared college campus Wi-Fi allowance (250 requests/hr per NAT IP) while per-email limits remain strict
    consumeRateLimit(`otp_ip:${params.purpose}:${ipHash}`, 250, 3600, 900),
    db.from("otp_challenges").update({ invalidated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("email", email).eq("purpose", params.purpose).is("consumed_at", null).is("invalidated_at", null)
  ]);
  if (!cooldown.allowed) {
    return {
      ok: false,
      retryAfterSeconds: cooldown.retryAfterSeconds,
      error: `Please wait ${cooldown.retryAfterSeconds} seconds before requesting another verification code.`
    };
  }
  if (!dailyAccountCap.allowed || !ipCap.allowed) {
    return {
      ok: false,
      retryAfterSeconds: Math.max(dailyAccountCap.retryAfterSeconds, ipCap.retryAfterSeconds),
      error: "Verification request limit reached. Please try again later."
    };
  }
  const challengeId = crypto3.randomUUID();
  const otp = generateNumericOtp();
  const otpHmac = computeOtpHmac(params.purpose, email, challengeId, otp);
  const expiresAt = new Date(Date.now() + OTP_VALIDITY_SECONDS * 1e3).toISOString();
  const { error } = await db.from("otp_challenges").insert({
    id: challengeId,
    purpose: params.purpose,
    user_id: params.userId ?? null,
    email,
    otp_hmac: otpHmac,
    attempts: 0,
    max_attempts: OTP_MAX_ATTEMPTS,
    expires_at: expiresAt,
    ip_hash: ipHash,
    metadata: params.metadata ?? {}
  });
  if (error) {
    return { ok: false, error: "Unable to initialize verification challenge." };
  }
  return { ok: true, challengeId, otp, expiresAt };
}
async function verifyOtpChallenge(params) {
  const codeClean = params.otp.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(codeClean)) {
    return { ok: false, code: "INVALID_FORMAT", error: "Enter the 6-digit numeric verification code." };
  }
  const email = params.email.trim().toLowerCase();
  const db = getServerDb();
  const { data: challenge, error } = await db.from("otp_challenges").select("*").eq("id", params.challengeId).eq("purpose", params.purpose).eq("email", email).maybeSingle();
  if (error || !challenge) {
    return { ok: false, code: "NOT_FOUND", error: "Verification challenge not found. Request a new code." };
  }
  if (challenge.consumed_at) {
    return { ok: false, code: "CONSUMED", error: "This verification code has already been used." };
  }
  if (challenge.invalidated_at) {
    return { ok: false, code: "INVALIDATED", error: "A newer verification code replaced this challenge." };
  }
  if (new Date(challenge.expires_at) <= /* @__PURE__ */ new Date()) {
    return { ok: false, code: "EXPIRED", error: "This verification code has expired. Request a fresh code." };
  }
  if (challenge.attempts >= challenge.max_attempts) {
    return { ok: false, code: "MAX_ATTEMPTS", error: "Too many incorrect attempts. Please request a new code." };
  }
  const expectedHmac = computeOtpHmac(params.purpose, email, params.challengeId, codeClean);
  const matches = constantTimeEqualHex(expectedHmac, challenge.otp_hmac);
  if (!matches) {
    const nextAttempts = Number(challenge.attempts) + 1;
    await db.from("otp_challenges").update({ attempts: nextAttempts }).eq("id", params.challengeId).is("consumed_at", null);
    const remaining = Math.max(0, Number(challenge.max_attempts) - nextAttempts);
    return {
      ok: false,
      code: remaining === 0 ? "MAX_ATTEMPTS" : "INCORRECT",
      attemptsRemaining: remaining,
      error: remaining === 0 ? "Maximum failed attempts reached for this code. Request a new code." : `Incorrect verification code. ${remaining} attempt(s) remaining.`
    };
  }
  let rawAuthToken;
  let authTokenHash = null;
  let authExpires = null;
  if (params.issueAuthorization) {
    rawAuthToken = generateOpaqueToken(32);
    authTokenHash = hashOpaqueSecret(rawAuthToken);
    authExpires = new Date(Date.now() + 15 * 60 * 1e3).toISOString();
  }
  const { data: updated, error: updateErr } = await db.from("otp_challenges").update({
    consumed_at: (/* @__PURE__ */ new Date()).toISOString(),
    authorization_token_hash: authTokenHash,
    authorization_expires_at: authExpires
  }).eq("id", params.challengeId).is("consumed_at", null).is("invalidated_at", null).select("*").maybeSingle();
  if (updateErr || !updated) {
    return { ok: false, code: "CONSUMED", error: "Verification code was already consumed." };
  }
  return {
    ok: true,
    challenge: updated,
    authorizationToken: rawAuthToken
  };
}
async function consumeChallengeAuthorizationToken(params) {
  const token = params.authorizationToken.trim();
  if (!token) {
    return { ok: false, error: "Missing verification authorization token." };
  }
  const db = getServerDb();
  const tokenHash = hashOpaqueSecret(token);
  const { data: challenge } = await db.from("otp_challenges").select("*").eq("authorization_token_hash", tokenHash).eq("purpose", params.purpose).eq("email", params.email.trim().toLowerCase()).maybeSingle();
  if (!challenge || !challenge.consumed_at) {
    return { ok: false, error: "Invalid or unverified email authorization." };
  }
  if (challenge.authorization_consumed_at) {
    return { ok: false, error: "Authorization token has already been used." };
  }
  if (!challenge.authorization_expires_at || new Date(challenge.authorization_expires_at) <= /* @__PURE__ */ new Date()) {
    return { ok: false, error: "Verification authorization expired. Verify your email again." };
  }
  const { data: locked } = await db.from("otp_challenges").update({ authorization_consumed_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", challenge.id).is("authorization_consumed_at", null).select("*").maybeSingle();
  if (!locked) {
    return { ok: false, error: "Authorization token already consumed." };
  }
  return { ok: true, challenge: locked };
}

// server/services/emailTemplates.ts
var EMAIL_TEMPLATE_CATALOG = [
  {
    key: "verification_otp",
    name: "Email Verification OTP",
    category: "registration",
    priority: 1,
    description: "6-digit verification code sent during Step 2 of Student Registration.",
    sampleVariables: { firstName: "Aarav", otp: "482916" }
  },
  {
    key: "registration_submitted",
    name: "Registration Confirmation",
    category: "registration",
    priority: 2,
    description: "Confirms email verification and password setup while awaiting administrator approval.",
    sampleVariables: { firstName: "Aarav", applicationRef: "APP-94A21C08", submittedDate: "15 Dec 2026", prn: "PRN2026001", rollNumber: "CSE3A12" }
  },
  {
    key: "account_approved",
    name: "Account Approved & Activated",
    category: "approval",
    priority: 2,
    description: "Welcomes the student after administrator enrollment verification.",
    sampleVariables: { firstName: "Aarav" }
  },
  {
    key: "account_rejected",
    name: "Application Requires Attention / Rejected",
    category: "approval",
    priority: 2,
    description: "Neutral explanation when registration could not be approved, with institutional guidance.",
    sampleVariables: { firstName: "Aarav", guidance: "Your submitted PRN did not match semester enrollment records. Please visit the Academic Office or submit updated details." }
  },
  {
    key: "registration_info_requested",
    name: "Clarification Requested",
    category: "approval",
    priority: 2,
    description: "Asks the applicant to clarify registration fields.",
    sampleVariables: { firstName: "Aarav", guidance: "Please confirm your assigned division with the CSE department coordinator." }
  },
  {
    key: "login_verification_code",
    name: "Login Sign-In Verification",
    category: "security",
    priority: 1,
    description: "6-digit single-use challenge code sent for unrecognized devices or enforced login checks.",
    sampleVariables: { firstName: "Aarav", otp: "739104", requestedAt: "15 Dec 2026, 04:15 PM IST", deviceInfo: "Chrome 131 on Windows Desktop" }
  },
  {
    key: "new_device_login",
    name: "New Device Security Alert",
    category: "security",
    priority: 1,
    description: "Notifies user when a sign-in completes from a new browser or device.",
    sampleVariables: { firstName: "Aarav", loginDate: "15 Dec 2026", loginTime: "04:15 PM IST", browser: "Chrome Browser", deviceType: "Desktop Workstation" }
  },
  {
    key: "password_recovery_otp",
    name: "Password Recovery OTP",
    category: "recovery",
    priority: 1,
    description: "Single-use OTP code to reset password safely.",
    sampleVariables: { firstName: "Aarav", otp: "605218" }
  },
  {
    key: "password_changed",
    name: "Password Changed Confirmation",
    category: "security",
    priority: 1,
    description: "Security receipt confirming password update and session revocation.",
    sampleVariables: { firstName: "Aarav", changedAt: "15 Dec 2026, 04:20 PM IST" }
  },
  {
    key: "teacher_invited",
    name: "Faculty Secure Invitation",
    category: "approval",
    priority: 2,
    description: "Short-lived invitation link for administrator-approved faculty onboarding.",
    sampleVariables: { firstName: "Prof. Kulkarni", inviteUrl: "https://attendify-olive-eta.vercel.app/invite/teacher?token=sample" }
  },
  {
    key: "account_suspended",
    name: "Account Suspension Notice",
    category: "security",
    priority: 1,
    description: "Notifies account holder when access is restricted.",
    sampleVariables: { firstName: "Aarav", reason: "Temporary administrative hold pending enrollment audit." }
  },
  {
    key: "account_reactivated",
    name: "Account Reactivated Notice",
    category: "security",
    priority: 2,
    description: "Confirms restoration of active Attendify access.",
    sampleVariables: { firstName: "Aarav" }
  },
  {
    key: "attendance_correction_approved",
    name: "Attendance Correction Approved",
    category: "notification",
    priority: 3,
    description: "Notifies student when a correction request is approved.",
    sampleVariables: { firstName: "Aarav", subjectName: "Data Structures" }
  },
  {
    key: "attendance_correction_rejected",
    name: "Attendance Correction Rejected",
    category: "notification",
    priority: 3,
    description: "Notifies student when a correction request is declined.",
    sampleVariables: { firstName: "Aarav", subjectName: "Data Structures", guidance: "Session sheet reviewed with faculty attendance log." }
  },
  {
    key: "attendance_shortage",
    name: "Attendance Shortage Alert",
    category: "notification",
    priority: 3,
    description: "Concise shortage warning directing student to Recovery Planner.",
    sampleVariables: { firstName: "Aarav", minPercentage: "75" }
  },
  {
    key: "academic_announcement",
    name: "Institutional Academic Announcement",
    category: "notification",
    priority: 3,
    description: "Important institutional notice distributed to authorized members.",
    sampleVariables: { firstName: "Student", title: "End-Semester Attendance Review Schedule", message: "Check your subject attendance eligibility before 22 Dec 2026." }
  },
  {
    key: "email_change_verification",
    name: "Email Address Change Verification",
    category: "security",
    priority: 1,
    description: "Verifies ownership of a new institutional email address before updating account.",
    sampleVariables: { firstName: "Aarav", otp: "194820", newEmail: "aarav.new@college.edu" }
  },
  {
    key: "email_change_confirmed",
    name: "Email Address Changed Confirmation",
    category: "security",
    priority: 1,
    description: "Confirmation receipt after account email change.",
    sampleVariables: { firstName: "Aarav", changedAt: "15 Dec 2026, 04:30 PM IST" }
  },
  {
    key: "security_incident_warning",
    name: "Suspicious Activity Warning",
    category: "security",
    priority: 1,
    description: "Alerts account owner after repeated failed sign-in or OTP attempts.",
    sampleVariables: { firstName: "Aarav", detectedAt: "15 Dec 2026, 04:32 PM IST" }
  }
];
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function getThemeColors(theme) {
  switch (theme) {
    case "emerald":
      return { headerBg: "#064E3B", accent: "#059669", badgeBg: "#ECFDF5", badgeText: "#065F46" };
    case "amber":
      return { headerBg: "#111827", accent: "#D97706", badgeBg: "#FFFBEB", badgeText: "#92400E" };
    case "purple":
      return { headerBg: "#1E1B4B", accent: "#4F46E5", badgeBg: "#EEF2FF", badgeText: "#3730A3" };
    case "danger":
      return { headerBg: "#111827", accent: "#DC2626", badgeBg: "#FEF2F2", badgeText: "#991B1B" };
    case "neutral":
      return { headerBg: "#1E293B", accent: "#475569", badgeBg: "#F1F5F9", badgeText: "#334155" };
    case "indigo":
    case "navy":
    default:
      return { headerBg: "#111827", accent: "#4F46E5", badgeBg: "#EEF2FF", badgeText: "#4338CA" };
  }
}
function buildEmailShell(opts) {
  const palette = getThemeColors(opts.theme);
  const safePreheader = escapeHtml(opts.preheader);
  const safeLabel = escapeHtml(opts.label);
  const safeHeadline = escapeHtml(opts.headline);
  const safeAppUrl = escapeHtml(opts.appUrl);
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${safeHeadline}</title>
</head>
<body style="margin:0;padding:0;background-color:#EEF2F7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#EEF2F7;">${safePreheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#EEF2F7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;">
          <!-- Branded Header -->
          <tr>
            <td style="background-color:${palette.headerBg};padding:26px 32px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td style="width:36px;height:36px;border-radius:10px;background-color:#4F46E5;text-align:center;vertical-align:middle;font-size:18px;font-weight:800;color:#FFFFFF;line-height:36px;">
                          A
                        </td>
                        <td style="padding-left:12px;">
                          <div style="font-size:18px;font-weight:700;color:#FFFFFF;line-height:1.2;letter-spacing:-0.01em;">Attendify</div>
                          <div style="font-size:12px;color:#CBD5E1;margin-top:2px;">Your classroom. Connected.</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  ${opts.showShield ? `<td align="right" valign="middle">
                          <span style="display:inline-block;padding:6px 12px;border-radius:999px;background-color:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.2);color:#E2E8F0;font-size:11px;font-weight:700;letter-spacing:0.06em;">SHIELD PROTECTED</span>
                        </td>` : ""}
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:32px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:14px;">
                <tr>
                  <td style="padding:4px 10px;border-radius:999px;background-color:${palette.badgeBg};color:${palette.badgeText};font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">
                    ${safeLabel}
                  </td>
                </tr>
              </table>

              <h1 style="margin:0 0 8px 0;font-size:24px;line-height:1.25;font-weight:700;color:#0F172A;letter-spacing:-0.02em;">
                ${safeHeadline}
              </h1>
              ${opts.subheadline ? `<p style="margin:0 0 18px 0;font-size:14px;line-height:1.5;color:#64748B;">${escapeHtml(opts.subheadline)}</p>` : ""}

              <div style="font-size:15px;line-height:1.65;color:#0F172A;margin-top:16px;">
                ${opts.bodyHtml}
              </div>

              ${opts.ctaLabel && opts.ctaUrl ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;margin-bottom:8px;">
                      <tr>
                        <td align="center" style="border-radius:10px;background-color:${palette.accent};">
                          <a href="${escapeHtml(opts.ctaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 24px;font-size:14px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:10px;">
                            ${escapeHtml(opts.ctaLabel)}
                          </a>
                        </td>
                      </tr>
                    </table>` : ""}

              ${opts.securityNote ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;">
                      <tr>
                        <td style="padding:14px 16px;font-size:13px;line-height:1.55;color:#475569;">
                          <strong style="color:#0F172A;">Security Notice:</strong> ${escapeHtml(opts.securityNote)}
                        </td>
                      </tr>
                    </table>` : ""}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;background-color:#F8FAFC;border-top:1px solid #E2E8F0;font-size:12px;line-height:1.6;color:#64748B;">
              <div style="font-weight:600;color:#0F172A;">Best regards, Team Attendify</div>
              <div style="margin-top:4px;">
                Official Portal: <a href="${safeAppUrl}" style="color:#4F46E5;text-decoration:none;">${safeAppUrl}</a>
              </div>
              <div style="margin-top:6px;font-size:11px;color:#94A3B8;">
                This automated transactional message contains no tracking pixels and no passwords.
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
function renderOtpCodeBlock(otp, caption) {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;background-color:#F8FAFC;border:1px dashed #6366F1;border-radius:12px;">
    <tr>
      <td align="center" style="padding:22px 16px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#64748B;text-transform:uppercase;margin-bottom:8px;">
          ${escapeHtml(caption)}
        </div>
        <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:0.28em;color:#4F46E5;padding-left:0.28em;">
          ${escapeHtml(otp)}
        </div>
        <div style="font-size:12px;color:#64748B;margin-top:10px;">
          Valid for 5 minutes. Single use only.
        </div>
      </td>
    </tr>
  </table>`;
}
function renderAttendifyEmail(templateKey, vars, appUrl) {
  const firstName = String(vars.firstName ?? vars.full_name ?? "there").split(/\s+/)[0] || "there";
  const safeFirstName = escapeHtml(firstName);
  const def = EMAIL_TEMPLATE_CATALOG.find((t) => t.key === templateKey);
  const category = def?.category ?? "notification";
  const priority = def?.priority ?? 3;
  switch (templateKey) {
    case "verification_otp": {
      const otp = String(vars.otp ?? "");
      const subject = "Verify your Attendify account securely";
      const preheader = "Use your secure verification code to continue creating your account.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "navy",
          preheader,
          label: "SECURE ACCOUNT VERIFICATION",
          headline: "One step closer to your smarter campus.",
          showShield: true,
          appUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Thank you for choosing Attendify. To protect your account and ensure a secure registration experience, please verify your email address using the code below.</p>
            ${renderOtpCodeBlock(otp, "YOUR VERIFICATION CODE")}
            <div style="font-size:13px;font-weight:700;color:#0F172A;margin:16px 0 8px 0;">Your next steps:</div>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;color:#334155;">
              <tr><td style="padding:4px 0;">1. Verify your email address</td></tr>
              <tr><td style="padding:4px 0;">2. Create your secure password</td></tr>
              <tr><td style="padding:4px 0;">3. Receive institutional approval</td></tr>
              <tr><td style="padding:4px 0;">4. Access your personal dashboard</td></tr>
            </table>
            <p style="margin:16px 0 0 0;font-size:13px;color:#64748B;">Didn&rsquo;t request this verification? You can safely ignore this email.</p>`,
          securityNote: "Never share this verification code with anyone. Attendify will never ask you to disclose your password or verification code."
        }),
        textContent: `Hello, ${firstName},

Thank you for choosing Attendify. Verify your email address using this 6-digit code:

YOUR VERIFICATION CODE: ${otp}
Valid for 5 minutes. Single use only.

Next steps:
- Verify your email address
- Create your secure password
- Receive institutional approval
- Access your personal dashboard

Never share this verification code with anyone.
Didn't request this verification? You can safely ignore this email.

Best regards,
Team Attendify`
      };
    }
    case "registration_submitted": {
      const ref = escapeHtml(vars.applicationRef ?? vars.application_ref ?? "PENDING");
      const submittedDate = escapeHtml(vars.submittedDate ?? (/* @__PURE__ */ new Date()).toLocaleDateString("en-IN"));
      const subject = "Your Attendify application has been received";
      const preheader = "Your email is verified and your application is awaiting administrator review.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "amber",
          preheader,
          label: "APPLICATION SUBMITTED",
          headline: "You're one step away.",
          appUrl,
          ctaLabel: "Check Application Status",
          ctaUrl: `${appUrl}/account/pending`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 16px 0;">Your email has been verified successfully, and your Attendify registration has been submitted for institutional review. Your institution&rsquo;s administrator will verify your academic details before activating your account.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;margin-bottom:16px;">
              <tr>
                <td style="padding:16px;font-size:13px;line-height:1.7;color:#78350F;">
                  <div><strong>Application Reference:</strong> <span style="font-family:monospace;">${ref}</span></div>
                  <div><strong>Submission Date:</strong> ${submittedDate}</div>
                </td>
              </tr>
            </table>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;font-size:13px;">
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong style="color:#059669;">[Done]</strong> Email verification: Completed</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong style="color:#059669;">[Done]</strong> Password setup: Completed</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong style="color:#D97706;">[Review]</strong> Institutional approval: Under review</td></tr>
              <tr><td style="padding:10px 16px;"><strong style="color:#64748B;">[Pending]</strong> Account activation: Pending</td></tr>
            </table>`
        }),
        textContent: `Hello, ${firstName},

Your email has been verified successfully, and your Attendify registration (${String(vars.applicationRef ?? "")}) has been submitted for institutional review on ${String(vars.submittedDate ?? "")}.

Progress:
- Email verification: Completed
- Password setup: Completed
- Institutional approval: Under review
- Account activation: Pending

Check status: ${appUrl}/account/pending`
      };
    }
    case "account_approved": {
      const subject = "Welcome to Attendify \u2014 Your account is approved!";
      const preheader = "Your institutional enrollment is verified and your Attendify dashboard is ready.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "emerald",
          preheader,
          label: "ACCOUNT ACTIVATED",
          headline: "You're officially in!",
          subheadline: "Welcome to a smarter academic experience.",
          appUrl,
          ctaLabel: "Access Your Dashboard",
          ctaUrl: `${appUrl}/login`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 16px 0;">Great news! Your registration has been reviewed and approved by your institution&rsquo;s administrator. Your Attendify account is now active, and your academic dashboard is ready.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:12px;margin-bottom:16px;font-size:13px;color:#065F46;">
              <tr><td style="padding:10px 16px;border-bottom:1px solid #A7F3D0;"><strong>Email verification:</strong> Verified</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #A7F3D0;"><strong>Institutional approval:</strong> Approved</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #A7F3D0;"><strong>Account status:</strong> Active</td></tr>
              <tr><td style="padding:10px 16px;"><strong>Dashboard access:</strong> Enabled</td></tr>
            </table>
            <div style="font-size:13px;font-weight:700;color:#0F172A;margin-bottom:6px;">Available for you today:</div>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;color:#334155;">
              <tr><td style="padding:3px 0;">&bull; Real-time attendance tracking</td></tr>
              <tr><td style="padding:3px 0;">&bull; Subject-wise attendance analytics</td></tr>
              <tr><td style="padding:3px 0;">&bull; Personalized attendance recovery planning</td></tr>
              <tr><td style="padding:3px 0;">&bull; Digital timetables &amp; academic notifications</td></tr>
            </table>`
        }),
        textContent: `Hello, ${firstName},

Great news! Your Attendify account is approved and active.
Sign in: ${appUrl}/login`
      };
    }
    case "account_rejected": {
      const guidance = escapeHtml(
        vars.guidance ?? vars.reason ?? "Please contact your academic office to confirm your PRN, Roll Number, and semester enrollment."
      );
      const subject = "Update regarding your Attendify application";
      const preheader = "An administrator has reviewed your registration application.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "neutral",
          preheader,
          label: "APPLICATION UPDATE",
          headline: "Your application requires attention.",
          appUrl,
          ctaLabel: "Contact Your Institution",
          ctaUrl: `${appUrl}/contact`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Your recent Attendify student registration could not be confirmed against active institutional enrollment records.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #CBD5E1;border-radius:12px;">
              <tr>
                <td style="padding:14px 16px;font-size:13px;color:#334155;">
                  <strong>Guidance:</strong> ${guidance}
                </td>
              </tr>
            </table>`
        }),
        textContent: `Hello, ${firstName},

Your Attendify registration requires attention.
Guidance: ${String(vars.guidance ?? vars.reason ?? "Please contact your academic office.")}
Support: ${appUrl}/contact`
      };
    }
    case "registration_info_requested": {
      const guidance = escapeHtml(vars.guidance ?? vars.reason ?? "Please check your submitted enrollment details.");
      const subject = "Action needed on your Attendify registration";
      const preheader = "An administrator requested clarification before approving your account.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "amber",
          preheader,
          label: "CLARIFICATION REQUESTED",
          headline: "Quick update needed for your application.",
          appUrl,
          ctaLabel: "Check Application Status",
          ctaUrl: `${appUrl}/account/pending`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Your institution&rsquo;s administrator reviewed your application and noted the following question:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;">
              <tr><td style="padding:14px 16px;font-size:13px;color:#92400E;">${guidance}</td></tr>
            </table>`
        }),
        textContent: `Hello, ${firstName},

Administrator clarification request: ${String(vars.guidance ?? vars.reason ?? "")}`
      };
    }
    case "login_verification_code": {
      const otp = String(vars.otp ?? "");
      const deviceInfo = escapeHtml(vars.deviceInfo ?? "Web Browser");
      const requestedAt = escapeHtml(vars.requestedAt ?? (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
      const subject = "Verify your Attendify sign-in";
      const preheader = "Enter your 6-digit single-use sign-in verification code.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "indigo",
          preheader,
          label: "LOGIN VERIFICATION",
          headline: "Let's make sure it's you.",
          showShield: true,
          appUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Enter this single-use verification code to finish signing in to Attendify:</p>
            ${renderOtpCodeBlock(otp, "SIGN-IN VERIFICATION CODE")}
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;font-size:13px;color:#334155;">
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong>Request Time:</strong> ${requestedAt}</td></tr>
              <tr><td style="padding:10px 16px;"><strong>Device / Browser:</strong> ${deviceInfo}</td></tr>
            </table>`,
          securityNote: "If you did not attempt to sign in, do not share this code. Review your account security on the official Attendify website."
        }),
        textContent: `Hello, ${firstName},

Sign-In Verification Code: ${otp}
Valid for 5 minutes.
Time: ${String(vars.requestedAt ?? "")}
Device: ${String(vars.deviceInfo ?? "")}`
      };
    }
    case "new_device_login": {
      const loginDate = escapeHtml(vars.loginDate ?? "");
      const loginTime = escapeHtml(vars.loginTime ?? "");
      const browser = escapeHtml(vars.browser ?? "Web Browser");
      const deviceType = escapeHtml(vars.deviceType ?? "Device");
      const subject = "New sign-in to your Attendify account";
      const preheader = "A new browser or device signed in to your Attendify account.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "navy",
          preheader,
          label: "NEW DEVICE ALERT",
          headline: "A new device accessed your account.",
          showShield: true,
          appUrl,
          ctaLabel: "Review Account Security",
          ctaUrl: `${appUrl}/login`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 16px 0;">Your Attendify account was signed in from a newly recognized browser or device:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;font-size:13px;color:#334155;">
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong>Date:</strong> ${loginDate}</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong>Time:</strong> ${loginTime}</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong>Browser:</strong> ${browser}</td></tr>
              <tr><td style="padding:10px 16px;"><strong>Device Type:</strong> ${deviceType}</td></tr>
            </table>`,
          securityNote: "If this was not you, sign in immediately, change your password, and use Log Out All Other Devices in Account Settings."
        }),
        textContent: `Hello, ${firstName},

A new device signed in to Attendify on ${String(vars.loginDate ?? "")} at ${String(vars.loginTime ?? "")} (${String(vars.browser ?? "")} / ${String(vars.deviceType ?? "")}). Review Account Security if this wasn't you.`
      };
    }
    case "password_recovery_otp": {
      const otp = String(vars.otp ?? "");
      const subject = "Reset your Attendify password securely";
      const preheader = "Use this single-use recovery code to set a new Attendify password.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "purple",
          preheader,
          label: "PASSWORD RECOVERY",
          headline: "Recover access to your account.",
          showShield: true,
          appUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">We received a password reset request for your Attendify account. Enter the recovery verification code below to choose a new password:</p>
            ${renderOtpCodeBlock(otp, "PASSWORD RECOVERY CODE")}`,
          securityNote: "Never share this recovery code. Resetting your password will revoke all other active sessions and will not bypass administrator approval or MFA."
        }),
        textContent: `Hello, ${firstName},

Password recovery code: ${otp}
Valid for 5 minutes. Single use only.`
      };
    }
    case "password_changed": {
      const changedAt = escapeHtml(vars.changedAt ?? (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
      const subject = "Your Attendify password has been updated";
      const preheader = "Security confirmation: your password was changed and other devices were signed out.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "navy",
          preheader,
          label: "SECURITY RECEIPT",
          headline: "Password updated successfully.",
          showShield: true,
          appUrl,
          ctaLabel: "Recover Account Access",
          ctaUrl: `${appUrl}/forgot-password`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Your Attendify password was updated on <strong>${changedAt}</strong>, and all other active sessions have been revoked automatically.</p>`,
          securityNote: "If you did not authorize this change, reset your password immediately and alert your institution administrator."
        }),
        textContent: `Hello, ${firstName},

Your Attendify password was updated on ${String(vars.changedAt ?? "")} and other sessions were signed out.`
      };
    }
    case "teacher_invited": {
      const inviteUrl = String(vars.inviteUrl ?? vars.invite_url ?? `${appUrl}/invite/teacher`);
      const subject = "You're invited to join Attendify";
      const preheader = "An administrator invited you to activate your Attendify faculty workspace.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "indigo",
          preheader,
          label: "FACULTY INVITATION",
          headline: "Welcome to a smarter classroom.",
          appUrl,
          ctaLabel: "Accept Secure Invitation",
          ctaUrl: inviteUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 16px 0;">An authorized administrator has invited you to join your institution on Attendify:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;color:#334155;">
              <tr><td style="padding:3px 0;">&bull; Digital attendance recording in one tap</td></tr>
              <tr><td style="padding:3px 0;">&bull; Assigned subject &amp; division management</td></tr>
              <tr><td style="padding:3px 0;">&bull; Instant classroom defaulter &amp; compliance reports</td></tr>
              <tr><td style="padding:3px 0;">&bull; Mobile-first classroom experience</td></tr>
            </table>`,
          securityNote: "This secure single-use invitation is bound strictly to your institutional email address."
        }),
        textContent: `Hello, ${firstName},

Accept your Attendify faculty invitation: ${inviteUrl}`
      };
    }
    case "account_suspended": {
      const reason = escapeHtml(vars.reason ?? "Administrative suspension.");
      const subject = "Important notice: Your Attendify account is suspended";
      const preheader = "Your Attendify access has been suspended by an administrator.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "danger",
          preheader,
          label: "ACCESS RESTRICTED",
          headline: "Your account has been suspended.",
          appUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Access to your Attendify account has been suspended and active sessions have been signed out.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FEF2F2;border:1px solid #FECACA;border-radius:12px;">
              <tr><td style="padding:14px 16px;font-size:13px;color:#991B1B;"><strong>Documented reason:</strong> ${reason}</td></tr>
            </table>`
        }),
        textContent: `Hello, ${firstName},

Your Attendify account was suspended. Reason: ${String(vars.reason ?? "")}`
      };
    }
    case "account_reactivated": {
      const subject = "Your Attendify account is active again";
      const preheader = "Your institutional Attendify access has been restored.";
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "emerald",
          preheader,
          label: "ACCESS RESTORED",
          headline: "Your account has been reactivated.",
          appUrl,
          ctaLabel: "Sign In to Attendify",
          ctaUrl: `${appUrl}/login`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">An institution administrator has reactivated your Attendify account. You can sign in normally.</p>`
        }),
        textContent: `Hello, ${firstName},

Your Attendify account has been reactivated. Sign in at ${appUrl}/login`
      };
    }
    case "attendance_correction_approved": {
      const subName = escapeHtml(vars.subjectName ?? "your subject");
      return {
        subject: `Attendify \u2014 Attendance correction approved for ${String(vars.subjectName ?? "subject")}`,
        preheader: "Your attendance correction request has been approved.",
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "emerald",
          preheader: "Correction approved.",
          label: "ATTENDANCE CORRECTION",
          headline: "Attendance correction approved.",
          appUrl,
          ctaLabel: "View Attendance History",
          ctaUrl: `${appUrl}/student/corrections`,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Your attendance correction request for <strong>${subName}</strong> has been approved and updated in official records.</p>`
        }),
        textContent: `Hello, ${firstName},

Your attendance correction request for ${String(vars.subjectName ?? "")} was approved.`
      };
    }
    case "attendance_correction_rejected": {
      const subName = escapeHtml(vars.subjectName ?? "your subject");
      const guidance = escapeHtml(vars.guidance ?? "Reviewed against faculty lecture log.");
      return {
        subject: `Attendify \u2014 Attendance correction update for ${String(vars.subjectName ?? "subject")}`,
        preheader: "An update is available for your attendance correction request.",
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "neutral",
          preheader: "Correction update.",
          label: "ATTENDANCE CORRECTION",
          headline: "Correction request not approved.",
          appUrl,
          ctaLabel: "Review Corrections",
          ctaUrl: `${appUrl}/student/corrections`,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Your correction request for <strong>${subName}</strong> could not be approved (${guidance}).</p>`
        }),
        textContent: `Hello, ${firstName},

Your correction request for ${String(vars.subjectName ?? "")} was not approved (${String(vars.guidance ?? "")}).`
      };
    }
    case "attendance_shortage": {
      const minPct = escapeHtml(vars.minPercentage ?? "75");
      return {
        subject: "Attendify \u2014 Attendance threshold notice",
        preheader: "One or more subjects are below the minimum attendance threshold.",
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "amber",
          preheader: "Attendance threshold reminder.",
          label: "ATTENDANCE ALERT",
          headline: "Attendance recovery attention recommended.",
          appUrl,
          ctaLabel: "Open Recovery Planner",
          ctaUrl: `${appUrl}/student/recovery`,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>At least one subject is currently below the required <strong>${minPct}%</strong> institutional threshold. Open your private Attendance Recovery Planner on Attendify to review recommended lectures.</p>`
        }),
        textContent: `Hello, ${firstName},

One or more subjects are below ${String(vars.minPercentage ?? "75")}%. Open ${appUrl}/student/recovery to review details.`
      };
    }
    case "academic_announcement": {
      const title = escapeHtml(vars.title ?? "Institutional Announcement");
      const message = escapeHtml(vars.message ?? "");
      return {
        subject: `Attendify Notice: ${String(vars.title ?? "Institutional Update")}`,
        preheader: String(vars.message ?? "").slice(0, 120),
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "indigo",
          preheader: title,
          label: "ACADEMIC ANNOUNCEMENT",
          headline: String(vars.title ?? "Institutional Announcement"),
          appUrl,
          ctaLabel: "Open Attendify Portal",
          ctaUrl: appUrl,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>${message}</p>`
        }),
        textContent: `Hello, ${firstName},

${String(vars.title ?? "")}
${String(vars.message ?? "")}`
      };
    }
    case "email_change_verification": {
      const otp = String(vars.otp ?? "");
      return {
        subject: "Verify your new Attendify email address",
        preheader: "Use this 6-digit code to confirm your email change request.",
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "indigo",
          preheader: "Email change verification.",
          label: "EMAIL CHANGE",
          headline: "Confirm your new email address.",
          showShield: true,
          appUrl,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Enter this code to confirm updating your Attendify email address:</p>${renderOtpCodeBlock(otp, "EMAIL CHANGE CODE")}`,
          securityNote: "If you did not request an email change, sign in and update your password immediately."
        }),
        textContent: `Hello, ${firstName},

Your email change verification code is: ${otp}`
      };
    }
    case "email_change_confirmed": {
      const changedAt = escapeHtml(vars.changedAt ?? (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
      return {
        subject: "Your Attendify email address has been changed",
        preheader: "Your account email update completed.",
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "navy",
          preheader: "Email updated.",
          label: "ACCOUNT SECURITY",
          headline: "Account email updated.",
          showShield: true,
          appUrl,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Your institutional Attendify email was updated on <strong>${changedAt}</strong>.</p>`,
          securityNote: "Contact your institution administrator immediately if you did not authorize this update."
        }),
        textContent: `Hello, ${firstName},

Your Attendify email address was updated on ${String(vars.changedAt ?? "")}.`
      };
    }
    case "security_incident_warning": {
      const detectedAt = escapeHtml(vars.detectedAt ?? (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
      return {
        subject: "Attendify Security Warning \u2014 Unusual Authentication Activity",
        preheader: "Multiple failed authentication attempts were blocked.",
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: "danger",
          preheader: "Security alert.",
          label: "SECURITY ALERT",
          headline: "Unusual authentication activity blocked.",
          showShield: true,
          appUrl,
          ctaLabel: "Review Account Security",
          ctaUrl: `${appUrl}/login`,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Multiple failed sign-in or verification attempts were detected around <strong>${detectedAt}</strong> and automatically throttled by Attendify security controls.</p>`,
          securityNote: "Enable authenticator-app Multi-Factor Authentication (TOTP) under Account Settings for maximum protection."
        }),
        textContent: `Hello, ${firstName},

Multiple failed authentication attempts were detected around ${String(vars.detectedAt ?? "")} and throttled automatically.`
      };
    }
  }
}

// server/services/brevo.ts
async function getBrevoQuotaStats() {
  const db = getServerDb();
  const startOfDay = /* @__PURE__ */ new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const [{ data: settings }, { data: rows }] = await Promise.all([
    db.from("institution_settings").select("daily_email_budget").limit(1).maybeSingle(),
    db.from("email_delivery_logs").select("status, template_category").gte("created_at", startOfDay.toISOString())
  ]);
  const budget = Number(settings?.daily_email_budget ?? 300);
  const allRows = rows ?? [];
  const acceptedToday = allRows.filter((r) => r.status === "accepted" || r.status === "sent" || r.status === "delivered").length;
  const failedToday = allRows.filter((r) => r.status === "failed" || r.status === "bounced").length;
  const attemptedToday = allRows.filter((r) => !String(r.status).startsWith("suppressed")).length;
  const byCategory = {
    security: 0,
    registration: 0,
    recovery: 0,
    approval: 0,
    notification: 0
  };
  for (const r of allRows) {
    const cat = r.template_category;
    if (cat in byCategory) {
      byCategory[cat] += 1;
    }
  }
  return {
    budget,
    attemptedToday,
    acceptedToday,
    failedToday,
    remainingEstimated: Math.max(0, budget - acceptedToday),
    byCategory
  };
}
async function sendTransactionalEmail(params) {
  const cfg = getServerConfig();
  const db = getServerDb();
  const email = params.recipientEmail.trim().toLowerCase();
  const rendered = renderAttendifyEmail(params.templateKey, params.variables, cfg.appUrl);
  const startOfDay = /* @__PURE__ */ new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const dayAgo = new Date(Date.now() - 864e5).toISOString();
  const [dupRes, quotaCountRes, userTodayRes, budgetSettingRes] = await Promise.all([
    params.idempotencyKey ? db.from("email_delivery_logs").select("id").eq("idempotency_key", params.idempotencyKey).maybeSingle() : Promise.resolve({ data: null }),
    db.from("email_delivery_logs").select("id", { count: "exact", head: true }).in("status", ["accepted", "sent", "delivered"]).gte("created_at", startOfDay.toISOString()),
    db.from("email_delivery_logs").select("id", { count: "exact", head: true }).eq("recipient_email", email).in("status", ["accepted", "sent", "delivered"]).gte("created_at", dayAgo),
    db.from("institution_settings").select("daily_email_budget").limit(1).maybeSingle()
  ]);
  if (dupRes.data) {
    return { status: "suppressed_dedup" };
  }
  const budget = Number(budgetSettingRes.data?.daily_email_budget ?? 300);
  const remainingEstimated = Math.max(0, budget - Number(quotaCountRes.count ?? 0));
  if (remainingEstimated <= 0 || remainingEstimated <= 25 && rendered.priority >= 3) {
    await db.from("email_delivery_logs").insert({
      recipient_email: email,
      template_key: params.templateKey,
      template_category: rendered.category,
      subject: rendered.subject,
      preheader: rendered.preheader,
      status: "suppressed_rate_limit",
      idempotency_key: params.idempotencyKey ?? null,
      error_message: "Daily institutional Brevo budget threshold reached; reserved for critical security messages."
    });
    return { status: "suppressed_rate_limit", error: "Daily email quota budget reached." };
  }
  if (Number(userTodayRes.count ?? 0) >= 20) {
    await db.from("email_delivery_logs").insert({
      recipient_email: email,
      template_key: params.templateKey,
      template_category: rendered.category,
      subject: rendered.subject,
      preheader: rendered.preheader,
      status: "suppressed_rate_limit",
      idempotency_key: params.idempotencyKey ?? null,
      error_message: "Per-recipient daily transactional limit reached."
    });
    return { status: "suppressed_rate_limit", error: "Daily recipient email limit reached." };
  }
  if (!cfg.brevoApiKey || !cfg.brevoSenderEmail) {
    await db.from("email_delivery_logs").insert({
      recipient_email: email,
      template_key: params.templateKey,
      template_category: rendered.category,
      subject: rendered.subject,
      preheader: rendered.preheader,
      status: "unconfigured",
      idempotency_key: params.idempotencyKey ?? null,
      error_message: "Missing server BREVO_API_KEY or BREVO_SENDER_EMAIL."
    });
    return { status: "unconfigured", error: "Brevo server email service is not configured." };
  }
  let lastError = "Email delivery failed";
  let lastHttp = 0;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6500);
      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "accept": "application/json",
          "content-type": "application/json",
          "api-key": cfg.brevoApiKey
        },
        body: JSON.stringify({
          sender: { name: cfg.brevoSenderName || "Attendify", email: cfg.brevoSenderEmail },
          to: [{ email, name: params.recipientName || String(params.variables.firstName ?? email) }],
          subject: rendered.subject,
          htmlContent: rendered.htmlContent,
          textContent: rendered.textContent,
          headers: {
            "X-Attendify-Category": rendered.category
          }
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      lastHttp = response.status;
      if (response.ok) {
        const resBody = await response.json();
        await db.from("email_delivery_logs").insert({
          recipient_email: email,
          template_key: params.templateKey,
          template_category: rendered.category,
          subject: rendered.subject,
          preheader: rendered.preheader,
          status: "accepted",
          provider: "brevo",
          provider_message_id: resBody.messageId ?? null,
          brevo_http_status: response.status,
          attempts: attempt,
          idempotency_key: params.idempotencyKey ?? null
        });
        return { status: "accepted", messageId: resBody.messageId, httpStatus: response.status };
      }
      let providerErr = `Brevo HTTP ${response.status}`;
      try {
        const errJson = await response.json();
        if (errJson?.message) providerErr = `${response.status}: ${errJson.message.slice(0, 140)}`;
      } catch {
      }
      lastError = providerErr;
      if (response.status < 500 && response.status !== 429) break;
    } catch (err) {
      lastError = err instanceof Error ? err.message.slice(0, 140) : "Network timeout contacting Brevo";
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 250));
  }
  await db.from("email_delivery_logs").insert({
    recipient_email: email,
    template_key: params.templateKey,
    template_category: rendered.category,
    subject: rendered.subject,
    preheader: rendered.preheader,
    status: "failed",
    provider: "brevo",
    brevo_http_status: lastHttp || null,
    attempts: 2,
    idempotency_key: params.idempotencyKey ?? null,
    error_message: lastError
  });
  return { status: "failed", httpStatus: lastHttp, error: lastError };
}

// server/services/sessions.ts
var SESSION_CACHE_TTL_SEC = 60;
var inflightSessionLookups = /* @__PURE__ */ new Map();
function sessionCacheKey(tokenHash) {
  return `attendify:v1:sess:${tokenHash}`;
}
async function createServerSession(params) {
  const db = getServerDb();
  let idleMinutes = params.idleMinutes;
  let maxHours = params.maxHours;
  if (idleMinutes === void 0 || params.rememberMe !== false && maxHours === void 0) {
    const settings = await getCachedInstitutionSettings();
    idleMinutes = idleMinutes ?? Number(settings?.auth_session_idle_minutes ?? 120);
    maxHours = params.rememberMe === false ? 8 : maxHours ?? Number(settings?.auth_session_max_hours ?? 24);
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
  const idleExpiresAt = new Date(now + effectiveIdle * 6e4).toISOString();
  const absoluteExpiresAt = new Date(now + effectiveMax * 36e5).toISOString();
  const { data, error } = await db.from("auth_sessions").insert({
    user_id: params.userId,
    token_hash: tokenHash,
    csrf_token: csrfToken,
    device_hash: deviceHash,
    device_label: ua,
    ip_hash: ipHash,
    aal_level: params.aalLevel ?? "aal1",
    is_restricted: Boolean(params.isRestricted),
    pending_challenge_id: params.pendingChallengeId ?? null,
    idle_expires_at: idleExpiresAt,
    absolute_expires_at: absoluteExpiresAt
  }).select("id").single();
  if (error || !data) {
    throw new Error("Failed to persist session");
  }
  const maxAgeSeconds = params.isRestricted ? 600 : params.rememberMe === true ? effectiveMax * 3600 : null;
  params.res.setHeader("Set-Cookie", buildSessionCookie(rawToken, maxAgeSeconds, params.req));
  return { sessionId: data.id, csrfToken };
}
async function getSessionFromRequest(req, options) {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const cacheKey = sessionCacheKey(tokenHash);
  if (!options?.allowRestricted) {
    const cached = await redisGetJson(cacheKey);
    const nowMs = Date.now();
    if (cached?.context && !cached.context.isRestricted && cached.idleExpiresAtMs > nowMs && cached.absoluteExpiresAtMs > nowMs && !["suspended", "inactive", "disabled"].includes(cached.context.profileStatus)) {
      return cached.context;
    }
    const existing = inflightSessionLookups.get(tokenHash);
    if (existing) {
      return existing;
    }
  }
  const resolveFromDb = async () => {
    const db = getServerDb();
    const { data: sessionRow } = await db.from("auth_sessions").select("*, profile:profiles(id, email, role, status, mfa_totp_factors(verified_at))").eq("token_hash", tokenHash).maybeSingle();
    if (!sessionRow) return null;
    if (sessionRow.revoked_at) return null;
    const now = /* @__PURE__ */ new Date();
    if (new Date(sessionRow.idle_expires_at) <= now || new Date(sessionRow.absolute_expires_at) <= now) {
      await db.from("auth_sessions").update({ revoked_at: now.toISOString(), revoked_reason: "Expired" }).eq("id", sessionRow.id);
      return null;
    }
    if (sessionRow.is_restricted && !options?.allowRestricted) {
      return null;
    }
    const embedded = sessionRow.profile;
    const profile = Array.isArray(embedded) ? embedded[0] : embedded;
    if (!profile) return null;
    if (["suspended", "inactive", "disabled"].includes(profile.status)) {
      await db.from("auth_sessions").update({ revoked_at: now.toISOString(), revoked_reason: "Account suspended/disabled" }).eq("id", sessionRow.id);
      return null;
    }
    const [roleEntityRes] = await Promise.all([
      profile.role === "teacher" ? db.from("teachers").select("id").eq("profile_id", profile.id).eq("approval_status", "approved").eq("is_active", true).maybeSingle() : profile.role === "student" ? db.from("students").select("id, division_id, academic_year_id, semester_id, course_id").eq("profile_id", profile.id).eq("verification_status", "verified").eq("is_active", true).maybeSingle() : Promise.resolve({ data: null }),
      options?.touchActivity !== false && now.getTime() - new Date(sessionRow.last_activity_at).getTime() > 5 * 6e4 ? (async () => {
        const settings = await getCachedInstitutionSettings();
        const idleMinutes = Number(settings?.auth_session_idle_minutes ?? 120);
        await db.from("auth_sessions").update({
          last_activity_at: now.toISOString(),
          idle_expires_at: new Date(now.getTime() + idleMinutes * 6e4).toISOString()
        }).eq("id", sessionRow.id);
      })() : Promise.resolve()
    ]);
    const mfaNode = profile.mfa_totp_factors;
    const hasVerifiedMfa = Array.isArray(mfaNode) ? Boolean(mfaNode[0]?.verified_at) : Boolean(mfaNode?.verified_at);
    const roleData = roleEntityRes?.data;
    const context = {
      sessionId: sessionRow.id,
      userId: profile.id,
      email: profile.email,
      role: profile.role,
      profileStatus: profile.status,
      aalLevel: sessionRow.aal_level === "aal2" ? "aal2" : "aal1",
      hasVerifiedMfa,
      isRestricted: Boolean(sessionRow.is_restricted),
      pendingChallengeId: sessionRow.pending_challenge_id ?? null,
      csrfToken: sessionRow.csrf_token,
      deviceHash: sessionRow.device_hash,
      createdAt: sessionRow.created_at,
      teacherId: profile.role === "teacher" ? roleData?.id ?? null : null,
      studentId: profile.role === "student" ? roleData?.id ?? null : null,
      studentDivisionId: profile.role === "student" ? roleData?.division_id ?? null : null,
      studentAcademicYearId: profile.role === "student" ? roleData?.academic_year_id ?? null : null,
      studentSemesterId: profile.role === "student" ? roleData?.semester_id ?? null : null,
      studentCourseId: profile.role === "student" ? roleData?.course_id ?? null : null
    };
    if (!context.isRestricted) {
      await redisSetJson(
        cacheKey,
        {
          context,
          idleExpiresAtMs: new Date(sessionRow.idle_expires_at).getTime(),
          absoluteExpiresAtMs: new Date(sessionRow.absolute_expires_at).getTime()
        },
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
function verifyCsrfHeader(req, session) {
  const headerVal = req.headers["x-attendify-csrf"];
  const provided = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (!provided) return false;
  return constantTimeEqualHex(provided, session.csrfToken);
}
async function promoteRestrictedSession(params) {
  const db = getServerDb();
  await db.from("auth_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString(), revoked_reason: "Rotated after challenge completion" }).eq("id", params.sessionId);
  const created = await createServerSession({
    req: params.req,
    res: params.res,
    userId: params.userId,
    aalLevel: params.aalLevel,
    isRestricted: false,
    pendingChallengeId: null,
    rememberMe: params.rememberMe
  });
  return { newSessionId: created.sessionId, csrfToken: created.csrfToken };
}
async function revokeCurrentSession(req, res) {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    const db = getServerDb();
    await Promise.all([
      db.from("auth_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString(), revoked_reason: "User sign-out" }).eq("token_hash", tokenHash),
      redisDeleteKeys([sessionCacheKey(tokenHash)])
    ]);
  }
  res.setHeader("Set-Cookie", clearSessionCookie(req));
}
async function revokeUserSessions(userId, exceptSessionId, reason) {
  const db = getServerDb();
  let hashQuery = db.from("auth_sessions").select("id, token_hash").eq("user_id", userId).is("revoked_at", null);
  if (exceptSessionId) {
    hashQuery = hashQuery.neq("id", exceptSessionId);
  }
  const { data: activeRows } = await hashQuery;
  const cacheKeys = (activeRows ?? []).map(
    (row) => sessionCacheKey(row.token_hash)
  );
  const [{ data }] = await Promise.all([
    db.rpc("revoke_user_auth_sessions", {
      p_user_id: userId,
      p_except_session_id: exceptSessionId,
      p_reason: reason
    }),
    cacheKeys.length > 0 ? redisDeleteKeys(cacheKeys) : Promise.resolve(0)
  ]);
  return Number(data ?? 0);
}

// server/routes/authRoutes.ts
var COMMON_PASSWORDS = /* @__PURE__ */ new Set([
  "123456789012",
  "password1234",
  "password12345",
  "attendify123",
  "attendify1234",
  "qwertyuiop12",
  "admin1234567",
  "student12345",
  "teacher12345"
]);
function isStrongServerPassword(password) {
  if (password.length < 12 || password.length > 128) {
    return { ok: false, error: "Password must be between 12 and 128 characters." };
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase()) || /^(\w)\1{7,}$/.test(password.toLowerCase())) {
    return { ok: false, error: "Choose a less predictable password or longer passphrase." };
  }
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 3 && password.length < 16) {
    return {
      ok: false,
      error: "Include at least 3 character types (uppercase, lowercase, digit, symbol) or a 16+ character passphrase."
    };
  }
  return { ok: true };
}
var StartRegistrationSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  rollNumber: z.string().trim().min(1).max(40),
  prnNumber: z.string().trim().min(2).max(40),
  courseId: z.string().uuid(),
  academicYearId: z.string().uuid(),
  semesterId: z.string().uuid(),
  divisionId: z.string().uuid(),
  turnstileToken: z.string().optional()
});
var VerifyOtpSchema = z.object({
  challengeId: z.string().uuid(),
  email: z.string().trim().email(),
  otp: z.string().trim()
});
var CompleteRegistrationSchema = z.object({
  registrationToken: z.string().min(16),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  rollNumber: z.string().trim().min(1).max(40),
  prnNumber: z.string().trim().min(2).max(40),
  courseId: z.string().uuid(),
  academicYearId: z.string().uuid(),
  semesterId: z.string().uuid(),
  divisionId: z.string().uuid(),
  password: z.string().min(12).max(128)
});
var LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
  rememberMe: z.boolean().optional().default(true),
  turnstileToken: z.string().optional(),
  deviceFingerprint: z.string().max(240).optional()
});
async function handleAuthRoute(subPath, req, res) {
  const cfg = getServerConfig();
  const ipHash = getIpHash(req);
  const ua = getUserAgentLabel(req);
  if (subPath === "/session" && req.method === "GET") {
    if (!cfg.statusReport.supabaseConfigured) {
      return sendJson(res, 200, { authenticated: false, restricted: false, serverDbMissing: true }), true;
    }
    const db2 = getServerDb();
    const [session, settings] = await Promise.all([
      getSessionFromRequest(req, { allowRestricted: true }),
      getInstitutionSettingsWithRedis()
    ]);
    if (!session) {
      return sendJson(res, 200, { authenticated: false, restricted: false, settings }), true;
    }
    const { data: profile } = await db2.from("profiles").select("*").eq("id", session.userId).maybeSingle();
    if (!profile) {
      return sendJson(res, 200, { authenticated: false }), true;
    }
    let teacher = null;
    let student = null;
    let hodDepartments = [];
    let parentLinks = [];
    let application = null;
    if (profile.status === "active" && !session.isRestricted) {
      if (profile.role === "teacher") {
        const { data } = await db2.from("teachers").select("*, department:departments(*)").eq("profile_id", profile.id).maybeSingle();
        teacher = data;
      } else if (profile.role === "student") {
        const { data } = await db2.from("students").select("*, course:courses(*), academic_year:academic_years(*), semester:semesters(*), division:divisions(*), batch:batches(*)").eq("profile_id", profile.id).maybeSingle();
        student = data;
      } else if (profile.role === "hod") {
        const { data } = await db2.from("hod_departments").select("*, department:departments(*)").eq("profile_id", profile.id);
        hodDepartments = data ?? [];
      } else if (profile.role === "parent") {
        const { data } = await db2.from("parent_student_links").select("*, student:students(*, course:courses(*), semester:semesters(*), division:divisions(*))").eq("parent_profile_id", profile.id).eq("verification_status", "verified");
        parentLinks = data ?? [];
      }
    } else if (profile.role === "student") {
      const { data } = await db2.from("student_registration_applications").select("id, application_ref, status, created_at, submitted_at, reviewed_at, rejection_reason, info_request_note, email_verified_at, password_set_at").eq("user_id", profile.id).maybeSingle();
      application = data;
    }
    sendJson(res, 200, {
      authenticated: !session.isRestricted,
      restricted: session.isRestricted,
      pendingChallengeId: session.pendingChallengeId,
      csrfToken: session.csrfToken,
      aalLevel: session.aalLevel,
      hasVerifiedMfa: session.hasVerifiedMfa,
      profile,
      teacher,
      student,
      hodDepartments,
      parentLinks,
      settings,
      application
    });
    return true;
  }
  const db = getServerDb();
  if (subPath === "/register/start" && req.method === "POST") {
    const body = await readJsonBody(req);
    const parsed = StartRegistrationSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: "Please complete all required student and academic details accurately." }), true;
    }
    const email = parsed.data.email.toLowerCase();
    const prn = parsed.data.prnNumber.trim();
    const [turnstile, existingProfileRes, existingPrnRes] = await Promise.all([
      verifyTurnstileServer(parsed.data.turnstileToken, req),
      db.from("profiles").select("id, status").eq("email", email).maybeSingle(),
      db.from("students").select("id, profile_id").ilike("prn_number", prn).not("profile_id", "is", null).maybeSingle()
    ]);
    if (!turnstile.verified) {
      return sendJson(res, 400, { error: turnstile.error }), true;
    }
    if (existingProfileRes.data) {
      return sendJson(res, 409, {
        error: "An account with this institutional email already exists. Please sign in or recover your password."
      }), true;
    }
    if (existingPrnRes.data?.profile_id) {
      return sendJson(res, 409, {
        error: "An account is already linked to this PRN number. Contact your administrator if needed."
      }), true;
    }
    const challenge = await createOtpChallenge({
      purpose: "registration",
      email,
      metadata: {
        fullName: parsed.data.fullName,
        rollNumber: parsed.data.rollNumber,
        prnNumber: prn,
        courseId: parsed.data.courseId,
        academicYearId: parsed.data.academicYearId,
        semesterId: parsed.data.semesterId,
        divisionId: parsed.data.divisionId
      },
      req
    });
    if (!challenge.ok || !challenge.challengeId || !challenge.otp) {
      return sendJson(res, 429, {
        error: challenge.error ?? "Unable to generate verification code.",
        retryAfterSeconds: challenge.retryAfterSeconds ?? 60
      }), true;
    }
    const mailRes = await sendTransactionalEmail({
      recipientEmail: email,
      recipientName: parsed.data.fullName,
      templateKey: "verification_otp",
      variables: {
        firstName: parsed.data.fullName.split(/\s+/)[0] || "Student",
        otp: challenge.otp
      },
      idempotencyKey: `reg_otp:${challenge.challengeId}`
    });
    if (mailRes.status !== "accepted") {
      return sendJson(res, 502, {
        error: mailRes.error || "Email delivery failed via Brevo. Verify Brevo sender & API settings.",
        deliveryStatus: mailRes.status
      }), true;
    }
    await logSecurityEvent({
      actorEmail: email,
      actorRole: "student",
      eventType: "REGISTRATION_OTP_SENT",
      severity: "info",
      ipHash,
      userAgent: ua,
      metadata: { challengeId: challenge.challengeId }
    });
    sendJson(res, 200, {
      ok: true,
      challengeId: challenge.challengeId,
      maskedEmail: maskEmail(email),
      expiresInSeconds: 300,
      resendCooldownSeconds: 60
    });
    return true;
  }
  if (subPath === "/register/resend" && req.method === "POST") {
    const body = await readJsonBody(req);
    const email = String(body.email ?? "").trim().toLowerCase();
    const firstName = String(body.firstName ?? "Student").trim() || "Student";
    const turnstile = await verifyTurnstileServer(body.turnstileToken, req);
    if (!turnstile.verified) {
      return sendJson(res, 400, { error: turnstile.error }), true;
    }
    if (!email.includes("@")) {
      return sendJson(res, 400, { error: "Valid email address is required." }), true;
    }
    const challenge = await createOtpChallenge({ purpose: "registration", email, req });
    if (!challenge.ok || !challenge.challengeId || !challenge.otp) {
      return sendJson(res, 429, {
        error: challenge.error ?? "Please wait before requesting another code.",
        retryAfterSeconds: challenge.retryAfterSeconds ?? 60
      }), true;
    }
    const mailRes = await sendTransactionalEmail({
      recipientEmail: email,
      recipientName: firstName,
      templateKey: "verification_otp",
      variables: { firstName, otp: challenge.otp },
      idempotencyKey: `reg_otp:${challenge.challengeId}`
    });
    if (mailRes.status !== "accepted") {
      return sendJson(res, 502, { error: mailRes.error || "Failed to resend verification email." }), true;
    }
    sendJson(res, 200, {
      ok: true,
      challengeId: challenge.challengeId,
      maskedEmail: maskEmail(email),
      expiresInSeconds: 300,
      resendCooldownSeconds: 60
    });
    return true;
  }
  if (subPath === "/register/verify-otp" && req.method === "POST") {
    const body = await readJsonBody(req);
    const parsed = VerifyOtpSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: "Provide a valid 6-digit verification code." }), true;
    }
    const result = await verifyOtpChallenge({
      challengeId: parsed.data.challengeId,
      purpose: "registration",
      email: parsed.data.email,
      otp: parsed.data.otp,
      issueAuthorization: true
    });
    if (!result.ok || !result.authorizationToken) {
      await logSecurityEvent({
        actorEmail: parsed.data.email,
        eventType: "REGISTRATION_OTP_FAILED",
        severity: result.code === "MAX_ATTEMPTS" ? "high" : "warning",
        ipHash,
        userAgent: ua,
        metadata: { code: result.code }
      });
      return sendJson(res, result.code === "MAX_ATTEMPTS" ? 429 : 400, {
        error: result.error,
        code: result.code,
        attemptsRemaining: result.attemptsRemaining
      }), true;
    }
    await logSecurityEvent({
      actorEmail: parsed.data.email,
      actorRole: "student",
      eventType: "REGISTRATION_EMAIL_VERIFIED",
      severity: "info",
      ipHash,
      userAgent: ua
    });
    sendJson(res, 200, {
      ok: true,
      registrationToken: result.authorizationToken
    });
    return true;
  }
  if (subPath === "/register/complete" && req.method === "POST") {
    const body = await readJsonBody(req);
    const parsed = CompleteRegistrationSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: "Invalid registration details or password format." }), true;
    }
    const pwdEval = isStrongServerPassword(parsed.data.password);
    if (!pwdEval.ok) {
      return sendJson(res, 400, { error: pwdEval.error }), true;
    }
    const email = parsed.data.email.toLowerCase();
    const authRes = await consumeChallengeAuthorizationToken({
      authorizationToken: parsed.data.registrationToken,
      purpose: "registration",
      email
    });
    if (!authRes.ok) {
      return sendJson(res, 403, { error: authRes.error }), true;
    }
    const { data: dupEmail } = await db.from("profiles").select("id").eq("email", email).maybeSingle();
    if (dupEmail) {
      return sendJson(res, 409, { error: "An account already exists for this email address." }), true;
    }
    const userId = crypto4.randomUUID();
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const applicationRef = `APP-${crypto4.randomBytes(4).toString("hex").toUpperCase()}`;
    const argonHash = await hashPasswordArgon2id(parsed.data.password);
    let matchStatus = "new_record";
    let matchedStudentId = null;
    const { data: unclaimed } = await db.from("students").select("id").ilike("prn_number", parsed.data.prnNumber).ilike("roll_number", parsed.data.rollNumber).is("profile_id", null).limit(1).maybeSingle();
    if (unclaimed?.id) {
      matchStatus = "matched";
      matchedStudentId = unclaimed.id;
    } else {
      const { data: dupPrn } = await db.from("students").select("id").ilike("prn_number", parsed.data.prnNumber).not("profile_id", "is", null).limit(1).maybeSingle();
      if (dupPrn) matchStatus = "duplicate_prn";
    }
    const { error: profErr } = await db.from("profiles").insert({
      id: userId,
      email,
      full_name: parsed.data.fullName,
      role: "student",
      status: "pending_admin_approval",
      email_verified_at: nowIso,
      password_set_at: nowIso
    });
    if (profErr) {
      return sendJson(res, 500, { error: `Unable to create student registration profile (${profErr.message}).` }), true;
    }
    const { error: credErr } = await db.from("auth_credentials").insert({
      user_id: userId,
      password_hash: argonHash,
      hash_algorithm: "argon2id",
      password_updated_at: nowIso
    });
    if (credErr) {
      await db.from("profiles").delete().eq("id", userId);
      return sendJson(res, 500, { error: "Unable to store secure credentials. Contact administrator." }), true;
    }
    const { error: appErr } = await db.from("student_registration_applications").insert({
      user_id: userId,
      application_ref: applicationRef,
      full_name: parsed.data.fullName,
      institutional_email: email,
      roll_number: parsed.data.rollNumber,
      prn_number: parsed.data.prnNumber,
      course_id: parsed.data.courseId,
      academic_year_id: parsed.data.academicYearId,
      semester_id: parsed.data.semesterId,
      division_id: parsed.data.divisionId,
      status: "pending_admin_approval",
      email_verified_at: nowIso,
      password_set_at: nowIso,
      submitted_at: nowIso,
      enrollment_match_status: matchStatus,
      matched_student_id: matchedStudentId
    });
    if (appErr) {
      await db.from("profiles").delete().eq("id", userId);
      return sendJson(res, 500, { error: "Unable to create student application record." }), true;
    }
    const applicationRecord = {
      id: userId,
      application_ref: applicationRef,
      status: "pending_admin_approval",
      created_at: nowIso,
      submitted_at: nowIso,
      email_verified_at: nowIso,
      password_set_at: nowIso
    };
    const profileRecord = {
      id: userId,
      email,
      full_name: parsed.data.fullName,
      role: "student",
      status: "pending_admin_approval",
      email_verified_at: nowIso,
      password_set_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso
    };
    const [adminsRes, sessionMeta] = await Promise.all([
      db.from("profiles").select("id").eq("role", "admin").eq("status", "active"),
      createServerSession({
        req,
        res,
        userId,
        aalLevel: "aal1",
        isRestricted: false,
        rememberMe: true
      })
    ]);
    runInBackground(async () => {
      await Promise.all([
        sendTransactionalEmail({
          recipientEmail: email,
          recipientName: parsed.data.fullName,
          templateKey: "registration_submitted",
          variables: {
            firstName: parsed.data.fullName.split(/\s+/)[0] || "Student",
            applicationRef,
            submittedDate: (/* @__PURE__ */ new Date()).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })
          },
          idempotencyKey: `reg_confirm:${userId}`
        }),
        logSecurityEvent({
          actorId: userId,
          actorEmail: email,
          actorRole: "student",
          eventType: "STUDENT_REGISTRATION_SUBMITTED",
          severity: "info",
          targetUserId: userId,
          ipHash,
          userAgent: ua,
          metadata: { applicationRef, matchStatus }
        }),
        adminsRes.data && adminsRes.data.length > 0 ? db.from("notifications").insert(
          adminsRes.data.map((a) => ({
            user_id: a.id,
            title: "New Student Application Pending Review",
            message: `${parsed.data.fullName} (PRN ${parsed.data.prnNumber}) verified email via Brevo and awaits enrollment approval.`,
            category: "approval",
            link: "/admin/registrations"
          }))
        ) : Promise.resolve()
      ]);
    });
    sendJson(res, 201, {
      ok: true,
      applicationRef,
      status: "pending_admin_approval",
      csrfToken: sessionMeta.csrfToken,
      profile: profileRecord,
      application: applicationRecord
    });
    return true;
  }
  if (subPath === "/login" && req.method === "POST") {
    const body = await readJsonBody(req);
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: "Enter a valid email address and password." }), true;
    }
    const email = parsed.data.email.toLowerCase();
    const emailHash = sha256Hex(`login:${email}`);
    const ipBucketKey = `login5:ip:${ipHash}`;
    const failBucketKey = `login_fail5:${emailHash}`;
    const now = /* @__PURE__ */ new Date();
    const [redisCounts, profileRes, settings] = await Promise.all([
      redisPeekRateBuckets([ipBucketKey, failBucketKey]),
      db.from("profiles").select("*, auth_credentials(password_hash, hash_algorithm), mfa_totp_factors(id, verified_at)").eq("email", email).maybeSingle(),
      getInstitutionSettingsWithRedis()
    ]);
    let recentFailCount = 0;
    let recentIpCount = 0;
    let ipBlocked = false;
    let failBlocked = false;
    if (redisCounts !== null) {
      recentIpCount = redisCounts[ipBucketKey] ?? 0;
      recentFailCount = redisCounts[failBucketKey] ?? 0;
      ipBlocked = recentIpCount > 350;
      failBlocked = recentFailCount > 5;
    } else {
      const rateRes = await db.from("auth_rate_limits").select("bucket_key, attempt_count, window_start, blocked_until").in("bucket_key", [ipBucketKey, failBucketKey]);
      const rateRows = rateRes.data ?? [];
      const ipRow = rateRows.find((r) => r.bucket_key === ipBucketKey);
      const failRow = rateRows.find((r) => r.bucket_key === failBucketKey);
      ipBlocked = Boolean(ipRow?.blocked_until && new Date(ipRow.blocked_until) > now);
      failBlocked = Boolean(failRow?.blocked_until && new Date(failRow.blocked_until) > now);
      const recentIpWindow = ipRow ? (now.getTime() - new Date(ipRow.window_start).getTime()) / 1e3 <= 900 : false;
      const recentFailWindow = failRow ? (now.getTime() - new Date(failRow.window_start).getTime()) / 1e3 <= 900 : false;
      recentFailCount = recentFailWindow ? Number(failRow?.attempt_count ?? 0) : 0;
      recentIpCount = recentIpWindow ? Number(ipRow?.attempt_count ?? 0) : 0;
    }
    if (ipBlocked || failBlocked) {
      return sendJson(res, 429, {
        error: "Too many sign-in attempts. Please wait a few minutes and try again.",
        captchaRequired: true
      }), true;
    }
    if (recentFailCount >= 4 || recentIpCount >= 200) {
      const turnstile = await verifyTurnstileServer(parsed.data.turnstileToken, req);
      if (!turnstile.verified) {
        return sendJson(res, 400, { error: turnstile.error, captchaRequired: true }), true;
      }
    }
    const rawProfile = profileRes.data;
    const genericFail = "Incorrect email or password. Please verify your credentials and try again.";
    if (!rawProfile) {
      await verifyPasswordArgon2id(
        "TimingSafeDummy!23",
        "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
      );
      runInBackground(async () => {
        await Promise.all([
          consumeRateLimit(ipBucketKey, 350, 900, 300),
          consumeRateLimit(failBucketKey, 5, 900, 120),
          logSecurityEvent({
            actorEmail: email,
            eventType: "LOGIN_FAILED_UNKNOWN",
            severity: "warning",
            ipHash,
            userAgent: ua
          })
        ]);
      });
      return sendJson(res, 401, {
        error: genericFail,
        captchaRequired: recentFailCount + 1 >= 3
      }), true;
    }
    const { auth_credentials: embeddedCred, mfa_totp_factors: embeddedMfa, ...profile } = rawProfile;
    const credObj = Array.isArray(embeddedCred) ? embeddedCred[0] : embeddedCred;
    const mfaObj = Array.isArray(embeddedMfa) ? embeddedMfa[0] : embeddedMfa;
    const hasVerifiedMfa = Boolean(mfaObj?.verified_at);
    let passwordValid = false;
    if (credObj?.password_hash) {
      passwordValid = await verifyPasswordArgon2id(parsed.data.password, credObj.password_hash);
    } else if (cfg.supabaseUrl && (cfg.supabaseAnonKey || cfg.supabaseSecretKey)) {
      try {
        const tokenRes = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: cfg.supabaseAnonKey || cfg.supabaseSecretKey
          },
          body: JSON.stringify({
            email,
            password: parsed.data.password
          })
        });
        if (tokenRes.ok) {
          const authJson = await tokenRes.json();
          if (authJson?.user?.id === profile.id) {
            passwordValid = true;
            const upgradedHash = await hashPasswordArgon2id(parsed.data.password, { allowLegacyLength: true });
            runInBackground(async () => {
              await Promise.all([
                db.from("auth_credentials").upsert({
                  user_id: profile.id,
                  password_hash: upgradedHash,
                  hash_algorithm: "argon2id",
                  legacy_supabase_migrated: true,
                  password_updated_at: (/* @__PURE__ */ new Date()).toISOString()
                }),
                logSecurityEvent({
                  actorId: profile.id,
                  actorEmail: email,
                  actorRole: profile.role,
                  eventType: "LEGACY_CREDENTIAL_MIGRATED_ARGON2ID",
                  severity: "info",
                  targetUserId: profile.id
                })
              ]);
            });
          }
        }
      } catch {
        passwordValid = false;
      }
    }
    if (!passwordValid) {
      const [failBucket] = await Promise.all([
        consumeRateLimit(failBucketKey, 5, 900, 120),
        consumeRateLimit(ipBucketKey, 350, 900, 300)
      ]);
      runInBackground(async () => {
        await logSecurityEvent({
          actorId: profile.id,
          actorEmail: email,
          actorRole: profile.role,
          eventType: "LOGIN_FAILED",
          severity: "warning",
          targetUserId: profile.id,
          ipHash,
          userAgent: ua
        });
        if (failBucket.attemptCount === 5) {
          await sendTransactionalEmail({
            recipientEmail: email,
            recipientName: profile.full_name,
            templateKey: "security_incident_warning",
            variables: {
              firstName: profile.full_name.split(/\s+/)[0] || "User",
              detectedAt: (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
            },
            idempotencyKey: `sec_warn:${profile.id}:${Math.floor(Date.now() / 36e5)}`
          });
        }
      });
      return sendJson(res, 401, {
        error: genericFail,
        captchaRequired: failBucket.attemptCount >= 3
      }), true;
    }
    if (["suspended", "inactive", "disabled"].includes(profile.status)) {
      return sendJson(res, 403, {
        error: "Your account is currently suspended or disabled.",
        redirectStatus: "suspended"
      }), true;
    }
    const idleMinutes = Number(settings?.auth_session_idle_minutes ?? 120);
    const maxHours = Number(settings?.auth_session_max_hours ?? 24);
    if (profile.status !== "active") {
      const [sess, appRes] = await Promise.all([
        createServerSession({
          req,
          res,
          userId: profile.id,
          deviceFingerprint: parsed.data.deviceFingerprint,
          aalLevel: "aal1",
          isRestricted: false,
          rememberMe: parsed.data.rememberMe,
          idleMinutes,
          maxHours
        }),
        profile.role === "student" ? db.from("student_registration_applications").select("*").eq("user_id", profile.id).maybeSingle() : Promise.resolve({ data: null })
      ]);
      return sendJson(res, 200, {
        ok: true,
        role: profile.role,
        accountStatus: profile.status,
        csrfToken: sess.csrfToken,
        profile,
        settings,
        application: appRes.data
      }), true;
    }
    if (hasVerifiedMfa) {
      const restricted = await createServerSession({
        req,
        res,
        userId: profile.id,
        deviceFingerprint: parsed.data.deviceFingerprint,
        aalLevel: "aal1",
        isRestricted: true,
        rememberMe: parsed.data.rememberMe,
        idleMinutes,
        maxHours
      });
      return sendJson(res, 200, {
        ok: true,
        mfaRequired: true,
        csrfToken: restricted.csrfToken
      }), true;
    }
    const skipLoginEmailChallenge = profile.role === "admin" || profile.role === "teacher";
    const deviceHash = sha256Hex(`dev:${profile.id}:${parsed.data.deviceFingerprint || ua}`);
    const emailPolicy = String(settings?.require_login_email_verification_policy ?? "new_device");
    const shouldCheckDeviceForOtp = !skipLoginEmailChallenge && Boolean(cfg.brevoApiKey && cfg.brevoSenderEmail) && (emailPolicy === "every_login" || emailPolicy === "new_device" || Boolean(profile.login_email_verification_enabled));
    const [trustedRes, roleSubRes] = await Promise.all([
      shouldCheckDeviceForOtp ? db.from("trusted_devices").select("id").eq("user_id", profile.id).eq("device_hash", deviceHash).maybeSingle() : Promise.resolve({ data: { id: "skipped" } }),
      profile.role === "teacher" ? db.from("teachers").select("*, department:departments(*)").eq("profile_id", profile.id).maybeSingle() : profile.role === "student" ? db.from("students").select("*, course:courses(*), academic_year:academic_years(*), semester:semesters(*), division:divisions(*), batch:batches(*)").eq("profile_id", profile.id).maybeSingle() : profile.role === "hod" ? db.from("hod_departments").select("*, department:departments(*)").eq("profile_id", profile.id) : profile.role === "parent" ? db.from("parent_student_links").select("*, student:students(*, course:courses(*), semester:semesters(*), division:divisions(*))").eq("parent_profile_id", profile.id).eq("verification_status", "verified") : Promise.resolve({ data: null })
    ]);
    const isNewDevice = !trustedRes.data;
    const requireEmailChallenge = !skipLoginEmailChallenge && Boolean(cfg.brevoApiKey && cfg.brevoSenderEmail) && (emailPolicy === "every_login" || Boolean(profile.login_email_verification_enabled) || emailPolicy === "new_device" && isNewDevice);
    if (requireEmailChallenge) {
      const otpRes = await createOtpChallenge({
        purpose: "login",
        email,
        userId: profile.id,
        metadata: { deviceHash, rememberMe: parsed.data.rememberMe, deviceLabel: ua },
        req
      });
      if (otpRes.ok && otpRes.challengeId && otpRes.otp) {
        const emailSend = await sendTransactionalEmail({
          recipientEmail: email,
          recipientName: profile.full_name,
          templateKey: "login_verification_code",
          variables: {
            firstName: profile.full_name.split(/\s+/)[0] || "User",
            otp: otpRes.otp,
            requestedAt: (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
            deviceInfo: ua
          },
          idempotencyKey: `login_otp:${otpRes.challengeId}`
        });
        if (emailSend.status === "accepted") {
          const restricted = await createServerSession({
            req,
            res,
            userId: profile.id,
            deviceFingerprint: parsed.data.deviceFingerprint,
            aalLevel: "aal1",
            isRestricted: true,
            pendingChallengeId: otpRes.challengeId,
            rememberMe: parsed.data.rememberMe,
            idleMinutes,
            maxHours
          });
          return sendJson(res, 200, {
            ok: true,
            emailChallengeRequired: true,
            challengeId: otpRes.challengeId,
            maskedEmail: maskEmail(email),
            csrfToken: restricted.csrfToken
          }), true;
        }
      }
    }
    const fullSess = await createServerSession({
      req,
      res,
      userId: profile.id,
      deviceFingerprint: parsed.data.deviceFingerprint,
      aalLevel: "aal1",
      isRestricted: false,
      rememberMe: parsed.data.rememberMe,
      idleMinutes,
      maxHours
    });
    const nowDt = /* @__PURE__ */ new Date();
    const nowIso = nowDt.toISOString();
    runInBackground(async () => {
      await Promise.all([
        db.from("trusted_devices").upsert(
          {
            user_id: profile.id,
            device_hash: deviceHash,
            device_label: ua,
            last_ip_hash: ipHash,
            last_seen_at: nowIso
          },
          { onConflict: "user_id,device_hash" }
        ),
        db.from("profiles").update({ last_login_at: nowIso }).eq("id", profile.id),
        db.from("login_history").insert({
          user_id: profile.id,
          email,
          event_type: "login",
          user_agent: ua
        }),
        logSecurityEvent({
          actorId: profile.id,
          actorEmail: email,
          actorRole: profile.role,
          eventType: "LOGIN_SUCCESS",
          severity: "info",
          targetUserId: profile.id,
          ipHash,
          userAgent: ua,
          aalLevel: "aal1"
        }),
        !skipLoginEmailChallenge && isNewDevice && cfg.brevoApiKey ? sendTransactionalEmail({
          recipientEmail: email,
          recipientName: profile.full_name,
          templateKey: "new_device_login",
          variables: {
            firstName: profile.full_name.split(/\s+/)[0] || "User",
            loginDate: nowDt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }),
            loginTime: nowDt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }),
            browser: ua.slice(0, 80),
            deviceType: /mobile|android|iphone/i.test(ua) ? "Mobile Device" : "Desktop Browser"
          },
          idempotencyKey: `new_dev:${profile.id}:${deviceHash.slice(0, 10)}:${nowIso.slice(0, 13)}`
        }) : Promise.resolve()
      ]);
    });
    sendJson(res, 200, {
      ok: true,
      role: profile.role,
      accountStatus: profile.status,
      requireAdminMfaSetup: false,
      csrfToken: fullSess.csrfToken,
      aalLevel: "aal1",
      hasVerifiedMfa,
      profile,
      settings,
      teacher: profile.role === "teacher" ? roleSubRes.data : null,
      student: profile.role === "student" ? roleSubRes.data : null,
      hodDepartments: profile.role === "hod" ? roleSubRes.data ?? [] : [],
      parentLinks: profile.role === "parent" ? roleSubRes.data ?? [] : []
    });
    return true;
  }
  if (subPath === "/mfa/verify" && req.method === "POST") {
    const session = await getSessionFromRequest(req, { allowRestricted: true });
    if (!session) {
      return sendJson(res, 401, { error: "Authentication session expired. Please sign in again." }), true;
    }
    const body = await readJsonBody(req);
    const code = String(body.code ?? "").trim();
    const { data: factor } = await db.from("mfa_totp_factors").select("*").eq("user_id", session.userId).maybeSingle();
    if (!factor || !factor.verified_at) {
      return sendJson(res, 400, { error: "No verified authenticator enrolled." }), true;
    }
    let verified = false;
    if (/^\d{6}$/.test(code)) {
      const secret = decryptMfaSecret(factor.encrypted_secret, factor.iv, factor.auth_tag);
      const check = verifyTotpCode(secret, code, factor.last_used_timestep);
      if (check.replayed) {
        return sendJson(res, 400, { error: "This authenticator code was already used. Wait for the next 30-second code." }), true;
      }
      if (check.valid && check.timestep !== null) {
        verified = true;
        await db.from("mfa_totp_factors").update({ last_used_timestep: check.timestep }).eq("id", factor.id);
      }
    } else if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(code)) {
      const recHmac = hashOpaqueSecret(`${session.userId}:${code.toUpperCase()}`);
      const { data: recRow } = await db.from("mfa_recovery_codes").select("id").eq("user_id", session.userId).eq("code_hmac", recHmac).is("used_at", null).maybeSingle();
      if (recRow) {
        verified = true;
        await db.from("mfa_recovery_codes").update({ used_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", recRow.id);
      }
    }
    if (!verified) {
      await logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "MFA_VERIFICATION_FAILED",
        severity: "warning",
        ipHash,
        userAgent: ua
      });
      return sendJson(res, 400, { error: "Invalid authenticator or recovery code." }), true;
    }
    const rotated = await promoteRestrictedSession({
      req,
      res,
      sessionId: session.sessionId,
      userId: session.userId,
      aalLevel: "aal2",
      rememberMe: true
    });
    await db.from("profiles").update({ last_login_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", session.userId);
    await db.from("login_history").insert({ user_id: session.userId, email: session.email, event_type: "mfa_verified", user_agent: ua });
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: "MFA_VERIFIED_AAL2",
      severity: "info",
      aalLevel: "aal2",
      ipHash,
      userAgent: ua
    });
    sendJson(res, 200, { ok: true, role: session.role, aalLevel: "aal2", csrfToken: rotated.csrfToken });
    return true;
  }
  if (subPath === "/login-email-verify" && req.method === "POST") {
    const session = await getSessionFromRequest(req, { allowRestricted: true });
    if (!session || !session.pendingChallengeId) {
      return sendJson(res, 401, { error: "No active login verification challenge." }), true;
    }
    const body = await readJsonBody(req);
    const otp = String(body.otp ?? "").trim();
    const check = await verifyOtpChallenge({
      challengeId: session.pendingChallengeId,
      purpose: "login",
      email: session.email,
      otp
    });
    if (!check.ok) {
      return sendJson(res, check.code === "MAX_ATTEMPTS" ? 429 : 400, { error: check.error }), true;
    }
    await db.from("trusted_devices").upsert(
      {
        user_id: session.userId,
        device_hash: session.deviceHash,
        device_label: ua,
        last_ip_hash: ipHash,
        last_seen_at: (/* @__PURE__ */ new Date()).toISOString()
      },
      { onConflict: "user_id,device_hash" }
    );
    await db.from("profiles").update({ last_login_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", session.userId);
    const rotated = await promoteRestrictedSession({
      req,
      res,
      sessionId: session.sessionId,
      userId: session.userId,
      aalLevel: session.aalLevel,
      rememberMe: true
    });
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: "LOGIN_EMAIL_VERIFIED",
      severity: "info",
      ipHash,
      userAgent: ua
    });
    sendJson(res, 200, { ok: true, role: session.role, csrfToken: rotated.csrfToken });
    return true;
  }
  if (subPath === "/mfa/setup" && req.method === "POST") {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: "Invalid session or CSRF token." }), true;
    }
    const setup = createTotpSetup(session.email);
    const enc = encryptMfaSecret(setup.secretBase32);
    await db.from("mfa_totp_factors").upsert(
      {
        user_id: session.userId,
        encrypted_secret: enc.encryptedSecret,
        iv: enc.iv,
        auth_tag: enc.authTag,
        verified_at: null,
        last_used_timestep: null
      },
      { onConflict: "user_id" }
    );
    sendJson(res, 200, { ok: true, otpauthUri: setup.otpauthUri, secretManual: setup.secretBase32 });
    return true;
  }
  if (subPath === "/mfa/confirm-enroll" && req.method === "POST") {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: "Invalid session or CSRF token." }), true;
    }
    const body = await readJsonBody(req);
    const code = String(body.code ?? "").trim();
    const { data: factor } = await db.from("mfa_totp_factors").select("*").eq("user_id", session.userId).maybeSingle();
    if (!factor) {
      return sendJson(res, 400, { error: "Initialize MFA enrollment first." }), true;
    }
    const secret = decryptMfaSecret(factor.encrypted_secret, factor.iv, factor.auth_tag);
    const check = verifyTotpCode(secret, code, factor.last_used_timestep);
    if (!check.valid || check.timestep === null) {
      return sendJson(res, 400, { error: "Invalid 6-digit code from your authenticator app." }), true;
    }
    const recoveryCodes = generateRecoveryCodes(8);
    await db.from("mfa_totp_factors").update({ verified_at: (/* @__PURE__ */ new Date()).toISOString(), last_used_timestep: check.timestep }).eq("id", factor.id);
    await db.from("mfa_recovery_codes").delete().eq("user_id", session.userId);
    await db.from("mfa_recovery_codes").insert(
      recoveryCodes.map((rc) => ({
        user_id: session.userId,
        code_hmac: hashOpaqueSecret(`${session.userId}:${rc}`)
      }))
    );
    await db.from("profiles").update({ mfa_enrolled_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", session.userId);
    const rotated = await promoteRestrictedSession({
      req,
      res,
      sessionId: session.sessionId,
      userId: session.userId,
      aalLevel: "aal2",
      rememberMe: true
    });
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: "TOTP_MFA_ENABLED",
      severity: "info",
      aalLevel: "aal2",
      ipHash,
      userAgent: ua
    });
    sendJson(res, 200, { ok: true, recoveryCodes, aalLevel: "aal2", csrfToken: rotated.csrfToken });
    return true;
  }
  if (subPath === "/recovery/start" && req.method === "POST") {
    const body = await readJsonBody(req);
    const email = String(body.email ?? "").trim().toLowerCase();
    const turnstile = await verifyTurnstileServer(body.turnstileToken, req);
    if (!turnstile.verified) {
      return sendJson(res, 400, { error: turnstile.error }), true;
    }
    if (!email.includes("@")) {
      return sendJson(res, 400, { error: "Enter a valid institutional email." }), true;
    }
    const { data: prof } = await db.from("profiles").select("id, full_name").eq("email", email).maybeSingle();
    let challengeId = crypto4.randomUUID();
    if (prof) {
      const otpRes = await createOtpChallenge({
        purpose: "password_recovery",
        email,
        userId: prof.id,
        req
      });
      if (!otpRes.ok) {
        return sendJson(res, 429, { error: otpRes.error }), true;
      }
      if (otpRes.challengeId && otpRes.otp) {
        challengeId = otpRes.challengeId;
        await sendTransactionalEmail({
          recipientEmail: email,
          recipientName: prof.full_name,
          templateKey: "password_recovery_otp",
          variables: {
            firstName: prof.full_name.split(/\s+/)[0] || "User",
            otp: otpRes.otp
          },
          idempotencyKey: `pwd_rec:${otpRes.challengeId}`
        });
      }
    }
    sendJson(res, 200, {
      ok: true,
      challengeId,
      maskedEmail: maskEmail(email)
    });
    return true;
  }
  if (subPath === "/recovery/verify-otp" && req.method === "POST") {
    const body = await readJsonBody(req);
    const parsed = VerifyOtpSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: "Enter a valid 6-digit recovery code." }), true;
    }
    const resOtp = await verifyOtpChallenge({
      challengeId: parsed.data.challengeId,
      purpose: "password_recovery",
      email: parsed.data.email,
      otp: parsed.data.otp,
      issueAuthorization: true
    });
    if (!resOtp.ok || !resOtp.authorizationToken) {
      return sendJson(res, 400, { error: resOtp.error ?? "Invalid or expired recovery code." }), true;
    }
    sendJson(res, 200, { ok: true, recoveryToken: resOtp.authorizationToken });
    return true;
  }
  if (subPath === "/recovery/reset" && req.method === "POST") {
    const body = await readJsonBody(req);
    const email = String(body.email ?? "").trim().toLowerCase();
    const recoveryToken = String(body.recoveryToken ?? "");
    const newPassword = String(body.newPassword ?? "");
    const pwdEval = isStrongServerPassword(newPassword);
    if (!pwdEval.ok) {
      return sendJson(res, 400, { error: pwdEval.error }), true;
    }
    const authToken = await consumeChallengeAuthorizationToken({
      authorizationToken: recoveryToken,
      purpose: "password_recovery",
      email
    });
    if (!authToken.ok) {
      return sendJson(res, 403, { error: authToken.error }), true;
    }
    const { data: prof } = await db.from("profiles").select("id, full_name, status, role").eq("email", email).maybeSingle();
    if (!prof) {
      return sendJson(res, 404, { error: "Account unavailable." }), true;
    }
    const newHash = await hashPasswordArgon2id(newPassword);
    await db.from("auth_credentials").upsert({
      user_id: prof.id,
      password_hash: newHash,
      hash_algorithm: "argon2id",
      requires_password_reset: false,
      password_updated_at: (/* @__PURE__ */ new Date()).toISOString()
    });
    await db.from("profiles").update({
      must_change_password: false,
      password_set_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", prof.id);
    await revokeUserSessions(prof.id, null, "Password recovery reset");
    await sendTransactionalEmail({
      recipientEmail: email,
      recipientName: prof.full_name,
      templateKey: "password_changed",
      variables: {
        firstName: prof.full_name.split(/\s+/)[0] || "User",
        changedAt: (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
      },
      idempotencyKey: `pwd_chg:${prof.id}:${Math.floor(Date.now() / 6e4)}`
    });
    await logSecurityEvent({
      actorId: prof.id,
      actorEmail: email,
      actorRole: prof.role,
      eventType: "PASSWORD_RESET_COMPLETED",
      severity: "warning",
      targetUserId: prof.id,
      ipHash,
      userAgent: ua
    });
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (subPath === "/password/change" && req.method === "POST") {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: "Invalid session or CSRF token." }), true;
    }
    const body = await readJsonBody(req);
    const newPassword = String(body.newPassword ?? "");
    const pwdEval = isStrongServerPassword(newPassword);
    if (!pwdEval.ok) {
      return sendJson(res, 400, { error: pwdEval.error }), true;
    }
    const hash = await hashPasswordArgon2id(newPassword);
    await db.from("auth_credentials").upsert({
      user_id: session.userId,
      password_hash: hash,
      hash_algorithm: "argon2id",
      password_updated_at: (/* @__PURE__ */ new Date()).toISOString()
    });
    await db.from("profiles").update({
      must_change_password: false,
      password_set_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", session.userId);
    await revokeUserSessions(session.userId, session.sessionId, "Password updated by user");
    const { data: prof } = await db.from("profiles").select("full_name").eq("id", session.userId).maybeSingle();
    await sendTransactionalEmail({
      recipientEmail: session.email,
      recipientName: prof?.full_name ?? session.email,
      templateKey: "password_changed",
      variables: {
        firstName: (prof?.full_name ?? "User").split(/\s+/)[0],
        changedAt: (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
      },
      idempotencyKey: `pwd_chg:${session.userId}:${Math.floor(Date.now() / 6e4)}`
    });
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (subPath === "/revoke-others" && req.method === "POST") {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: "Invalid session or CSRF token." }), true;
    }
    const count = await revokeUserSessions(session.userId, session.sessionId, "User signed out other devices");
    sendJson(res, 200, { ok: true, revokedCount: count });
    return true;
  }
  if (subPath === "/logout" && req.method === "POST") {
    await revokeCurrentSession(req, res);
    sendJson(res, 200, { ok: true });
    return true;
  }
  return false;
}

// server/routes/adminRoutes.ts
async function requireVerifiedAdmin(req, res, options) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "admin" || session.profileStatus !== "active") {
    sendJson(res, 403, { error: "Administrator privileges required." });
    return null;
  }
  if (options?.requireCsrf && !verifyCsrfHeader(req, session)) {
    sendJson(res, 403, { error: "Missing or invalid CSRF token." });
    return null;
  }
  if (options?.requireMfa && session.hasVerifiedMfa && session.aalLevel !== "aal2") {
    sendJson(res, 403, { error: "Administrator TOTP MFA (AAL2) verification is required for this operation." });
    return null;
  }
  return session;
}
async function handleAdminRoute(subPath, req, res) {
  const db = getServerDb();
  const cfg = getServerConfig();
  const ipHash = getIpHash(req);
  const ua = getUserAgentLabel(req);
  if (subPath === "/security/overview" && req.method === "GET") {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return true;
    const [
      secRes,
      mailRes,
      profRes,
      sessRes,
      mfaRes,
      regRes,
      invRes,
      corrRes,
      quota
    ] = await Promise.all([
      db.from("security_audit_logs").select("*").order("created_at", { ascending: false }).limit(120),
      db.from("email_delivery_logs").select("*").order("created_at", { ascending: false }).limit(100),
      db.from("profiles").select("id, full_name, email, role, status, last_login_at, mfa_enrolled_at, created_at").order("created_at", { ascending: false }).limit(250),
      db.from("auth_sessions").select("id, user_id, device_label, aal_level, last_activity_at, created_at, revoked_at").is("revoked_at", null).order("last_activity_at", { ascending: false }).limit(100),
      db.from("mfa_totp_factors").select("user_id, verified_at").not("verified_at", "is", null),
      db.from("student_registration_applications").select("id", { count: "exact", head: true }).eq("status", "pending_admin_approval"),
      db.from("teacher_invitations").select("id", { count: "exact", head: true }).eq("status", "pending"),
      db.from("attendance_corrections").select("*").order("created_at", { ascending: false }).limit(25),
      getBrevoQuotaStats()
    ]);
    sendJson(res, 200, {
      ok: true,
      auditLogs: (secRes.data ?? []).map((l) => ({
        ...l,
        actor_email: l.actor_email ? maskEmail(l.actor_email) : null
      })),
      emailLogs: (mailRes.data ?? []).map((e) => ({
        ...e,
        recipient_email: maskEmail(e.recipient_email)
      })),
      profiles: profRes.data ?? [],
      activeSessions: sessRes.data ?? [],
      mfaUserIds: (mfaRes.data ?? []).map((m) => m.user_id),
      pendingStudentsCount: regRes.count ?? 0,
      pendingInvitesCount: invRes.count ?? 0,
      recentCorrections: corrRes.data ?? [],
      quota,
      configStatus: cfg.statusReport
    });
    return true;
  }
  if (subPath === "/registrations" && req.method === "GET") {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return true;
    const { data, error } = await db.from("student_registration_applications").select("*, course:courses(name, code), academic_year:academic_years(label), semester:semesters(name, semester_number), division:divisions(name)").order("created_at", { ascending: false });
    if (error) {
      return sendJson(res, 500, { error: "Failed to load student registrations." }), true;
    }
    sendJson(res, 200, { ok: true, applications: data ?? [] });
    return true;
  }
  if (subPath === "/registrations/review" && req.method === "POST") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const body = await readJsonBody(req);
    const applicationId = String(body.applicationId ?? "");
    const decision = String(body.decision ?? "");
    const reason = String(body.reason ?? "").trim();
    if (!applicationId || !["approved", "rejected", "request_info"].includes(decision)) {
      return sendJson(res, 400, { error: "Invalid application review request." }), true;
    }
    const { data: app } = await db.from("student_registration_applications").select("*").eq("id", applicationId).maybeSingle();
    if (!app) {
      return sendJson(res, 404, { error: "Registration application not found." }), true;
    }
    let templateKey = "account_approved";
    if (decision === "approved") {
      if (!app.email_verified_at) {
        return sendJson(res, 400, { error: "Email verification is required prior to approval." }), true;
      }
      const { data: dupPrn } = await db.from("students").select("id").ilike("prn_number", app.prn_number).eq("verification_status", "verified").neq("profile_id", app.user_id).not("profile_id", "is", null).limit(1).maybeSingle();
      if (dupPrn) {
        return sendJson(res, 409, { error: `Duplicate verified student exists with PRN ${app.prn_number}.` }), true;
      }
      let studentId = app.matched_student_id;
      if (studentId) {
        await db.from("students").update({
          profile_id: app.user_id,
          full_name: app.full_name,
          email: app.institutional_email,
          course_id: app.course_id,
          academic_year_id: app.academic_year_id,
          semester_id: app.semester_id,
          division_id: app.division_id,
          verification_status: "verified",
          is_active: true
        }).eq("id", studentId);
      } else {
        const { data: insertedSt } = await db.from("students").upsert(
          {
            profile_id: app.user_id,
            full_name: app.full_name,
            email: app.institutional_email,
            roll_number: app.roll_number,
            prn_number: app.prn_number,
            course_id: app.course_id,
            academic_year_id: app.academic_year_id,
            semester_id: app.semester_id,
            division_id: app.division_id,
            verification_status: "verified",
            is_active: true
          },
          { onConflict: "prn_number" }
        ).select("id").single();
        studentId = insertedSt?.id ?? null;
      }
      if (studentId) {
        const { data: semRow } = await db.from("semesters").select("semester_number").eq("id", app.semester_id).maybeSingle();
        if (semRow) {
          const { data: subs } = await db.from("subjects").select("id").eq("course_id", app.course_id).eq("semester_number", semRow.semester_number);
          if (subs && subs.length > 0) {
            await db.from("student_enrollments").upsert(
              subs.map((s) => ({
                student_id: studentId,
                subject_id: s.id,
                academic_year_id: app.academic_year_id,
                semester_id: app.semester_id,
                division_id: app.division_id,
                status: "active"
              })),
              { ignoreDuplicates: true }
            );
          }
        }
      }
      await db.from("profiles").update({
        status: "active",
        approved_at: (/* @__PURE__ */ new Date()).toISOString(),
        approved_by: admin.userId,
        rejected_reason: null
      }).eq("id", app.user_id);
      await db.from("student_registration_applications").update({
        status: "approved",
        matched_student_id: studentId,
        reviewed_at: (/* @__PURE__ */ new Date()).toISOString(),
        reviewed_by: admin.userId,
        rejection_reason: null
      }).eq("id", applicationId);
      templateKey = "account_approved";
    } else if (decision === "rejected") {
      if (!reason) {
        return sendJson(res, 400, { error: "A clear rejection reason or institutional guidance is mandatory." }), true;
      }
      await db.from("profiles").update({ status: "rejected", rejected_reason: reason }).eq("id", app.user_id);
      await db.from("students").update({ verification_status: "rejected", is_active: false }).eq("profile_id", app.user_id);
      await db.from("student_registration_applications").update({
        status: "rejected",
        reviewed_at: (/* @__PURE__ */ new Date()).toISOString(),
        reviewed_by: admin.userId,
        rejection_reason: reason
      }).eq("id", applicationId);
      templateKey = "account_rejected";
    } else {
      if (!reason) {
        return sendJson(res, 400, { error: "Enter the clarification note for the applicant." }), true;
      }
      await db.from("student_registration_applications").update({
        info_request_note: reason,
        reviewed_at: (/* @__PURE__ */ new Date()).toISOString(),
        reviewed_by: admin.userId
      }).eq("id", applicationId);
      templateKey = "registration_info_requested";
    }
    const emailRes = await sendTransactionalEmail({
      recipientEmail: app.institutional_email,
      recipientName: app.full_name,
      templateKey,
      variables: {
        firstName: String(app.full_name).split(/\s+/)[0] || "Student",
        guidance: reason,
        reason
      },
      idempotencyKey: `${templateKey}:${applicationId}:${Date.now()}`
    });
    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: "admin",
      eventType: `ADMIN_REGISTRATION_${decision.toUpperCase()}`,
      severity: decision === "rejected" ? "warning" : "info",
      targetUserId: app.user_id,
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: { applicationId, emailStatus: emailRes.status }
    });
    sendJson(res, 200, { ok: true, decision, emailStatus: emailRes.status, emailError: emailRes.error ?? null });
    return true;
  }
  if (subPath === "/accounts/status" && req.method === "POST") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const body = await readJsonBody(req);
    const targetUserId = String(body.targetUserId ?? "");
    const newStatus = String(body.newStatus ?? "");
    const reason = String(body.reason ?? "").trim();
    if (!targetUserId || !["active", "suspended", "disabled"].includes(newStatus)) {
      return sendJson(res, 400, { error: "Invalid target user or account status." }), true;
    }
    if (targetUserId === admin.userId && newStatus !== "active") {
      return sendJson(res, 400, { error: "Administrators cannot suspend their own account." }), true;
    }
    if (newStatus !== "active" && !reason) {
      return sendJson(res, 400, { error: "Suspension reason is mandatory." }), true;
    }
    const { data: target } = await db.from("profiles").select("id, email, full_name").eq("id", targetUserId).maybeSingle();
    if (!target) {
      return sendJson(res, 404, { error: "User profile not found." }), true;
    }
    await db.from("profiles").update({
      status: newStatus,
      suspended_reason: newStatus === "active" ? null : reason,
      suspended_at: newStatus === "active" ? null : (/* @__PURE__ */ new Date()).toISOString(),
      suspended_by: newStatus === "active" ? null : admin.userId
    }).eq("id", targetUserId);
    await db.from("students").update({ is_active: newStatus === "active" }).eq("profile_id", targetUserId);
    await db.from("teachers").update({ is_active: newStatus === "active" }).eq("profile_id", targetUserId);
    if (newStatus !== "active") {
      await revokeUserSessions(targetUserId, null, `Account ${newStatus}: ${reason}`);
    }
    const mailRes = await sendTransactionalEmail({
      recipientEmail: target.email,
      recipientName: target.full_name,
      templateKey: newStatus === "active" ? "account_reactivated" : "account_suspended",
      variables: {
        firstName: target.full_name.split(/\s+/)[0] || "User",
        reason
      },
      idempotencyKey: `acct_status:${targetUserId}:${newStatus}:${Date.now()}`
    });
    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: "admin",
      eventType: newStatus === "active" ? "ACCOUNT_REACTIVATED" : "ACCOUNT_SUSPENDED",
      severity: newStatus === "active" ? "info" : "high",
      targetUserId,
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: { reason, emailStatus: mailRes.status }
    });
    sendJson(res, 200, { ok: true, emailStatus: mailRes.status });
    return true;
  }
  if (subPath === "/sessions/revoke" && req.method === "POST") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const body = await readJsonBody(req);
    const targetUserId = String(body.targetUserId ?? "");
    if (!targetUserId) {
      return sendJson(res, 400, { error: "targetUserId is required." }), true;
    }
    const count = await revokeUserSessions(targetUserId, null, "Administrator security revocation");
    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: "admin",
      eventType: "ADMIN_REVOKED_SESSIONS",
      severity: "high",
      targetUserId,
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: { revokedCount: count }
    });
    sendJson(res, 200, { ok: true, revokedCount: count });
    return true;
  }
  if (subPath === "/emails/preview" && req.method === "GET") {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return true;
    const urlObj = new URL(req.url ?? "/", "http://localhost");
    const selectedKey = urlObj.searchParams.get("template") || "verification_otp";
    const def = EMAIL_TEMPLATE_CATALOG.find((t) => t.key === selectedKey) ?? EMAIL_TEMPLATE_CATALOG[0];
    const syntheticVars = { ...def.sampleVariables };
    if ("otp" in syntheticVars) {
      syntheticVars.otp = "123456";
    }
    const rendered = renderAttendifyEmail(def.key, syntheticVars, cfg.appUrl);
    sendJson(res, 200, {
      ok: true,
      catalog: EMAIL_TEMPLATE_CATALOG,
      selected: def,
      rendered,
      brevoConfigured: cfg.statusReport.brevoConfigured
    });
    return true;
  }
  if (subPath === "/emails/test" && req.method === "POST") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const rate = await consumeRateLimit(`admin_mail_test:${admin.userId}`, 10, 3600, 600);
    if (!rate.allowed) {
      return sendJson(res, 429, { error: "Admin email preview test rate limit reached (10/hour)." }), true;
    }
    const body = await readJsonBody(req);
    const templateKey = String(body.templateKey ?? "account_approved");
    const recipientEmail = String(body.recipientEmail ?? "").trim().toLowerCase();
    if (!recipientEmail || !recipientEmail.includes("@")) {
      return sendJson(res, 400, { error: "Provide a valid authorized test recipient email address." }), true;
    }
    const def = EMAIL_TEMPLATE_CATALOG.find((t) => t.key === templateKey);
    if (!def) {
      return sendJson(res, 400, { error: "Unknown email template key." }), true;
    }
    const vars = { ...def.sampleVariables };
    if ("otp" in vars) {
      vars.otp = "000000";
    }
    const result = await sendTransactionalEmail({
      recipientEmail,
      recipientName: String(vars.firstName ?? "Preview Recipient"),
      templateKey: def.key,
      variables: vars,
      idempotencyKey: `admin_test:${admin.userId}:${def.key}:${Date.now()}`
    });
    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: "admin",
      eventType: "ADMIN_TEST_EMAIL_DISPATCHED",
      severity: "info",
      aalLevel: admin.aalLevel,
      metadata: { templateKey: def.key, status: result.status }
    });
    if (result.status !== "accepted") {
      return sendJson(res, 502, { error: result.error || "Brevo test delivery failed.", result }), true;
    }
    sendJson(res, 200, { ok: true, result });
    return true;
  }
  return false;
}

// server/routes/dashboardRoutes.ts
function getTodayInKolkataServer() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(/* @__PURE__ */ new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}
function getDowInKolkataServer() {
  const dayStr = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "short" }).format(/* @__PURE__ */ new Date());
  const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[dayStr] ?? 1;
}
function calcPct(attended, total) {
  if (total <= 0) return 0;
  return Number((attended / total * 100).toFixed(1));
}
async function handleDashboardRoute(subPath, req, res) {
  if (req.method !== "GET") return false;
  const cfg = getServerConfig();
  if (!cfg.statusReport.supabaseConfigured) {
    return sendJson(res, 503, { error: "Server database configuration missing." }), true;
  }
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== "active") {
    return sendJson(res, 401, { error: "Active authenticated session required." }), true;
  }
  const db = getServerDb();
  const instId = "default";
  const today = getTodayInKolkataServer();
  const dow = getDowInKolkataServer();
  const fenceKey = buildCacheKey(instId, "fence", "attendance");
  if (subPath === "/admin/overview") {
    if (session.role !== "admin") {
      return sendJson(res, 403, { error: "Administrator privileges required." }), true;
    }
    if (session.hasVerifiedMfa && session.aalLevel !== "aal2") {
      return sendJson(res, 403, { error: "Administrator MFA (AAL2) step-up required." }), true;
    }
    const cacheKey = buildCacheKey(instId, "admin", "overview");
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
      fenceKey,
      fetcher: async () => {
        const { data: rpcData, error: rpcErr } = await db.rpc("get_admin_dashboard_overview", {
          p_today: today,
          p_dow: dow
        });
        if (!rpcErr && rpcData) {
          const payload = rpcData;
          const normalizedLogs = Array.isArray(payload.logs) ? payload.logs.map((l) => ({ ...l, actor_role: l.actor_role ?? "system" })) : [];
          return { ok: true, source: "rpc", ...payload, logs: normalizedLogs };
        }
        const [
          stAll,
          stPend,
          tAll,
          tPend,
          invPend,
          deptRes,
          coursesRes,
          divRes,
          subRes,
          ttTodayRes,
          sessRes,
          todayRecRes,
          corrRes,
          leavesRes,
          finesRes,
          recentRecRes,
          logsRes
        ] = await Promise.all([
          db.from("students").select("id", { count: "exact", head: true }),
          db.from("students").select("id", { count: "exact", head: true }).eq("verification_status", "pending"),
          db.from("teachers").select("id", { count: "exact", head: true }),
          db.from("teachers").select("id", { count: "exact", head: true }).eq("approval_status", "pending"),
          db.from("teacher_invitations").select("id", { count: "exact", head: true }).eq("status", "pending"),
          db.from("departments").select("id", { count: "exact", head: true }),
          db.from("courses").select("id", { count: "exact", head: true }),
          db.from("divisions").select("id", { count: "exact", head: true }),
          db.from("subjects").select("id", { count: "exact", head: true }),
          db.from("timetable_entries").select("id", { count: "exact", head: true }).eq("day_of_week", dow).neq("status", "cancelled"),
          db.from("attendance_sessions").select("id").eq("session_date", today),
          db.from("attendance_records").select("status, session:attendance_sessions!inner(session_date)").eq("session.session_date", today),
          db.from("attendance_corrections").select("id", { count: "exact", head: true }).in("approval_status", ["pending", "under_review"]),
          db.from("leave_applications").select("id", { count: "exact", head: true }).in("status", ["pending", "under_review"]),
          db.from("fine_assessments").select("assessed_amount, waived_amount, status"),
          db.from("attendance_records").select("status, session:attendance_sessions!inner(session_date)").order("marked_at", { ascending: false }).limit(300),
          db.from("activity_logs").select("*, actor:profiles(full_name, email)").order("created_at", { ascending: false }).limit(8)
        ]);
        const todayMarks = todayRecRes.data ?? [];
        const attendedToday = todayMarks.filter((r) => ["present", "late", "approved_leave"].includes(r.status)).length;
        const conductedToday = (sessRes.data ?? []).length;
        const scheduledToday = ttTodayRes.count ?? 0;
        const fineRows = finesRes.data ?? [];
        const totalAssessedFines = fineRows.filter((f) => !["disputed", "estimated", "rejected"].includes(f.status)).reduce((sum, f) => sum + Math.max(0, Number(f.assessed_amount) - Number(f.waived_amount)), 0);
        const byDay = /* @__PURE__ */ new Map();
        (recentRecRes.data ?? []).forEach((r) => {
          const dt = r.session?.session_date;
          if (!dt) return;
          const cur = byDay.get(dt) ?? { attended: 0, total: 0 };
          cur.total += 1;
          if (["present", "late", "approved_leave"].includes(r.status)) cur.attended += 1;
          byDay.set(dt, cur);
        });
        const trendData = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-10).map(([dt, v]) => ({ day: dt.slice(5), rate: calcPct(v.attended, v.total) }));
        return {
          ok: true,
          source: "fallback",
          stats: {
            totalStudents: stAll.count ?? 0,
            pendingStudents: stPend.count ?? 0,
            totalTeachers: tAll.count ?? 0,
            pendingTeachersAndInvites: (tPend.count ?? 0) + (invPend.count ?? 0),
            activeDepartments: deptRes.count ?? 0,
            activeCourses: coursesRes.count ?? 0,
            activeClasses: divRes.count ?? 0,
            totalSubjects: subRes.count ?? 0,
            todaySessions: conductedToday,
            pendingTodaySubmissions: Math.max(0, scheduledToday - conductedToday),
            todayAttendancePct: calcPct(attendedToday, todayMarks.length),
            pendingCorrections: corrRes.count ?? 0,
            pendingLeaves: leavesRes.count ?? 0,
            totalAssessedFines
          },
          trendData,
          logs: (logsRes.data ?? []).map((l) => ({ ...l, actor_role: l.actor_role ?? "system" }))
        };
      }
    });
    sendJson(res, 200, { ...data, cache: cacheStatus }, { "X-Cache": cacheStatus.toUpperCase() });
    return true;
  }
  if (subPath === "/teacher/overview") {
    if (session.role !== "teacher") {
      return sendJson(res, 403, { error: "Teacher privileges required." }), true;
    }
    let resolvedTeacherId = session.teacherId;
    if (resolvedTeacherId === void 0) {
      const { data: teacherRow } = await db.from("teachers").select("id").eq("profile_id", session.userId).eq("approval_status", "approved").eq("is_active", true).maybeSingle();
      resolvedTeacherId = teacherRow?.id ?? null;
    }
    if (!resolvedTeacherId) {
      return sendJson(res, 403, { error: "Verified active teacher record required." }), true;
    }
    const cacheKey = buildCacheKey(instId, "teacher", resolvedTeacherId, "overview");
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
      fenceKey,
      fetcher: async () => {
        const { data: rpcData, error: rpcErr } = await db.rpc("get_teacher_dashboard_overview", {
          p_teacher_id: resolvedTeacherId,
          p_today: today,
          p_dow: dow
        });
        if (!rpcErr && rpcData) {
          return { ok: true, source: "rpc", ...rpcData };
        }
        const [assignRes, ttRes, sessTodayRes, sessRecentRes, draftRes, corrRes] = await Promise.all([
          db.from("teacher_subject_assignments").select("*, subject:subjects(*), division:divisions(*, semester:semesters(*, course:courses(*)))").eq("teacher_id", resolvedTeacherId),
          db.from("timetable_entries").select("*, subject:subjects(*), division:divisions(*, semester:semesters(*, course:courses(*))), time_slot:time_slots(*)").eq("teacher_id", resolvedTeacherId).eq("day_of_week", dow),
          db.from("attendance_sessions").select("*").eq("teacher_id", resolvedTeacherId).eq("session_date", today),
          db.from("attendance_sessions").select("*, subject:subjects(code, name), division:divisions(name)").eq("teacher_id", resolvedTeacherId).order("session_date", { ascending: false }).limit(7),
          db.from("attendance_drafts").select("*, subject:subjects(code, name), division:divisions(name), time_slot:time_slots(label)").eq("teacher_id", resolvedTeacherId).order("updated_at", { ascending: false }),
          db.from("attendance_corrections").select("id", { count: "exact", head: true }).eq("teacher_id", resolvedTeacherId).in("approval_status", ["pending", "under_review"])
        ]);
        const sortedLectures = (ttRes.data ?? []).sort(
          (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
        );
        return {
          ok: true,
          source: "fallback",
          assignments: assignRes.data ?? [],
          todayLectures: sortedLectures,
          todaySessions: sessTodayRes.data ?? [],
          recentSessions: sessRecentRes.data ?? [],
          drafts: draftRes.data ?? [],
          pendingCorrections: corrRes.count ?? 0
        };
      }
    });
    sendJson(res, 200, { ...data, cache: cacheStatus }, { "X-Cache": cacheStatus.toUpperCase() });
    return true;
  }
  if (subPath === "/student/overview") {
    if (session.role !== "student") {
      return sendJson(res, 403, { error: "Student privileges required." }), true;
    }
    let studentRow = null;
    if (session.studentId !== void 0) {
      studentRow = session.studentId ? {
        id: session.studentId,
        division_id: session.studentDivisionId,
        academic_year_id: session.studentAcademicYearId,
        semester_id: session.studentSemesterId,
        course_id: session.studentCourseId
      } : null;
    } else {
      const { data: fetchedStudent } = await db.from("students").select("id, division_id, academic_year_id, semester_id, course_id").eq("profile_id", session.userId).eq("verification_status", "verified").eq("is_active", true).maybeSingle();
      studentRow = fetchedStudent;
    }
    if (!studentRow) {
      return sendJson(res, 403, { error: "Verified active student record required." }), true;
    }
    const cacheKey = buildCacheKey(instId, "student", studentRow.id, "overview");
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
      fenceKey,
      fetcher: async () => {
        const { data: rpcData, error: rpcErr } = await db.rpc("get_student_dashboard_overview", {
          p_student_id: studentRow.id,
          p_today: today,
          p_dow: dow
        });
        if (!rpcErr && rpcData) {
          return { ok: true, source: "rpc", ...rpcData };
        }
        const [statsRes, recRes, ttRes, calRes, annRes] = await Promise.all([
          db.rpc("get_student_subject_stats", { p_student_id: studentRow.id }),
          db.from("attendance_records").select(
            "id, session_id, student_id, status, remarks, marked_at, session:attendance_sessions(session_date, lecture_type, subject_id, subject:subjects(code, name), time_slot:time_slots(start_time, end_time), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name)))"
          ).eq("student_id", studentRow.id).order("marked_at", { ascending: false }).limit(200),
          db.from("timetable_entries").select("*, subject:subjects(id, code, name), time_slot:time_slots(*), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name))").eq("division_id", studentRow.division_id ?? "").eq("day_of_week", dow).neq("status", "cancelled"),
          db.from("academic_calendar").select("*").eq("academic_year_id", studentRow.academic_year_id ?? "").gte("event_date", today).order("event_date").limit(4),
          db.from("announcements").select("*").order("publish_at", { ascending: false }).limit(5)
        ]);
        const allRecs = recRes.data ?? [];
        const theoryList = allRecs.filter((r) => r.session?.lecture_type === "Theory" || r.session?.lecture_type === "Tutorial");
        const practicalList = allRecs.filter((r) => r.session?.lecture_type === "Practical");
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const announcements = (annRes.data ?? []).filter(
          (a) => (!a.expires_at || String(a.expires_at) > nowIso) && (a.target_scope === "all" || a.target_scope === "students" || a.target_division_id === studentRow.division_id || a.target_semester_id === studentRow.semester_id || a.target_course_id === studentRow.course_id)
        );
        const sortedLectures = (ttRes.data ?? []).sort(
          (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
        );
        return {
          ok: true,
          source: "fallback",
          subjectStats: statsRes.data ?? [],
          typeBreakdown: {
            theoryTotal: theoryList.length,
            theoryAttended: theoryList.filter((r) => ["present", "late", "approved_leave"].includes(r.status)).length,
            practicalTotal: practicalList.length,
            practicalAttended: practicalList.filter((r) => ["present", "late", "approved_leave"].includes(r.status)).length
          },
          todayLectures: sortedLectures,
          calendarEvents: calRes.data ?? [],
          announcements,
          recentRecords: allRecs.slice(0, 15),
          compactRecords: allRecs.map((r) => ({
            id: r.id,
            status: r.status,
            marked_at: r.marked_at,
            session: r.session ? { session_date: r.session.session_date, lecture_type: r.session.lecture_type } : null
          }))
        };
      }
    });
    sendJson(res, 200, { ...data, cache: cacheStatus }, { "X-Cache": cacheStatus.toUpperCase() });
    return true;
  }
  if (subPath === "/student/subjects") {
    if (session.role !== "student") {
      return sendJson(res, 403, { error: "Student privileges required." }), true;
    }
    let resolvedStudentId = session.studentId;
    if (resolvedStudentId === void 0) {
      const { data: studentRow } = await db.from("students").select("id").eq("profile_id", session.userId).eq("verification_status", "verified").eq("is_active", true).maybeSingle();
      resolvedStudentId = studentRow?.id ?? null;
    }
    if (!resolvedStudentId) {
      return sendJson(res, 403, { error: "Verified active student record required." }), true;
    }
    const cacheKey = buildCacheKey(instId, "student", resolvedStudentId, "subjects");
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.SUBJECT_ATTENDANCE,
      fenceKey,
      fetcher: async () => {
        const { data: statsData, error } = await db.rpc("get_student_subject_stats", {
          p_student_id: resolvedStudentId
        });
        if (error) throw new Error(error.message);
        return { ok: true, subjects: statsData ?? [] };
      }
    });
    sendJson(res, 200, { ...data, cache: cacheStatus }, { "X-Cache": cacheStatus.toUpperCase() });
    return true;
  }
  if (subPath === "/timetable") {
    let scopeKey = session.role;
    let scopeId = session.userId;
    let teacherId = null;
    let studentDivisionId = null;
    if (session.role === "teacher") {
      if (session.teacherId !== void 0) {
        teacherId = session.teacherId;
      } else {
        const { data: tRow } = await db.from("teachers").select("id").eq("profile_id", session.userId).maybeSingle();
        teacherId = tRow?.id ?? null;
      }
      if (!teacherId) return sendJson(res, 403, { error: "Teacher profile not found." }), true;
      scopeId = teacherId;
    } else if (session.role === "student") {
      if (session.studentDivisionId !== void 0) {
        studentDivisionId = session.studentDivisionId;
      } else {
        const { data: sRow } = await db.from("students").select("division_id").eq("profile_id", session.userId).maybeSingle();
        studentDivisionId = sRow?.division_id ?? null;
      }
      if (!studentDivisionId) return sendJson(res, 403, { error: "Student profile not found." }), true;
      scopeKey = "student_div";
      scopeId = studentDivisionId;
    } else if (session.role === "admin") {
      scopeKey = "admin";
      scopeId = "all";
    } else {
      return sendJson(res, 403, { error: "Unsupported role for timetable endpoint." }), true;
    }
    const ttEpoch = await getTimetableEpoch(instId);
    const cacheKey = buildCacheKey(instId, "timetable", `v${ttEpoch}`, scopeKey, scopeId);
    const todaySessKey = buildCacheKey(instId, "sessions", "today", today);
    const [{ data: cachedSchedule, cacheStatus }, { data: todaySessions }] = await Promise.all([
      redisCacheGetOrSet({
        key: cacheKey,
        ttlSeconds: CACHE_TTL.TIMETABLE,
        fetcher: async () => {
          const [tsRes, divRes, batchRes, subRes, tRes, entriesRes] = await Promise.all([
            db.from("time_slots").select("*").eq("is_active", true).order("sort_order"),
            db.from("divisions").select("*, semester:semesters(name, course:courses(code))").order("name"),
            db.from("batches").select("*").order("name"),
            db.from("subjects").select("*").order("code"),
            db.from("teachers").select("*, profile:profiles!teachers_profile_id_fkey(full_name)").eq("approval_status", "approved"),
            (() => {
              let q = db.from("timetable_entries").select(
                "*, batch:batches(id, name), subject:subjects(code, name), division:divisions(id, name, semester:semesters(id, course_id, academic_year_id, name, course:courses(code))), teacher:teachers!timetable_entries_teacher_id_fkey(id, profile:profiles!teachers_profile_id_fkey(full_name)), substitute_teacher:teachers!timetable_entries_substitute_teacher_id_fkey(id, profile:profiles!teachers_profile_id_fkey(full_name)), time_slot:time_slots(*)"
              );
              if (teacherId) {
                q = q.or(`teacher_id.eq.${teacherId},substitute_teacher_id.eq.${teacherId}`);
              } else if (studentDivisionId) {
                q = q.eq("division_id", studentDivisionId);
              }
              return q;
            })()
          ]);
          return {
            timeSlots: tsRes.data ?? [],
            divisions: divRes.data ?? [],
            batches: batchRes.data ?? [],
            subjects: subRes.data ?? [],
            teachers: tRes.data ?? [],
            entries: entriesRes.data ?? []
          };
        }
      }),
      redisCacheGetOrSet({
        key: todaySessKey,
        ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
        fenceKey,
        fetcher: async () => {
          const { data } = await db.from("attendance_sessions").select("*").eq("session_date", today);
          return data ?? [];
        }
      })
    ]);
    sendJson(
      res,
      200,
      {
        ok: true,
        cache: cacheStatus,
        ...cachedSchedule,
        todaySessions: todaySessions ?? []
      },
      { "X-Cache": cacheStatus.toUpperCase() }
    );
    return true;
  }
  if (subPath === "/notifications/unread") {
    const cacheKey = buildCacheKey(instId, "notif", "unread", session.userId);
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.NOTIFICATION_COUNT,
      fetcher: async () => {
        const { count } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", session.userId).eq("is_read", false);
        return { count: count ?? 0 };
      }
    });
    sendJson(res, 200, { ok: true, count: data.count, cache: cacheStatus }, { "X-Cache": cacheStatus.toUpperCase() });
    return true;
  }
  if (subPath === "/system-health") {
    if (session.role !== "admin") {
      return sendJson(res, 403, { error: "Administrator privileges required." }), true;
    }
    const dbStart = performance.now();
    const [redisHealth, dbHealthRes, activeSessRes, quota, settingsRes] = await Promise.all([
      pingRedisHealth(),
      db.from("institution_settings").select("id").limit(1).maybeSingle(),
      db.from("auth_sessions").select("id", { count: "exact", head: true }).is("revoked_at", null).gt("idle_expires_at", (/* @__PURE__ */ new Date()).toISOString()),
      getBrevoQuotaStats(),
      db.from("institution_settings").select("daily_email_budget").limit(1).maybeSingle()
    ]);
    const dbPingMs = Number((performance.now() - dbStart).toFixed(1));
    const apiPerf = getApiPerformanceSummary();
    const totalApiReqs = apiPerf.routes.reduce((s, r) => s + r.count, 0);
    const totalApiErrors = apiPerf.routes.reduce((s, r) => s + r.errorCount, 0);
    const dailyRedisLimitRef = 16666;
    const estCommandsToday = redisHealth.telemetry.commandsEstimated;
    const redisPct = Math.min(100, Number((estCommandsToday / dailyRedisLimitRef * 100).toFixed(1)));
    const brevoBudget = Number(settingsRes.data?.daily_email_budget ?? quota.budget ?? 300);
    const sentToday = quota.attemptedToday;
    const brevoPct = brevoBudget > 0 ? Math.min(100, Number((sentToday / brevoBudget * 100).toFixed(1))) : 0;
    const warnings = [];
    const addThresholdWarning = (source, pct, current, limit) => {
      if (pct >= 95) {
        warnings.push({ level: "critical", source, message: `${source} at ${pct}% (${current}/${limit}) \u2014 exceeds 95% critical threshold.` });
      } else if (pct >= 85) {
        warnings.push({ level: "warning", source, message: `${source} at ${pct}% (${current}/${limit}) \u2014 exceeds 85% high threshold.` });
      } else if (pct >= 70) {
        warnings.push({ level: "warning", source, message: `${source} at ${pct}% (${current}/${limit}) \u2014 exceeds 70% advisory threshold.` });
      }
    };
    addThresholdWarning("Brevo Daily Email Quota", brevoPct, sentToday, brevoBudget);
    addThresholdWarning("Redis Instance Command Counter", redisPct, estCommandsToday, dailyRedisLimitRef);
    if (!redisHealth.configured || !redisHealth.connected) {
      warnings.push({
        level: "warning",
        source: "Upstash Redis",
        message: "Redis unavailable or circuit open \u2014 falling back safely to PostgreSQL direct queries."
      });
    }
    if (dbHealthRes.error) {
      warnings.push({
        level: "critical",
        source: "Supabase PostgreSQL",
        message: `Database connectivity error: ${dbHealthRes.error.message}`
      });
    }
    sendJson(res, 200, {
      ok: true,
      checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
      redis: {
        ...redisHealth,
        dailyReferenceLimit: dailyRedisLimitRef,
        usagePct: redisPct
      },
      database: {
        connected: !dbHealthRes.error,
        latencyMs: dbPingMs,
        error: dbHealthRes.error?.message ?? null
      },
      sessions: {
        activeCount: activeSessRes.count ?? 0
      },
      brevo: {
        ...quota,
        sentToday,
        dailyBudget: brevoBudget,
        usagePct: brevoPct
      },
      api: {
        ...apiPerf,
        totalRequests: totalApiReqs,
        failedRequests: totalApiErrors,
        failureRatePct: totalApiReqs > 0 ? Number((totalApiErrors / totalApiReqs * 100).toFixed(2)) : 0
      },
      warnings
    });
    return true;
  }
  if (subPath === "/perf") {
    if (session.role !== "admin") {
      return sendJson(res, 403, { error: "Administrator privileges required." }), true;
    }
    sendJson(res, 200, { ok: true, ...getApiPerformanceSummary() });
    return true;
  }
  return false;
}

// server/routes/dataRoutes.ts
var PUBLIC_READ_TABLES = /* @__PURE__ */ new Set([
  "departments",
  "courses",
  "academic_years",
  "semesters",
  "divisions",
  "institution_settings"
]);
var ACTIVE_READ_TABLES = /* @__PURE__ */ new Set([
  "subjects",
  "time_slots",
  "academic_calendar",
  "batches",
  "teachers",
  "timetable_entries",
  "announcements"
]);
async function handleDataRoute(subPath, req, res) {
  if (subPath !== "/query" || req.method !== "POST") {
    return false;
  }
  const body = await readJsonBody(req, 256e3);
  const table = String(body.table ?? "");
  const operation = String(body.operation ?? "select");
  const selectCols = String(body.select ?? "*");
  const filters = Array.isArray(body.filters) ? body.filters : [];
  const orders = Array.isArray(body.orders) ? body.orders : [];
  const limitNum = typeof body.limit === "number" ? Math.min(1e3, Math.max(1, body.limit)) : null;
  const payload = body.payload;
  const db = getServerDb();
  if (operation === "select" && PUBLIC_READ_TABLES.has(table)) {
    let q = db.from(table).select(selectCols);
    for (const f of filters) {
      if (f.op === "eq") q = q.eq(f.col, f.val);
    }
    for (const o of orders) {
      q = q.order(o.col, { ascending: o.ascending !== false });
    }
    if (limitNum) q = q.limit(limitNum);
    const { data, error } = await q;
    return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
  }
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== "active") {
    return sendJson(res, 403, { error: "Active authenticated account required." }), true;
  }
  if (operation !== "select" && !verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: "Invalid or missing CSRF header." }), true;
  }
  if (operation === "select" && ACTIVE_READ_TABLES.has(table)) {
    let q = db.from(table).select(selectCols);
    for (const f of filters) {
      if (f.op === "eq") q = q.eq(f.col, f.val);
      if (f.op === "in" && Array.isArray(f.val)) q = q.in(f.col, f.val);
    }
    for (const o of orders) {
      q = q.order(o.col, { ascending: o.ascending !== false });
    }
    if (limitNum) q = q.limit(limitNum);
    const { data, error } = await q;
    return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
  }
  if (table === "profiles" && operation === "update" && payload && !Array.isArray(payload)) {
    const allowedPatch = {};
    for (const key of ["full_name", "phone", "avatar_url", "notification_preferences", "login_email_verification_enabled"]) {
      if (key in payload) allowedPatch[key] = payload[key];
    }
    const { data, error } = await db.from("profiles").update(allowedPatch).eq("id", session.userId).select("*").single();
    return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
  }
  if (table === "notifications") {
    if (operation === "select") {
      const { data, error } = await db.from("notifications").select("*").eq("user_id", session.userId).order("created_at", { ascending: false }).limit(50);
      return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
    }
    if (operation === "update" && payload && !Array.isArray(payload)) {
      const { data, error } = await db.from("notifications").update({ is_read: Boolean(payload.is_read ?? true) }).eq("user_id", session.userId).select("*");
      return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
    }
  }
  if (session.role === "student") {
    const { data: st } = await db.from("students").select("id").eq("profile_id", session.userId).eq("verification_status", "verified").eq("is_active", true).maybeSingle();
    if (!st) return sendJson(res, 403, { error: "Verified student profile required." }), true;
    if (table === "rpc:get_student_subject_stats") {
      const { data, error } = await db.rpc("get_student_subject_stats", { p_student_id: st.id });
      return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
    }
    if (operation === "select" && ["attendance_records", "leave_applications", "attendance_corrections", "student_enrollments", "fine_assessments"].includes(table)) {
      const { data, error } = await db.from(table).select(selectCols).eq("student_id", st.id).limit(limitNum ?? 200);
      return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
    }
    return sendJson(res, 403, { error: "Unauthorized operation for student role." }), true;
  }
  return sendJson(res, 403, { error: "Operation requires specialized authorized endpoint." }), true;
}

// server/services/rpcBridge.ts
import crypto5 from "node:crypto";
function sendRpcError(res, status, message, code = "P0001") {
  sendJson(res, status, { message, error: message, code });
  return true;
}
async function handleGatewayRpc(rpcName, payload, session, res) {
  const db = getServerDb();
  if (rpcName === "submit_attendance_atomic") {
    const pSubjectId = String(payload.p_subject_id ?? "");
    const pDivisionId = String(payload.p_division_id ?? "");
    const pAcademicYearId = String(payload.p_academic_year_id ?? "");
    const pSemesterId = String(payload.p_semester_id ?? "");
    const pSessionDate = String(payload.p_session_date ?? "");
    const pTimeSlotId = String(payload.p_time_slot_id ?? "");
    const pLectureType = String(payload.p_lecture_type ?? "Theory");
    const pTopicCovered = payload.p_topic_covered ? String(payload.p_topic_covered).trim() : null;
    const pBatchId = payload.p_batch_id ? String(payload.p_batch_id) : null;
    const pRecords = Array.isArray(payload.p_records) ? payload.p_records : [];
    if (!pSubjectId || !pDivisionId || !pAcademicYearId || !pSemesterId || !pSessionDate || !pTimeSlotId) {
      return sendRpcError(res, 400, "Missing required session details.");
    }
    if (pRecords.length === 0) {
      return sendRpcError(res, 400, "Attendance records cannot be empty");
    }
    let teacherId = null;
    if (session.role === "teacher") {
      const { data: tRow } = await db.from("teachers").select("id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
      if (!tRow || tRow.approval_status !== "approved" || !tRow.is_active) {
        return sendRpcError(res, 403, "Only approved active teachers can submit attendance");
      }
      teacherId = tRow.id;
      const { data: assign } = await db.from("teacher_subject_assignments").select("id").eq("teacher_id", teacherId).eq("subject_id", pSubjectId).eq("division_id", pDivisionId).eq("academic_year_id", pAcademicYearId).eq("semester_id", pSemesterId).maybeSingle();
      if (!assign) {
        return sendRpcError(res, 403, "You are not assigned to this subject and division");
      }
    } else if (session.role !== "admin") {
      return sendRpcError(res, 403, "Only approved active teachers can submit attendance");
    } else {
      const { data: tRow } = await db.from("teacher_subject_assignments").select("teacher_id").eq("subject_id", pSubjectId).eq("division_id", pDivisionId).limit(1).maybeSingle();
      teacherId = tRow?.teacher_id ?? null;
      if (!teacherId) {
        return sendRpcError(res, 400, "No teacher assignment found for target subject and division");
      }
    }
    const studentIds = pRecords.map((r) => String(r.student_id ?? "")).filter(Boolean);
    const { data: approvedLeaves } = await db.from("leave_applications").select("student_id").in("student_id", studentIds).eq("status", "approved").lte("start_date", pSessionDate).gte("end_date", pSessionDate);
    const approvedLeaveSet = new Set((approvedLeaves ?? []).map((l) => l.student_id));
    for (const r of pRecords) {
      const st = String(r.status ?? "");
      if (!["present", "absent", "late", "approved_leave"].includes(st)) {
        return sendRpcError(res, 400, `Invalid attendance status: ${st}`);
      }
    }
    const { data: sessRow, error: sessErr } = await db.from("attendance_sessions").insert({
      teacher_id: teacherId,
      subject_id: pSubjectId,
      division_id: pDivisionId,
      batch_id: pBatchId || null,
      academic_year_id: pAcademicYearId,
      semester_id: pSemesterId,
      session_date: pSessionDate,
      time_slot_id: pTimeSlotId,
      lecture_type: pLectureType,
      topic_covered: pTopicCovered || null,
      submission_status: "submitted"
    }).select("id").single();
    if (sessErr || !sessRow) {
      const code = sessErr?.code === "23505" ? "23505" : "P0001";
      return sendRpcError(res, code === "23505" ? 409 : 400, sessErr?.message ?? "Failed to create attendance session.", code);
    }
    const insertRows = pRecords.map((r) => {
      const sid = String(r.student_id);
      const hasApprovedLeave = approvedLeaveSet.has(sid);
      const rawStatus = String(r.status);
      const rawRemark = r.remarks ? String(r.remarks).trim() : null;
      return {
        session_id: sessRow.id,
        student_id: sid,
        status: hasApprovedLeave ? "approved_leave" : rawStatus,
        remarks: hasApprovedLeave ? rawRemark || "Auto-marked from approved leave" : rawRemark
      };
    });
    const { error: recErr } = await db.from("attendance_records").insert(insertRows);
    if (recErr) {
      await db.from("attendance_sessions").delete().eq("id", sessRow.id);
      return sendRpcError(res, recErr.code === "23505" ? 409 : 400, recErr.message, recErr.code ?? "P0001");
    }
    const [subRes, stuRes] = await Promise.all([
      db.from("subjects").select("name").eq("id", pSubjectId).maybeSingle(),
      db.from("students").select("id, profile_id").in("id", studentIds),
      teacherId ? db.from("attendance_drafts").delete().eq("teacher_id", teacherId).eq("subject_id", pSubjectId).eq("division_id", pDivisionId).eq("session_date", pSessionDate).eq("time_slot_id", pTimeSlotId) : Promise.resolve()
    ]);
    const subjectName = subRes.data?.name ?? "Subject";
    const stuProfileMap = new Map((stuRes.data ?? []).map((s) => [s.id, s.profile_id]));
    const notifRows = insertRows.filter((r) => Boolean(stuProfileMap.get(r.student_id))).map((r) => ({
      user_id: stuProfileMap.get(r.student_id),
      title: r.status === "absent" ? `Marked Absent \u2014 ${subjectName}` : `Attendance Recorded \u2014 ${subjectName}`,
      message: `Your attendance on ${pSessionDate} was marked as ${r.status.replace("_", " ").toUpperCase()}.`,
      category: r.status === "absent" ? "shortage" : "attendance",
      link: "/student/history"
    }));
    await Promise.all([
      notifRows.length > 0 ? db.from("notifications").insert(notifRows) : Promise.resolve(),
      db.from("activity_logs").insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: "ATTENDANCE_SUBMITTED",
        entity_type: "attendance_session",
        entity_id: sessRow.id,
        metadata: { subject_id: pSubjectId, division_id: pDivisionId, batch_id: pBatchId, session_date: pSessionDate }
      }),
      invalidateAttendanceMutationCaches({ studentIds, teacherId }),
      ...notifRows.map((n) => invalidateNotificationUnreadCache(n.user_id))
    ]);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(sessRow.id));
    return true;
  }
  if (rpcName === "update_session_attendance_within_window") {
    const pRecordId = String(payload.p_record_id ?? "");
    const pNewStatus = String(payload.p_new_status ?? "");
    const pReason = String(payload.p_reason ?? "").trim();
    if (pReason.length < 5) return sendRpcError(res, 400, "Modification reason must be at least 5 characters");
    if (!["present", "absent", "late", "approved_leave"].includes(pNewStatus)) {
      return sendRpcError(res, 400, "Invalid status");
    }
    const { data: rec } = await db.from("attendance_records").select("*").eq("id", pRecordId).maybeSingle();
    if (!rec) return sendRpcError(res, 404, "Record not found");
    const { data: sess } = await db.from("attendance_sessions").select("*").eq("id", rec.session_id).maybeSingle();
    if (!sess) return sendRpcError(res, 404, "Session not found");
    let teacherId = null;
    if (session.role === "teacher") {
      const { data: tRow } = await db.from("teachers").select("id").eq("profile_id", session.userId).maybeSingle();
      teacherId = tRow?.id ?? null;
      if (!teacherId || sess.teacher_id !== teacherId) {
        return sendRpcError(res, 403, "You can only edit your own session records");
      }
      if (sess.submission_status === "locked") {
        return sendRpcError(res, 403, "Session is locked; submit a correction request instead");
      }
      const { data: setRow } = await db.from("institution_settings").select("attendance_edit_window_minutes").limit(1).maybeSingle();
      const windowMins = Number(setRow?.attendance_edit_window_minutes ?? 60);
      if (Date.now() > new Date(sess.submitted_at).getTime() + windowMins * 6e4) {
        return sendRpcError(res, 403, `Direct edit window (${windowMins} minutes) has expired; submit a correction request instead`);
      }
    } else if (session.role !== "admin") {
      return sendRpcError(res, 403, "Unauthorized");
    }
    if (rec.status === pNewStatus) {
      res.statusCode = 204;
      res.end();
      return true;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await Promise.all([
      db.from("attendance_records").update({ status: pNewStatus, updated_at: nowIso }).eq("id", rec.id),
      db.from("attendance_sessions").update({ last_edited_at: nowIso, last_edited_by: session.userId }).eq("id", sess.id),
      db.from("attendance_corrections").insert({
        record_id: rec.id,
        session_id: sess.id,
        student_id: rec.student_id,
        teacher_id: sess.teacher_id,
        requested_by: session.userId,
        original_status: rec.status,
        updated_status: pNewStatus,
        reason: pReason,
        approval_status: "approved",
        reviewed_by: session.userId,
        reviewed_at: nowIso,
        review_notes: "Edited within allowed window"
      }),
      db.from("activity_logs").insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: "ATTENDANCE_EDITED_IN_WINDOW",
        entity_type: "attendance_record",
        entity_id: rec.id,
        metadata: { old_status: rec.status, new_status: pNewStatus, reason: pReason }
      }),
      invalidateAttendanceMutationCaches({ studentIds: [rec.student_id], teacherId: sess.teacher_id })
    ]);
    res.statusCode = 204;
    res.end();
    return true;
  }
  if (rpcName === "submit_teacher_correction") {
    const pRecordId = String(payload.p_record_id ?? "");
    const pUpdatedStatus = String(payload.p_updated_status ?? "");
    const pReason = String(payload.p_reason ?? "").trim();
    if (pReason.length < 5) return sendRpcError(res, 400, "Correction reason must be at least 5 characters");
    if (!["present", "absent", "late", "approved_leave"].includes(pUpdatedStatus)) {
      return sendRpcError(res, 400, "Invalid status");
    }
    const { data: rec } = await db.from("attendance_records").select("*").eq("id", pRecordId).maybeSingle();
    if (!rec) return sendRpcError(res, 404, "Attendance record not found");
    const { data: sess } = await db.from("attendance_sessions").select("*").eq("id", rec.session_id).maybeSingle();
    if (!sess) return sendRpcError(res, 404, "Session not found");
    if (session.role === "teacher") {
      const { data: tRow } = await db.from("teachers").select("id").eq("profile_id", session.userId).maybeSingle();
      if (!tRow || sess.teacher_id !== tRow.id) {
        return sendRpcError(res, 403, "You can only request corrections for your own sessions");
      }
    } else if (session.role !== "admin") {
      return sendRpcError(res, 403, "Only approved teachers can modify or request corrections");
    }
    if (rec.status === pUpdatedStatus) {
      return sendRpcError(res, 400, "Updated status must differ from original status");
    }
    const { data: setRow } = await db.from("institution_settings").select("require_correction_approval").limit(1).maybeSingle();
    const requireApproval = setRow?.require_correction_approval ?? true;
    const autoApproved = !requireApproval || session.role === "admin";
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const { data: corrRow, error: corrErr } = await db.from("attendance_corrections").insert({
      record_id: rec.id,
      session_id: rec.session_id,
      student_id: rec.student_id,
      teacher_id: sess.teacher_id,
      requested_by: session.userId,
      original_status: rec.status,
      updated_status: pUpdatedStatus,
      reason: pReason,
      approval_status: autoApproved ? "approved" : "pending",
      reviewed_by: autoApproved ? session.userId : null,
      reviewed_at: autoApproved ? nowIso : null
    }).select("id").single();
    if (corrErr || !corrRow) {
      return sendRpcError(res, 400, corrErr?.message ?? "Failed to submit correction.");
    }
    if (autoApproved) {
      const { data: stRow } = await db.from("students").select("profile_id").eq("id", rec.student_id).maybeSingle();
      await Promise.all([
        db.from("attendance_records").update({ status: pUpdatedStatus, updated_at: nowIso }).eq("id", rec.id),
        stRow?.profile_id ? db.from("notifications").insert({
          user_id: stRow.profile_id,
          title: "Attendance Updated",
          message: `Attendance changed from ${rec.status.toUpperCase()} to ${pUpdatedStatus.toUpperCase()} (${pReason}).`,
          category: "correction",
          link: "/student/history"
        }) : Promise.resolve(),
        invalidateAttendanceMutationCaches({ studentIds: [rec.student_id], teacherId: sess.teacher_id }),
        stRow?.profile_id ? invalidateNotificationUnreadCache(stRow.profile_id) : Promise.resolve()
      ]);
    } else {
      const { data: admins } = await db.from("profiles").select("id").eq("role", "admin").eq("status", "active");
      if (admins && admins.length > 0) {
        await db.from("notifications").insert(
          admins.map((a) => ({
            user_id: a.id,
            title: "Attendance Correction Approval Required",
            message: `A teacher requested changing attendance from ${rec.status.toUpperCase()} to ${pUpdatedStatus.toUpperCase()}.`,
            category: "correction",
            link: "/admin/corrections"
          }))
        );
      }
      await invalidateAttendanceMutationCaches({ studentIds: [], teacherId: sess.teacher_id });
    }
    await db.from("activity_logs").insert({
      actor_id: session.userId,
      actor_role: session.role,
      action: "CORRECTION_SUBMITTED",
      entity_type: "attendance_correction",
      entity_id: corrRow.id,
      metadata: { original: rec.status, updated: pUpdatedStatus, auto_approved: autoApproved }
    });
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(corrRow.id));
    return true;
  }
  if (rpcName === "review_attendance_correction") {
    if (!["admin", "teacher", "hod"].includes(session.role)) {
      return sendRpcError(res, 403, "Unauthorized to review correction requests");
    }
    const pCorrectionId = String(payload.p_correction_id ?? "");
    const pDecision = String(payload.p_decision ?? "");
    const pReviewNotes = payload.p_review_notes ? String(payload.p_review_notes).trim() : null;
    if (!["approved", "rejected"].includes(pDecision)) {
      return sendRpcError(res, 400, "Invalid decision");
    }
    const { data: corr } = await db.from("attendance_corrections").select("*").eq("id", pCorrectionId).maybeSingle();
    if (!corr) return sendRpcError(res, 404, "Correction request not found");
    if (corr.approval_status !== "pending") {
      return sendRpcError(res, 400, "Correction request has already been reviewed");
    }
    if (session.role === "teacher") {
      const { data: tRow } = await db.from("teachers").select("id").eq("profile_id", session.userId).maybeSingle();
      if (!tRow || corr.teacher_id !== tRow.id) {
        return sendRpcError(res, 403, "Only administrators or the owning teacher can review this correction request");
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await db.from("attendance_corrections").update({
      approval_status: pDecision,
      reviewed_by: session.userId,
      reviewed_at: nowIso,
      review_notes: pReviewNotes || null
    }).eq("id", pCorrectionId);
    if (pDecision === "approved") {
      await db.from("attendance_records").update({ status: corr.updated_status, updated_at: nowIso }).eq("id", corr.record_id);
    }
    const { data: stRow } = await db.from("students").select("profile_id").eq("id", corr.student_id).maybeSingle();
    await Promise.all([
      stRow?.profile_id ? db.from("notifications").insert({
        user_id: stRow.profile_id,
        title: `Attendance Correction ${pDecision === "approved" ? "Approved" : "Rejected"}`,
        message: `Your correction request (${String(corr.original_status).toUpperCase()} -> ${String(corr.updated_status).toUpperCase()}) was ${pDecision}.`,
        category: "correction",
        link: "/student/corrections"
      }) : Promise.resolve(),
      db.from("activity_logs").insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: `CORRECTION_${pDecision.toUpperCase()}`,
        entity_type: "attendance_correction",
        entity_id: pCorrectionId,
        metadata: { record_id: corr.record_id, new_status: corr.updated_status }
      }),
      invalidateAttendanceMutationCaches({ studentIds: [corr.student_id], teacherId: corr.teacher_id }),
      stRow?.profile_id ? invalidateNotificationUnreadCache(stRow.profile_id) : Promise.resolve()
    ]);
    res.statusCode = 204;
    res.end();
    return true;
  }
  if (rpcName === "review_leave_application") {
    if (!["admin", "hod", "teacher"].includes(session.role)) {
      return sendRpcError(res, 403, "Unauthorized to review leave requests");
    }
    const pLeaveId = String(payload.p_leave_id ?? "");
    const pDecision = String(payload.p_decision ?? "");
    const pRemarks = payload.p_remarks ? String(payload.p_remarks).trim() : null;
    if (!["under_review", "approved", "rejected"].includes(pDecision)) {
      return sendRpcError(res, 400, "Invalid decision");
    }
    const { data: leave } = await db.from("leave_applications").select("*").eq("id", pLeaveId).maybeSingle();
    if (!leave) return sendRpcError(res, 404, "Leave application not found");
    const startMs = (/* @__PURE__ */ new Date(`${leave.start_date}T00:00:00Z`)).getTime();
    const endMs = (/* @__PURE__ */ new Date(`${leave.end_date}T00:00:00Z`)).getTime();
    const durationDays = Math.max(1, Math.round((endMs - startMs) / 864e5) + 1);
    const requiresHod = durationDays > 5;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    let finalStatus = pDecision;
    if (session.role === "teacher" && pDecision === "approved" && requiresHod && leave.status !== "awaiting_hod") {
      finalStatus = "awaiting_hod";
    }
    const patch = {
      status: finalStatus,
      reviewed_by: session.userId,
      reviewer_remarks: pRemarks || null,
      reviewed_at: nowIso
    };
    if (session.role === "teacher") {
      patch.teacher_reviewed_by = session.userId;
      patch.teacher_remarks = pRemarks || null;
      patch.teacher_reviewed_at = nowIso;
    } else if (session.role === "hod" || session.role === "admin") {
      patch.hod_reviewed_by = session.userId;
      patch.hod_remarks = pRemarks || null;
      patch.hod_reviewed_at = nowIso;
    }
    await db.from("leave_applications").update(patch).eq("id", pLeaveId);
    let updatedCount = 0;
    if (finalStatus === "approved") {
      const { data: sessInRange } = await db.from("attendance_sessions").select("id").gte("session_date", leave.start_date).lte("session_date", leave.end_date);
      const sessIds = (sessInRange ?? []).map((s) => s.id);
      if (sessIds.length > 0) {
        const { data: updatedRows } = await db.from("attendance_records").update({ status: "approved_leave", updated_at: nowIso }).eq("student_id", leave.student_id).in("session_id", sessIds).neq("status", "approved_leave").select("id");
        updatedCount = (updatedRows ?? []).length;
      }
    }
    const { data: stRow } = await db.from("students").select("profile_id").eq("id", leave.student_id).maybeSingle();
    await Promise.all([
      stRow?.profile_id ? db.from("notifications").insert({
        user_id: stRow.profile_id,
        title: `Leave Request ${finalStatus.replace("_", " ").toUpperCase()}`,
        message: finalStatus === "approved" && updatedCount > 0 ? `Your leave (${leave.start_date} to ${leave.end_date}) was approved and ${updatedCount} recorded lecture(s) were automatically marked Approved Leave.` : `Your leave (${leave.start_date} to ${leave.end_date}) is now ${finalStatus.replace("_", " ")}.`,
        category: "system",
        link: "/student/leaves"
      }) : Promise.resolve(),
      db.from("activity_logs").insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: `LEAVE_${finalStatus.toUpperCase()}`,
        entity_type: "leave_application",
        entity_id: pLeaveId,
        metadata: { student_id: leave.student_id, auto_updated_records: updatedCount }
      }),
      invalidateAttendanceMutationCaches({ studentIds: [leave.student_id], teacherId: null }),
      stRow?.profile_id ? invalidateNotificationUnreadCache(stRow.profile_id) : Promise.resolve()
    ]);
    res.statusCode = 204;
    res.end();
    return true;
  }
  if (rpcName === "student_qr_checkin") {
    if (session.role !== "student") {
      return sendRpcError(res, 403, "Only verified active students can check in via QR");
    }
    let rawCode = String(payload.p_token_or_pin ?? "").trim();
    if (rawCode.includes("token=")) {
      try {
        const parsedUrl = new URL(rawCode.startsWith("http") ? rawCode : `https://attendify.local/?${rawCode.split("?").pop()}`);
        rawCode = parsedUrl.searchParams.get("token") ?? rawCode;
      } catch {
        const match = rawCode.match(/[?&]?token=([^&#\s]+)/i);
        if (match?.[1]) rawCode = decodeURIComponent(match[1]);
      }
    }
    const cleanCode = rawCode.replace(/[^a-zA-Z0-9_-]/g, "").trim();
    if (!cleanCode) {
      return sendRpcError(res, 400, "Enter a valid 6-digit PIN or QR token");
    }
    const { data: setRow } = await db.from("institution_settings").select("enable_qr_attendance").limit(1).maybeSingle();
    if (setRow?.enable_qr_attendance === false) {
      return sendRpcError(res, 403, "QR attendance check-in is disabled by your institution");
    }
    const { data: st } = await db.from("students").select("id, division_id, batch_id").eq("profile_id", session.userId).eq("verification_status", "verified").eq("is_active", true).maybeSingle();
    if (!st) return sendRpcError(res, 403, "Only verified active students can check in via QR");
    const { data: qr } = await db.from("qr_attendance_tokens").select("*, subject:subjects(code, name)").or(`token_code.eq.${cleanCode},short_pin.eq.${cleanCode}`).eq("is_active", true).is("finalized_session_id", null).gt("expires_at", (/* @__PURE__ */ new Date()).toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!qr) return sendRpcError(res, 400, "QR code or PIN is invalid or has expired");
    if (qr.division_id !== st.division_id) {
      return sendRpcError(res, 403, "You are not enrolled in the target division for this lecture");
    }
    if (qr.batch_id && st.batch_id !== qr.batch_id) {
      return sendRpcError(res, 403, "You are not assigned to the target practical batch for this lecture");
    }
    const { error: chkErr } = await db.from("qr_checkins").insert({ qr_token_id: qr.id, student_id: st.id });
    if (chkErr) {
      return sendRpcError(
        res,
        chkErr.code === "23505" ? 409 : 400,
        chkErr.code === "23505" ? "You have already checked in for this lecture session" : chkErr.message
      );
    }
    const sub = qr.subject;
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        ok: true,
        qr_token_id: qr.id,
        subject_id: qr.subject_id,
        subject_code: sub?.code ?? null,
        subject_name: sub?.name ?? null,
        session_date: qr.session_date
      })
    );
    return true;
  }
  if (rpcName === "record_fine_payment") {
    if (session.role !== "admin") {
      return sendRpcError(res, 403, "Only administrators can record fine payments");
    }
    const pAssessmentId = String(payload.p_assessment_id ?? "");
    const pAmount = Number(payload.p_amount ?? 0);
    const pMethod = String(payload.p_method ?? "cash");
    const pNotes = payload.p_notes ? String(payload.p_notes).trim() : null;
    const { data: assess } = await db.from("fine_assessments").select("*").eq("id", pAssessmentId).maybeSingle();
    if (!assess) return sendRpcError(res, 404, "Fine assessment not found");
    const due = Math.max(0, Number(assess.assessed_amount) - Number(assess.waived_amount) - Number(assess.paid_amount));
    if (!(pAmount > 0 && pAmount <= due)) {
      return sendRpcError(res, 400, `Payment amount must be between 0.01 and outstanding balance (${due})`);
    }
    const ymd = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10).replace(/-/g, "");
    const receipt = `RCPT-${ymd}-${crypto5.randomBytes(3).toString("hex").toUpperCase()}`;
    const { data: payRow, error: payErr } = await db.from("fine_payments").insert({
      assessment_id: pAssessmentId,
      student_id: assess.student_id,
      amount: pAmount,
      payment_method: pMethod,
      receipt_number: receipt,
      recorded_by: session.userId,
      notes: pNotes || null
    }).select("id").single();
    if (payErr || !payRow) return sendRpcError(res, 400, payErr?.message ?? "Failed to record payment");
    const newPaid = Number(assess.paid_amount) + pAmount;
    const newStatus = Number(assess.assessed_amount) - Number(assess.waived_amount) - newPaid <= 0 ? "paid" : "partially_paid";
    await db.from("fine_assessments").update({ paid_amount: newPaid, status: newStatus }).eq("id", pAssessmentId);
    const { data: stRow } = await db.from("students").select("profile_id").eq("id", assess.student_id).maybeSingle();
    await Promise.all([
      stRow?.profile_id ? db.from("notifications").insert({
        user_id: stRow.profile_id,
        title: "Fine Payment Recorded",
        message: `Payment of INR ${pAmount} recorded (Receipt ${receipt}).`,
        category: "system",
        link: "/student/fines"
      }) : Promise.resolve(),
      invalidateAttendanceMutationCaches({ studentIds: [assess.student_id], teacherId: null })
    ]);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(payRow.id));
    return true;
  }
  return null;
}

// server/routes/dbGateway.ts
var HARD_BLOCKED_TABLES = /* @__PURE__ */ new Set([
  "auth_credentials",
  "auth_sessions",
  "otp_challenges",
  "mfa_totp_factors",
  "mfa_recovery_codes",
  "auth_rate_limits"
]);
var PUBLIC_GET_TABLES = /* @__PURE__ */ new Set([
  "departments",
  "courses",
  "academic_years",
  "semesters",
  "divisions",
  "institution_settings"
]);
var STUDENT_OWNED_TABLES = /* @__PURE__ */ new Set([
  "attendance_records",
  "student_enrollments",
  "fine_assessments",
  "fine_payments",
  "leave_applications",
  "attendance_corrections",
  "qr_checkins"
]);
async function handleRestGateway(req, res) {
  if (req.method !== "POST") {
    return false;
  }
  const cfg = getServerConfig();
  if (!cfg.supabaseUrl || !cfg.supabaseSecretKey) {
    return sendJson(res, 503, { error: "Database configuration missing on server." }), true;
  }
  const body = await readJsonBody(req, 512e3);
  const method = String(body.method ?? "GET").toUpperCase();
  const pathAndQuery = String(body.pathAndQuery ?? "");
  const preferHeader = typeof body.prefer === "string" ? body.prefer : void 0;
  const payload = body.payload;
  if (!pathAndQuery.startsWith("/rest/v1/")) {
    return sendJson(res, 400, { error: "Invalid REST path" }), true;
  }
  const parsedUrl = new URL(pathAndQuery, "http://localhost");
  const relPath = parsedUrl.pathname.replace(/^\/rest\/v1\//, "");
  const isRpc = relPath.startsWith("rpc/");
  const targetName = isRpc ? relPath.slice(4) : relPath.split("/")[0];
  if (HARD_BLOCKED_TABLES.has(targetName)) {
    return sendJson(res, 403, { error: "Direct access to protected security tables is prohibited." }), true;
  }
  if (!isRpc && method === "GET" && PUBLIC_GET_TABLES.has(targetName)) {
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
  }
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== "active") {
    return sendJson(res, 401, { error: "Active authenticated session required." }), true;
  }
  if (method !== "GET" && !verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: "Invalid or missing CSRF header." }), true;
  }
  const db = getServerDb();
  if (method !== "GET" && ["security_audit_logs", "email_delivery_logs", "notification_outbox"].includes(targetName)) {
    return sendJson(res, 403, { error: "Audit logs are immutable." }), true;
  }
  if (session.role === "admin" && session.hasVerifiedMfa && session.aalLevel !== "aal2") {
    return sendJson(res, 403, { error: "Administrator MFA (AAL2) step-up required." }), true;
  }
  if (isRpc) {
    const rpcHandled = await handleGatewayRpc(
      targetName,
      payload && typeof payload === "object" ? payload : {},
      session,
      res
    );
    if (rpcHandled) return true;
  }
  if (session.role === "admin") {
    if (targetName === "institution_settings" && method !== "GET") {
      invalidateInstitutionSettingsCache();
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res, {
      targetName,
      userId: session.userId
    });
  }
  if (session.role === "student") {
    const { data: st } = await db.from("students").select("id").eq("profile_id", session.userId).eq("verification_status", "verified").eq("is_active", true).maybeSingle();
    if (!st) {
      return sendJson(res, 403, { error: "Verified active student record required." }), true;
    }
    if (isRpc) {
      if (targetName === "get_student_subject_stats" && payload && typeof payload === "object") {
        const safePayload = { ...payload, p_student_id: st.id };
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safePayload, preferHeader, res);
      }
      if (["student_qr_checkin"].includes(targetName)) {
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res, {
          targetName,
          userId: session.userId,
          studentId: st.id
        });
      }
      return sendJson(res, 403, { error: "Unauthorized RPC for student role." }), true;
    }
    if (method === "GET") {
      if (targetName === "students") {
        parsedUrl.searchParams.set("id", `eq.${st.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (STUDENT_OWNED_TABLES.has(targetName)) {
        parsedUrl.searchParams.set("student_id", `eq.${st.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (targetName === "notifications" || targetName === "login_history" || targetName === "trusted_devices") {
        parsedUrl.searchParams.set("user_id", `eq.${session.userId}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (["subjects", "time_slots", "timetable_entries", "academic_calendar", "batches", "teachers", "announcements", "attendance_sessions", "fine_policies"].includes(targetName)) {
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
      }
      return sendJson(res, 403, { error: "Access denied for student role." }), true;
    }
    if (["leave_applications", "attendance_corrections"].includes(targetName) && method === "POST") {
      const safeBody = Array.isArray(payload) ? payload.map((row) => ({ ...row, student_id: st.id })) : { ...payload, student_id: st.id };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safeBody, preferHeader, res, {
        targetName,
        userId: session.userId,
        studentId: st.id
      });
    }
    if (targetName === "leave_applications" && method === "PATCH") {
      parsedUrl.searchParams.set("student_id", `eq.${st.id}`);
      const safePatch = { status: "cancelled" };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res, {
        targetName,
        userId: session.userId,
        studentId: st.id
      });
    }
    if (targetName === "notifications" && method === "PATCH") {
      parsedUrl.searchParams.set("user_id", `eq.${session.userId}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
        targetName,
        userId: session.userId
      });
    }
    if (targetName === "profiles" && method === "PATCH" && payload && typeof payload === "object") {
      const p = payload;
      const safePatch = {};
      for (const k of ["full_name", "phone", "avatar_url", "notification_preferences", "login_email_verification_enabled"]) {
        if (k in p) safePatch[k] = p[k];
      }
      parsedUrl.searchParams.set("id", `eq.${session.userId}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res);
    }
    return sendJson(res, 403, { error: "Unauthorized mutation for student role." }), true;
  }
  if (["teacher", "hod", "parent"].includes(session.role)) {
    const blockedWrites = /* @__PURE__ */ new Set(["institution_settings", "departments", "courses", "academic_years", "semesters", "divisions", "fine_policies", "fine_assessments", "fine_payments"]);
    if (method !== "GET" && blockedWrites.has(targetName)) {
      return sendJson(res, 403, { error: "Administrator privileges required to modify institutional configuration." }), true;
    }
    if (targetName === "profiles" && method !== "GET" && payload && typeof payload === "object") {
      const p = payload;
      const safePatch = {};
      for (const k of ["full_name", "phone", "avatar_url", "notification_preferences", "login_email_verification_enabled"]) {
        if (k in p) safePatch[k] = p[k];
      }
      parsedUrl.searchParams.set("id", `eq.${session.userId}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res);
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res, {
      targetName,
      userId: session.userId
    });
  }
  return sendJson(res, 403, { error: "Forbidden" }), true;
}
async function runPostCommitInvalidation(ctx, method, payload) {
  if (!ctx?.targetName || method === "GET" || method === "HEAD") return;
  const target = ctx.targetName;
  const db = getServerDb();
  try {
    if (target === "institution_settings") {
      await invalidateInstitutionSettingsRedisCache();
      return;
    }
    if (target === "notifications" && ctx.userId) {
      await invalidateNotificationUnreadCache(ctx.userId);
      return;
    }
    if (["timetable_entries", "time_slots", "subjects", "divisions", "batches", "academic_calendar", "announcements"].includes(target)) {
      await Promise.all([
        invalidateTimetableCaches(),
        invalidateAttendanceMutationCaches({ studentIds: [], teacherId: null })
      ]);
      return;
    }
    if ([
      "submit_attendance_atomic",
      "update_session_attendance_within_window",
      "review_attendance_correction",
      "submit_teacher_correction",
      "review_leave_application",
      "student_qr_checkin",
      "attendance_records",
      "attendance_sessions",
      "attendance_corrections",
      "leave_applications",
      "attendance_drafts"
    ].includes(target)) {
      const studentIds = /* @__PURE__ */ new Set();
      if (ctx.studentId) studentIds.add(ctx.studentId);
      const pObj = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
      if (pObj) {
        if (typeof pObj.p_student_id === "string") studentIds.add(pObj.p_student_id);
        if (typeof pObj.student_id === "string") studentIds.add(pObj.student_id);
        if (Array.isArray(pObj.p_records)) {
          for (const rec of pObj.p_records) {
            if (rec && typeof rec === "object" && typeof rec.student_id === "string") {
              studentIds.add(rec.student_id);
            }
          }
        }
        const sessionId = pObj.p_session_id || pObj.session_id;
        if (sessionId && studentIds.size === 0) {
          const { data: recs } = await db.from("attendance_records").select("student_id").eq("session_id", sessionId).limit(300);
          (recs ?? []).forEach((r) => studentIds.add(r.student_id));
        }
      }
      let teacherId = null;
      if (ctx.userId) {
        const { data: tRow } = await db.from("teachers").select("id").eq("profile_id", ctx.userId).maybeSingle();
        teacherId = tRow?.id ?? null;
      }
      await invalidateAttendanceMutationCaches({
        studentIds: [...studentIds],
        teacherId
      });
    }
  } catch {
  }
}
async function forwardRest(supabaseUrl, secretKey, method, pathAndQuery, payload, preferHeader, res, mutationCtx) {
  const headers = {
    apikey: secretKey,
    Accept: "application/json"
  };
  if (preferHeader) headers.Prefer = preferHeader;
  if (payload !== void 0 && method !== "GET" && method !== "HEAD") {
    headers["Content-Type"] = "application/json";
  }
  const upstream = await fetch(`${supabaseUrl}${pathAndQuery}`, {
    method,
    headers,
    body: payload !== void 0 && method !== "GET" && method !== "HEAD" ? JSON.stringify(payload) : void 0
  });
  if (upstream.ok && method !== "GET" && method !== "HEAD" && mutationCtx) {
    await runPostCommitInvalidation(mutationCtx, method, payload);
  }
  const text = await upstream.text();
  res.statusCode = upstream.status;
  res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json");
  res.setHeader("Cache-Control", "no-store");
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) res.setHeader("Content-Range", contentRange);
  res.end(text);
  return true;
}

// server/router.ts
async function dispatchApiRequest(rawUrl, req, res) {
  const pathOnly = rawUrl.split("?")[0].replace(/^\/api/, "") || "/";
  const startedAt = performance.now();
  const originalEnd = res.end.bind(res);
  res.end = ((...args) => {
    const durationMs = Number((performance.now() - startedAt).toFixed(1));
    if (!res.headersSent) {
      res.setHeader("Server-Timing", `app;dur=${durationMs}`);
      res.setHeader("X-Response-Time-Ms", String(durationMs));
    }
    recordApiTiming({
      route: pathOnly,
      method: req.method ?? "GET",
      status: res.statusCode || 200,
      durationMs,
      recordedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    return originalEnd(...args);
  });
  if (pathOnly === "/health" && req.method === "GET") {
    const cfg = getServerConfig();
    sendJson(res, 200, {
      ok: true,
      service: "attendify-server",
      config: cfg.statusReport
    });
    return;
  }
  try {
    if (pathOnly.startsWith("/auth/")) {
      const handled = await handleAuthRoute(pathOnly.slice("/auth".length), req, res);
      if (handled) return;
    }
    if (pathOnly.startsWith("/admin/")) {
      const handled = await handleAdminRoute(pathOnly.slice("/admin".length), req, res);
      if (handled) return;
    }
    if (pathOnly.startsWith("/dashboard/")) {
      const handled = await handleDashboardRoute(pathOnly.slice("/dashboard".length), req, res);
      if (handled) return;
    }
    if (pathOnly === "/db/rest") {
      const handled = await handleRestGateway(req, res);
      if (handled) return;
    }
    if (pathOnly.startsWith("/db/")) {
      const handled = await handleDataRoute(pathOnly.slice("/db".length), req, res);
      if (handled) return;
    }
    sendJson(res, 404, { error: "API endpoint not found." });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    console.error("[attendify-api-error]", pathOnly, msg);
    if (msg.includes("Server database credentials are not configured")) {
      const cfg = getServerConfig();
      sendJson(res, 503, {
        error: `Server environment configuration incomplete (SUPABASE_URL=${cfg.statusReport.hasSupabaseUrl ? "set" : "MISSING"}, SUPABASE_SECRET_KEY=${cfg.statusReport.hasSupabaseSecretKey ? "set" : "MISSING"}). If you just added them in Vercel, click Deployments -> Redeploy so Vercel injects the new variables.`
      });
      return;
    }
    sendJson(res, 500, { error: msg.includes("JSON") ? "Invalid request payload." : "Unexpected server error." });
  }
}

// server/vercelEntry.ts
async function handler(req, res) {
  const qPath = Array.isArray(req.query?.__path) ? req.query.__path[0] : req.query?.__path;
  const incomingUrl = new URL(req.url || "/api", "http://localhost");
  if (typeof qPath === "string" && qPath.startsWith("/api")) {
    incomingUrl.pathname = qPath;
    incomingUrl.searchParams.delete("__path");
  }
  const normalizedUrl = `${incomingUrl.pathname}${incomingUrl.search}`;
  await dispatchApiRequest(normalizedUrl, req, res);
}
export {
  handler as default
};
