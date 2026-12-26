// server/lib/http.ts
import { AsyncLocalStorage } from "node:async_hooks";

// server/lib/env.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
var envLoaded = false;
var amplifyTransport;
function requestDatabase(url, options) {
  if (!amplifyTransport) return fetch(url, options);
  const target = new URL(url);
  if (target.origin !== amplifyTransport.url || !target.pathname.startsWith("/rest/v1/")) {
    throw new Error("Invalid database destination");
  }
  target.pathname = target.pathname.replace(/^\/rest\/v1\//, "/rest/");
  const headers = new Headers(options.headers);
  headers.delete("apikey");
  return amplifyTransport.request(target.href, { ...options, headers, redirect: "error" });
}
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
  const supabaseUrl = amplifyTransport?.url ?? (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const supabaseSecretKey = amplifyTransport ? "aws-iam" : (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || "").trim();
  const supabaseAnonKey = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();
  const brevoApiKey = (process.env.BREVO_API_KEY || "").trim();
  const brevoSenderEmail = (process.env.BREVO_SENDER_EMAIL || "").trim();
  const brevoSenderName = (process.env.BREVO_SENDER_NAME || "Attendify").trim();
  const fallbackVercelUrl = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.replace(/^https?:\/\//i, "")}` : "";
  const appUrl = (process.env.APP_URL || process.env.APP_PUBLIC_URL || fallbackVercelUrl || "http://localhost:5173").trim().replace(/\/$/, "");
  const turnstileSecretKey = (process.env.TURNSTILE_SECRET_KEY || "").trim();
  const upstashRedisUrl = (process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const upstashRedisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  const qstashUrl = (process.env.QSTASH_URL || "https://qstash.upstash.io").trim().replace(/\/$/, "");
  const qstashToken = (process.env.QSTASH_TOKEN || "").trim();
  const qstashCurrentSigningKey = (process.env.QSTASH_CURRENT_SIGNING_KEY || "").trim();
  const qstashNextSigningKey = (process.env.QSTASH_NEXT_SIGNING_KEY || "").trim();
  const firebaseProjectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "").trim();
  const firebaseClientEmail = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const rawFbKey = (process.env.FIREBASE_PRIVATE_KEY || "").trim();
  const firebasePrivateKey = rawFbKey.replace(/^["']|["']$/g, "").replace(/\\n/g, "\n");
  const sentryDsn = (process.env.SENTRY_DSN || "").trim();
  const betterstackHeartbeatUrl = (process.env.BETTERSTACK_HEARTBEAT_URL || "").trim();
  const otpHmacSecret = process.env.OTP_HMAC_SECRET?.trim() ? Buffer.from(process.env.OTP_HMAC_SECRET.trim(), "utf8") : hkdfFallback("otp-hmac-v1");
  const sessionSecret = process.env.SESSION_SECRET?.trim() ? Buffer.from(process.env.SESSION_SECRET.trim(), "utf8") : hkdfFallback("session-hmac-v1");
  const qrSigningSecret = process.env.QR_SIGNING_SECRET?.trim() ? Buffer.from(process.env.QR_SIGNING_SECRET.trim(), "utf8") : hkdfFallback("presence-guard-qr-v1");
  const disablePresenceGuard = process.env.DISABLE_PRESENCE_GUARD === "true";
  const mfaEncryptionKey = process.env.MFA_ENCRYPTION_KEY?.trim() ? crypto.createHash("sha256").update(process.env.MFA_ENCRYPTION_KEY.trim()).digest() : hkdfFallback("mfa-aes256-v1");
  return {
    usesAmplify: Boolean(amplifyTransport),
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
    qstashUrl,
    qstashToken,
    qstashCurrentSigningKey,
    qstashNextSigningKey,
    firebaseProjectId,
    firebaseClientEmail,
    firebasePrivateKey,
    sentryDsn,
    betterstackHeartbeatUrl,
    otpHmacSecret,
    sessionSecret,
    qrSigningSecret,
    disablePresenceGuard,
    mfaEncryptionKey,
    statusReport: {
      hasSupabaseUrl: Boolean(supabaseUrl),
      hasSupabaseSecretKey: Boolean(supabaseSecretKey),
      supabaseConfigured: Boolean(supabaseUrl && supabaseSecretKey),
      redisConfigured: Boolean(upstashRedisUrl && upstashRedisToken),
      brevoConfigured: Boolean(brevoApiKey && brevoSenderEmail),
      brevoSenderConfigured: Boolean(brevoSenderEmail),
      turnstileConfigured: Boolean(turnstileSecretKey),
      qstashConfigured: Boolean(qstashToken && qstashCurrentSigningKey),
      fcmConfigured: Boolean(firebaseProjectId && firebaseClientEmail && (firebasePrivateKey.includes("BEGIN PRIVATE KEY") || amplifyTransport && process.env.FCM_WRAP_KEY)),
      sentryConfigured: Boolean(sentryDsn),
      betterstackConfigured: Boolean(betterstackHeartbeatUrl),
      explicitOtpSecret: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
      explicitSessionSecret: Boolean(process.env.SESSION_SECRET?.trim()),
      explicitQrSecret: Boolean(process.env.QR_SIGNING_SECRET?.trim()),
      explicitMfaKey: Boolean(process.env.MFA_ENCRYPTION_KEY?.trim()),
      presenceGuardEnabled: !disablePresenceGuard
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
  if (amplifyTransport) return amplifyTransport.client;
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
function getRedisKeyPrefix() {
  const explicit = (process.env.REDIS_KEY_NAMESPACE || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  if (explicit) return `attendify:${explicit}:v1`;
  if (process.env.VERCEL_ENV === "preview") return "attendify:preview:v1";
  return "attendify:v1";
}
function buildCacheKey(institutionId, ...parts) {
  const safeInst = institutionId.trim() || "default";
  return `${getRedisKeyPrefix()}:inst:${safeInst}:${parts.map((p) => String(p).replace(/[^a-zA-Z0-9_-]/g, "_")).join(":")}`;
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
  const prefix = getRedisKeyPrefix();
  const prefixed = bucketKeys.map((k) => `${prefix}:rl:${k}`);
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
  const safeKey = `${getRedisKeyPrefix()}:rl:${bucketKey}`;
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
async function redisClaimTurnstileTokenOnce(tokenHash, ttlSeconds = 360) {
  const res = await withRedisGuard(async (r) => {
    const out = await r.set(`${getRedisKeyPrefix()}:ts_used:${tokenHash}`, "1", { nx: true, ex: ttlSeconds });
    return out === "OK";
  }, 1);
  if (!res.ok) return null;
  telemetry.rateLimitOps += 1;
  return res.value;
}
async function redisIncrementDailyCounter(scope, dayKey) {
  const key = `${getRedisKeyPrefix()}:quota:${scope}:${dayKey}`;
  const res = await withRedisGuard(async (r) => {
    const count = await r.incr(key);
    if (count === 1) {
      await r.expire(key, 172800);
    }
    return Number(count);
  }, 2);
  if (!res.ok) return null;
  return res.value;
}
async function redisAcquireCooldownLock(scope, ttlSeconds = 300) {
  const res = await withRedisGuard(async (r) => {
    const out = await r.set(`${getRedisKeyPrefix()}:lock:${scope}`, "1", { nx: true, ex: ttlSeconds });
    return out === "OK";
  }, 1);
  return res.ok ? Boolean(res.value) : false;
}
var localLastPresenceTouchMs = /* @__PURE__ */ new Map();
async function touchUserPresenceHeartbeat(userId) {
  if (!userId) return;
  const nowMs = Date.now();
  const prevMs = localLastPresenceTouchMs.get(userId) ?? 0;
  if (nowMs - prevMs < 25e3) return;
  localLastPresenceTouchMs.set(userId, nowMs);
  if (localLastPresenceTouchMs.size > 2e3) {
    const cutoff = nowMs - 30 * 6e4;
    for (const [uid, ts] of localLastPresenceTouchMs.entries()) {
      if (ts < cutoff) localLastPresenceTouchMs.delete(uid);
    }
  }
  const key = `${getRedisKeyPrefix()}:live_presence_users`;
  await withRedisGuard(async (r) => {
    await r.zadd(key, { score: nowMs, member: userId });
    await r.zremrangebyscore(key, 0, nowMs - 31 * 6e4);
    await r.expire(key, 2400);
    return true;
  }, 3);
}
async function getRedisRecentActiveUserIds(sinceMs) {
  const key = `${getRedisKeyPrefix()}:live_presence_users`;
  const res = await withRedisGuard(async (r) => {
    const members = await r.zrange(key, sinceMs, "+inf", { byScore: true });
    return Array.isArray(members) ? members : [];
  }, 1);
  if (res.ok) return res.value;
  return [];
}

// server/lib/http.ts
var backgroundTasksStorage = new AsyncLocalStorage();
function runWithRequestScope(fn) {
  return backgroundTasksStorage.run([], fn);
}
async function flushBackgroundTasks(options) {
  const pending = backgroundTasksStorage.getStore();
  if (!pending || pending.length === 0) return;
  const snapshot = pending.splice(0, pending.length);
  const timeoutMs = options?.timeoutMs ?? 2500;
  let timer;
  try {
    await Promise.race([
      Promise.allSettled(snapshot),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
var SESSION_COOKIE_NAME = "attendify_sid";
var TRUSTED_DEVICE_COOKIE_NAME = "attendify_td";
var CAPACITOR_NATIVE_ORIGINS = /* @__PURE__ */ new Set([
  "https://localhost",
  "http://localhost",
  "capacitor://localhost"
]);
function getAllowedCorsOrigin(req) {
  const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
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
    }
  }
  return null;
}
function applyCorsHeaders(req, res) {
  const allowedOrigin = getAllowedCorsOrigin(req);
  if (!allowedOrigin) return false;
  res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, Authorization, X-Attendify-CSRF, X-Request-Id, X-Attendify-Client"
  );
  res.setHeader("Vary", "Origin");
  return true;
}
function isCapacitorOriginRequest(req) {
  const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
  return CAPACITOR_NATIVE_ORIGINS.has(rawOrigin);
}
var HttpError = class extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
async function readRawBody(req, maxBytes = 256e3) {
  if (typeof req.body === "string") {
    if (Buffer.byteLength(req.body, "utf8") > maxBytes) {
      throw new HttpError(413, "Request payload exceeds maximum allowed size.");
    }
    return req.body;
  }
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) {
      throw new HttpError(413, "Request payload exceeds maximum allowed size.");
    }
    return req.body.toString("utf8");
  }
  if (req.body && typeof req.body === "object") {
    return JSON.stringify(req.body);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(413, "Request payload exceeds maximum allowed size.");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}
async function readJsonBody(req, maxBytes = 65536) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const text = (await readRawBody(req, maxBytes)).trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Malformed JSON request payload.");
  }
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
function appendSetCookieHeader(res, cookieValue) {
  const existing = typeof res.getHeader === "function" ? res.getHeader("Set-Cookie") : void 0;
  if (!existing) {
    res.setHeader("Set-Cookie", cookieValue);
    return;
  }
  const list = Array.isArray(existing) ? existing.map(String) : [String(existing)];
  const cookieName = cookieValue.split("=")[0];
  const filtered = list.filter((c) => !c.startsWith(`${cookieName}=`));
  filtered.push(cookieValue);
  res.setHeader("Set-Cookie", filtered);
}
function buildSessionCookie(rawToken, maxAgeSeconds, req) {
  const isNativeOrigin = isCapacitorOriginRequest(req);
  const isProd = isNativeOrigin || process.env.NODE_ENV === "production" || req.headers["x-forwarded-proto"] === "https" || Boolean(req.socket?.encrypted);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    "HttpOnly",
    "Path=/",
    isNativeOrigin ? "SameSite=None" : "SameSite=Lax"
  ];
  if (maxAgeSeconds !== null) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  }
  if (isProd) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
function buildTrustedDeviceCookie(rawToken, maxAgeSeconds, req) {
  const isNativeOrigin = isCapacitorOriginRequest(req);
  const isProd = isNativeOrigin || process.env.NODE_ENV === "production" || req.headers["x-forwarded-proto"] === "https" || Boolean(req.socket?.encrypted);
  const parts = [
    `${TRUSTED_DEVICE_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    "HttpOnly",
    "Path=/",
    isNativeOrigin ? "SameSite=None" : "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`
  ];
  if (isProd) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
function clearSessionCookie(req) {
  return buildSessionCookie("", 0, req);
}
function clearTrustedDeviceCookie(req) {
  return buildTrustedDeviceCookie("", 0, req);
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
var fallbackTurnstileReplayCache = /* @__PURE__ */ new Map();
function claimTurnstileReplayFallback(tokenHash, ttlMs = 36e4) {
  const now = Date.now();
  if (fallbackTurnstileReplayCache.size > 1e3) {
    for (const [k, exp] of fallbackTurnstileReplayCache.entries()) {
      if (exp <= now) fallbackTurnstileReplayCache.delete(k);
    }
  }
  const existing = fallbackTurnstileReplayCache.get(tokenHash);
  if (existing && existing > now) return false;
  fallbackTurnstileReplayCache.set(tokenHash, now + ttlMs);
  return true;
}
async function verifyTurnstileServer(token, req, options) {
  const cfg = getServerConfig();
  if (!cfg.turnstileSecretKey) {
    return { verified: true, skipped: true };
  }
  const cleanToken = String(token ?? "").trim();
  if (cleanToken.length < 10) {
    return { verified: false, error: "Please complete the human verification security check before continuing." };
  }
  const tokenHash = sha256Hex(`ts:${cleanToken}`);
  const claimedRedis = await redisClaimTurnstileTokenOnce(tokenHash, 360);
  const claimed = claimedRedis !== null ? claimedRedis : claimTurnstileReplayFallback(tokenHash);
  if (!claimed) {
    return { verified: false, error: "Security check token already used or expired. Please refresh and try again." };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5e3);
    const form = new URLSearchParams();
    form.set("secret", cfg.turnstileSecretKey);
    form.set("response", cleanToken);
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
    if (!json.success) {
      return { verified: false, error: "Security verification failed or expired. Please retry." };
    }
    if (options?.expectedAction && json.action && json.action !== options.expectedAction) {
      return { verified: false, error: "Security verification action mismatch. Please reload and retry." };
    }
    if (json.hostname) {
      const gotHost = json.hostname.toLowerCase();
      const allowedHosts = /* @__PURE__ */ new Set();
      if (process.env.VERCEL !== "1") {
        allowedHosts.add("localhost");
        allowedHosts.add("127.0.0.1");
      }
      try {
        if (cfg.appUrl) allowedHosts.add(new URL(cfg.appUrl).hostname.toLowerCase());
      } catch {
      }
      for (const envHost of [
        process.env.VERCEL_URL,
        process.env.VERCEL_BRANCH_URL,
        process.env.VERCEL_PROJECT_PRODUCTION_URL
      ]) {
        if (typeof envHost === "string" && envHost.trim()) {
          allowedHosts.add(envHost.trim().replace(/^https?:\/\//i, "").split("/")[0].toLowerCase());
        }
      }
      if (process.env.VERCEL_ENV === "preview") {
        allowedHosts.add("attendify-staging-ppdamravati-8475.vercel.app");
        allowedHosts.add("attendify-git-android-development-ppdamravati-8475.vercel.app");
      }
      if (!allowedHosts.has(gotHost)) {
        return { verified: false, error: "Security verification hostname mismatch." };
      }
    }
    return { verified: true };
  } catch {
    return { verified: false, error: "Unable to verify human check right now. Please try again." };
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
function runInBackground(task, options) {
  const label = options?.label ?? "background";
  let rawPromise;
  try {
    rawPromise = typeof task === "function" ? Promise.resolve().then(task) : Promise.resolve(task);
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
  const vercelCtxSym = Symbol.for("@vercel/request-context");
  const ctxStore = globalThis[vercelCtxSym];
  const waitUntil = ctxStore?.get?.()?.waitUntil;
  if (typeof waitUntil === "function") {
    waitUntil(promise);
  }
}
var SENSITIVE_AUDIT_KEY_PATTERN = /password|otp|token|secret|recovery_?code|private_?key|authorization|cookie|session_?id|raw_?ip|document_?content|file_?content/i;
var IPV4_OR_IPV6_PATTERN = /(?:\b(?:\d{1,3}\.){3}\d{1,3}\b)|(?:[a-f0-9]{0,4}:){3,7}[a-f0-9]{0,4}/gi;
function sanitizeAuditMetadata(raw) {
  if (!raw || typeof raw !== "object") return {};
  const clean = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SENSITIVE_AUDIT_KEY_PATTERN.test(k)) continue;
    if (v === null || v === void 0) continue;
    if (typeof v === "string") {
      clean[k] = v.replace(IPV4_OR_IPV6_PATTERN, "[redacted-network]").slice(0, 240);
    } else if (typeof v === "number" || typeof v === "boolean") {
      clean[k] = v;
    } else if (Array.isArray(v)) {
      clean[k] = v.slice(0, 12).map(
        (item) => typeof item === "string" ? item.replace(IPV4_OR_IPV6_PATTERN, "[redacted-network]").slice(0, 80) : typeof item === "number" || typeof item === "boolean" ? item : String(item).slice(0, 40)
      );
    } else if (typeof v === "object") {
      clean[k] = sanitizeAuditMetadata(v);
    }
  }
  return clean;
}
function inferSecurityOutcome(eventType, severity) {
  const upper = eventType.toUpperCase();
  if (upper.includes("BLOCKED") || upper.includes("REJECTED") || upper.includes("DENIED")) {
    return "blocked";
  }
  if (upper.includes("FAILED") || upper.includes("FAILURE") || upper.includes("REUSE_REVOKED")) {
    return "failure";
  }
  if (severity === "warning" || severity === "high" || severity === "critical") {
    return "warning";
  }
  return "success";
}
async function logSecurityEvent(params) {
  try {
    const db = getServerDb();
    const safeOutcome = params.outcome ?? inferSecurityOutcome(params.eventType, params.severity);
    const safeIdempotency = params.idempotencyKey ? params.idempotencyKey.trim().slice(0, 140) : null;
    const safeMetadata = sanitizeAuditMetadata(params.metadata);
    if (safeIdempotency) {
      const dedupeKey = `${getRedisKeyPrefix()}:audit_idem:${sha256Hex(safeIdempotency)}`;
      let dedupeHit = false;
      try {
        const guardFn = withRedisGuard;
        if (typeof guardFn === "function") {
          const seenRes = await guardFn(async (client) => {
            const setRes = await client.set(dedupeKey, "1", { nx: true, ex: 120 });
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
      severity: params.severity ?? "info",
      target_user_id: params.targetUserId ?? null,
      target_resource: params.targetResource ?? null,
      ip_hash: params.ipHash ?? null,
      user_agent: params.userAgent ?? null,
      aal_level: params.aalLevel ?? null,
      metadata: safeMetadata
    };
    const enrichedRow = {
      ...baseRow,
      outcome: safeOutcome,
      ...safeIdempotency ? { idempotency_key: safeIdempotency } : {}
    };
    const auditTable = db.from("security_audit_logs");
    let { error } = safeIdempotency && typeof auditTable.upsert === "function" ? await auditTable.upsert(enrichedRow, { onConflict: "idempotency_key", ignoreDuplicates: true }) : await auditTable.insert(enrichedRow);
    if (error && /outcome|idempotency_key|column|42703/i.test(error.message ?? "")) {
      const fallbackRes = await db.from("security_audit_logs").insert(baseRow);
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
var FORBIDDEN_EMBEDDED_RESOURCES = [
  "auth_credentials",
  "auth_sessions",
  "native_auth_codes",
  "native_refresh_tokens",
  "otp_challenges",
  "mfa_totp_factors",
  "mfa_recovery_codes",
  "auth_rate_limits",
  "security_audit_logs",
  "email_delivery_logs",
  "notification_outbox",
  "backup_logs",
  "student_registration_applications",
  "teacher_invitations",
  "android_ota_releases",
  "android_apk_releases",
  "android_ota_device_events"
];
var PUBLIC_DISALLOWED_EMBEDS = [
  ...FORBIDDEN_EMBEDDED_RESOURCES,
  "profiles",
  "students",
  "student_enrollments",
  "attendance_records",
  "fine_assessments",
  "fine_payments",
  "leave_applications",
  "attendance_corrections",
  "login_history",
  "trusted_devices",
  "notifications",
  "qr_attendance_tokens"
];
function hasForbiddenSelectEmbedding(selectExpr, scope) {
  if (!selectExpr) return false;
  const normalized = selectExpr.toLowerCase();
  if (FORBIDDEN_EMBEDDED_RESOURCES.some((tbl) => normalized.includes(tbl))) {
    return scope !== "admin" || ["auth_credentials", "auth_sessions", "native_auth_codes", "native_refresh_tokens", "otp_challenges", "mfa_totp_factors", "mfa_recovery_codes", "auth_rate_limits"].some((tbl) => normalized.includes(tbl));
  }
  if (scope === "public") {
    if (/[():]/.test(normalized) || PUBLIC_DISALLOWED_EMBEDS.some((tbl) => normalized.includes(tbl))) {
      return true;
    }
  }
  if (scope === "non_admin") {
    const sensitiveNonAdmin = ["profile_change_requests", "login_history", "trusted_devices", "hod_departments", "parent_student_links"];
    if (sensitiveNonAdmin.some((tbl) => normalized.includes(tbl))) {
      return true;
    }
  }
  return false;
}

// server/services/sessions.ts
async function safeTouchPresenceHeartbeat(userId) {
  try {
    const fn = touchUserPresenceHeartbeat;
    if (typeof fn === "function") {
      await fn(userId);
    }
  } catch {
  }
}
var SESSION_CACHE_TTL_SEC = 60;
var inflightSessionLookups = /* @__PURE__ */ new Map();
function sessionCacheKey(tokenHash) {
  return `${getRedisKeyPrefix()}:sess:${tokenHash}`;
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
  const channel = params.channel ?? "web_cookie";
  const { data, error } = await db.from("auth_sessions").insert({
    user_id: params.userId,
    token_hash: tokenHash,
    csrf_token: csrfToken,
    device_hash: deviceHash,
    device_label: ua,
    ip_hash: ipHash,
    auth_channel: channel,
    aal_level: params.aalLevel ?? "aal1",
    is_restricted: Boolean(params.isRestricted),
    pending_challenge_id: params.pendingChallengeId ?? null,
    idle_expires_at: idleExpiresAt,
    absolute_expires_at: absoluteExpiresAt
  }).select("id").single();
  if (error || !data) {
    throw new Error("Failed to persist session");
  }
  if (channel === "native_bearer") {
    return { sessionId: data.id, csrfToken, accessToken: rawToken };
  }
  const maxAgeSeconds = params.isRestricted ? 600 : params.rememberMe === true ? effectiveMax * 3600 : null;
  appendSetCookieHeader(params.res, buildSessionCookie(rawToken, maxAgeSeconds, params.req));
  return { sessionId: data.id, csrfToken };
}
function extractBearerToken(req) {
  const raw = req.headers.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (!header) return null;
  const m = header.match(/^Bearer\s+(\S+)$/i);
  return m?.[1]?.trim() || null;
}
async function getSessionFromRequest(req, options) {
  const bearerToken = extractBearerToken(req);
  const cookies = bearerToken ? {} : parseCookies(req);
  const rawToken = bearerToken ?? cookies[SESSION_COOKIE_NAME];
  const expectedChannel = bearerToken ? "native_bearer" : "web_cookie";
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const cacheKey = sessionCacheKey(tokenHash);
  if (!options?.allowRestricted) {
    const cached = await redisGetJson(cacheKey);
    const nowMs = Date.now();
    if (cached?.context && !cached.context.isRestricted && (cached.context.authChannel ?? "web_cookie") === expectedChannel && cached.idleExpiresAtMs > nowMs && cached.absoluteExpiresAtMs > nowMs && !["suspended", "inactive", "disabled"].includes(cached.context.profileStatus)) {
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
  const resolveFromDb = async () => {
    const db = getServerDb();
    const { data: sessionRow } = await db.from("auth_sessions").select("*, profile:profiles(id, email, role, status, mfa_totp_factors(verified_at))").eq("token_hash", tokenHash).maybeSingle();
    if (!sessionRow) return null;
    if (sessionRow.revoked_at) return null;
    const rowChannel = sessionRow.auth_channel === "native_bearer" ? "native_bearer" : "web_cookie";
    if (rowChannel !== expectedChannel) return null;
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
      options?.touchActivity !== false && now.getTime() - new Date(sessionRow.last_activity_at).getTime() > 6e4 ? (async () => {
        const settings = await getCachedInstitutionSettings();
        const idleMinutes = Number(settings?.auth_session_idle_minutes ?? 120);
        await db.from("auth_sessions").update({
          last_activity_at: now.toISOString(),
          idle_expires_at: new Date(now.getTime() + idleMinutes * 6e4).toISOString()
        }).eq("id", sessionRow.id);
      })() : Promise.resolve(),
      options?.touchActivity !== false && !sessionRow.is_restricted ? safeTouchPresenceHeartbeat(profile.id) : Promise.resolve()
    ]);
    const mfaNode = profile.mfa_totp_factors;
    const hasVerifiedMfa = Array.isArray(mfaNode) ? mfaNode.some((f) => Boolean(f?.verified_at)) : Boolean(mfaNode?.verified_at);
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
      authChannel: rowChannel,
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
  const bearerToken = extractBearerToken(req);
  const cookies = parseCookies(req);
  const rawToken = bearerToken ?? cookies[SESSION_COOKIE_NAME];
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    const db = getServerDb();
    await Promise.all([
      db.from("auth_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString(), revoked_reason: "User sign-out" }).eq("token_hash", tokenHash),
      redisDeleteKeys([sessionCacheKey(tokenHash)])
    ]);
  }
  if (!bearerToken) {
    appendSetCookieHeader(res, clearSessionCookie(req));
  }
}
async function revokeUserSessions(userId, exceptSessionId, reason) {
  const db = getServerDb();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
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
    !exceptSessionId ? db.from("native_refresh_tokens").update({ revoked_at: nowIso, revoked_reason: reason }).eq("user_id", userId).is("revoked_at", null) : Promise.resolve(null),
    cacheKeys.length > 0 ? redisDeleteKeys(cacheKeys) : Promise.resolve(0)
  ]);
  return Number(data ?? 0);
}
async function isAdminMfaSatisfied(session) {
  if (session.role !== "admin") return true;
  if (session.hasVerifiedMfa && session.aalLevel === "aal2") return true;
  if (session.hasVerifiedMfa && session.aalLevel !== "aal2") return false;
  const settings = await getCachedInstitutionSettings();
  const requireAdminMfa = settings?.require_admin_mfa !== false;
  if (requireAdminMfa) {
    return false;
  }
  return true;
}

// server/routes/documents.ts
async function handleDocuments(req, res) {
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== "active" || session.isRestricted) return sendJson(res, 401, { error: "Sign in required" });
  if (req.method !== "POST" || !verifyCsrfHeader(req, session) || session.role === "admin" && !await isAdminMfaSatisfied(session)) {
    return sendJson(res, 403, { error: "Access denied" });
  }
  const db = getServerDb();
  const body = await readJsonBody(req, 8e5);
  if (body.id) {
    const id = String(body.id);
    if (!/^[a-f0-9-]{36}$/i.test(id)) return sendJson(res, 400, { error: "Invalid file ID" });
    const { data: doc } = await db.from("app_documents").select("owner_id,parts,mime,kind").eq("id", id).maybeSingle();
    if (!doc) return sendJson(res, 404, { error: "File missing" });
    let allowed = session.userId === doc.owner_id || session.role === "admin";
    if (!allowed && doc.kind === "leaves" && ["teacher", "hod"].includes(session.role)) {
      const { data: student } = await db.from("students").select("id,course_id").eq("profile_id", doc.owner_id).maybeSingle();
      const { data: leave } = student ? await db.from("leave_applications").select("assigned_teacher_id").eq("student_id", student.id).eq("document_url", body.reference).limit(1).maybeSingle() : { data: null };
      if (student && leave && typeof body.reference === "string" && body.reference.startsWith("aws-doc:") && body.reference.slice(8).split(",").includes(id)) {
        if (session.role === "teacher") {
          const { data: data2 } = await db.from("teachers").select("id").eq("profile_id", session.userId).eq("id", leave.assigned_teacher_id).eq("is_active", true).maybeSingle();
          allowed = !!data2;
        } else {
          const { data: course } = await db.from("courses").select("department_id").eq("id", student.course_id).maybeSingle();
          const { data: data2 } = await db.from("hod_departments").select("id").eq("profile_id", session.userId).eq("department_id", course?.department_id).maybeSingle();
          allowed = !!data2;
        }
      }
    }
    if (!allowed) return sendJson(res, 403, { error: "Access denied" });
    return sendJson(res, 200, { content: doc.parts[0], mime: doc.mime });
  }
  const { mime, kind, content } = body;
  if (!["image/jpeg", "image/webp", "image/png", "application/pdf"].includes(String(mime)) || !["leaves", "evidence"].includes(String(kind)) || typeof content !== "string" || !/^[a-zA-Z0-9+/]+={0,2}$/.test(content) || content.length > 7e5) {
    return sendJson(res, 400, { error: "Invalid upload" });
  }
  if (!(await consumeRateLimit("doc:" + session.userId, 80, 3600, 600)).allowed)
    return sendJson(res, 429, { error: "Upload limit reached" });
  const { data, error } = await db.from("app_documents").insert({
    owner_id: session.userId,
    kind,
    mime,
    parts: [content]
  }).select("id").single();
  if (error) return sendJson(res, 503, { error: "Upload failed" });
  return sendJson(res, 201, { id: data.id });
}

// server/router.ts
import crypto11 from "node:crypto";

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

// server/lib/sentry.ts
import * as Sentry from "@sentry/node";
var sentryInitialized = false;
var SENSITIVE_KEYS_RE = /password|otp|token|secret|cookie|authorization|apikey|api[_-]?key|csrf|session|email|prn|roll|student|attendance|signature|private[_-]?key/i;
var EMAIL_IN_TEXT_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
function scrubSensitiveValue(input, depth = 0) {
  if (depth > 5) return "[Truncated]";
  if (input === null || input === void 0) return input;
  if (typeof input === "string") {
    return input.replace(EMAIL_IN_TEXT_RE, "[redacted-email]").replace(/xkeysib-[a-zA-Z0-9_-]+/gi, "[redacted-key]").replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, "Bearer [redacted]");
  }
  if (typeof input !== "object") return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => scrubSensitiveValue(item, depth + 1));
  }
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEYS_RE.test(k)) {
      out[k] = "[Filtered]";
    } else {
      out[k] = scrubSensitiveValue(v, depth + 1);
    }
  }
  return out;
}
function sanitizeSentryEvent(rawEvent) {
  const event = { ...rawEvent };
  try {
    if (event.request && typeof event.request === "object") {
      const req = { ...event.request };
      delete req.cookies;
      delete req.data;
      if (req.headers && typeof req.headers === "object") {
        const cleanHeaders = {};
        for (const [hk, hv] of Object.entries(req.headers)) {
          cleanHeaders[hk] = SENSITIVE_KEYS_RE.test(hk) ? "[Filtered]" : scrubSensitiveValue(hv);
        }
        req.headers = cleanHeaders;
      }
      event.request = req;
    }
    if (event.user) {
      delete event.user;
    }
    if (event.extra) {
      event.extra = scrubSensitiveValue(event.extra);
    }
    if (event.contexts) {
      event.contexts = scrubSensitiveValue(event.contexts);
    }
    if (typeof event.message === "string") {
      event.message = scrubSensitiveValue(event.message);
    }
    if (Array.isArray(event.breadcrumbs)) {
      event.breadcrumbs = event.breadcrumbs.map((b) => scrubSensitiveValue(b));
    }
  } catch {
  }
  return event;
}
function ensureServerSentry() {
  if (sentryInitialized) return true;
  const cfg = getServerConfig();
  if (!cfg.sentryDsn) return false;
  try {
    Sentry.init({
      dsn: cfg.sentryDsn,
      environment: process.env.VERCEL_ENV || process.env.NODE_ENV || "development",
      tracesSampleRate: 0.05,
      traceLifecycle: "static",
      ignoreErrors: [/AbortError/i],
      beforeSend(event) {
        return sanitizeSentryEvent(event);
      },
      beforeSendTransaction(tx) {
        return sanitizeSentryEvent(tx);
      }
    });
    sentryInitialized = true;
    return true;
  } catch {
    return false;
  }
}
function captureServerException(err, context) {
  try {
    if (!ensureServerSentry()) return;
    Sentry.withScope((scope) => {
      if (context?.route) scope.setTag("api.route", context.route);
      if (context?.method) scope.setTag("http.method", context.method);
      if (context?.status) scope.setTag("http.status_code", String(context.status));
      if (context?.jobType) scope.setTag("job.type", context.jobType);
      if (context?.correlationId) scope.setTag("correlation_id", context.correlationId);
      Sentry.captureException(err instanceof Error ? err : new Error(String(scrubSensitiveValue(err))));
    });
  } catch {
  }
}

// server/routes/authRoutes.ts
import crypto5 from "node:crypto";
import { z } from "zod";

// server/services/nativeAuth.ts
import crypto3 from "node:crypto";
var NATIVE_CLIENT_ID = "attendify_android";
var NATIVE_ALLOWED_REDIRECT_URIS = /* @__PURE__ */ new Set([
  "com.attendify.app://auth/callback"
]);
var AUTH_CODE_TTL_MS = 6e4;
var REFRESH_TOKEN_TTL_DAYS = 30;
var NATIVE_ACCESS_IDLE_MINUTES = 30;
var NATIVE_ACCESS_MAX_HOURS = 8;
function isValidNativeRedirectUri(uri) {
  return NATIVE_ALLOWED_REDIRECT_URIS.has(uri.trim());
}
function isValidPkceChallenge(challenge) {
  return /^[A-Za-z0-9_-]{43,128}$/.test(challenge);
}
function isValidPkceVerifier(verifier) {
  return /^[A-Za-z0-9._~-]{43,128}$/.test(verifier);
}
function computePkceS256Challenge(verifier) {
  return crypto3.createHash("sha256").update(verifier, "ascii").digest("base64url");
}
function verifyKeystoreEcdsaSignature(params) {
  try {
    const spkiBuf = Buffer.from(params.publicKeySpkiBase64.trim(), "base64");
    const sigBuf = Buffer.from(params.signatureBase64.trim(), "base64");
    if (spkiBuf.length < 40 || spkiBuf.length > 512 || sigBuf.length < 32 || sigBuf.length > 256) {
      return { ok: false, error: "Invalid hardware key or signature length." };
    }
    const pubKey = crypto3.createPublicKey({ key: spkiBuf, format: "der", type: "spki" });
    if (pubKey.asymmetricKeyType !== "ec") {
      return { ok: false, error: "Unsupported Keystore key algorithm (ECDSA P-256 required)." };
    }
    const valid = crypto3.verify("sha256", Buffer.from(params.challenge, "utf8"), pubKey, sigBuf);
    if (!valid) {
      return { ok: false, error: "Device cryptographic signature verification failed." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Malformed Android Keystore public key or signature." };
  }
}
async function createNativeAuthorizationCode(params) {
  if (params.clientId !== NATIVE_CLIENT_ID) {
    return { ok: false, status: 400, error: "Unknown native application client identifier." };
  }
  if (!isValidNativeRedirectUri(params.redirectUri)) {
    return { ok: false, status: 400, error: "Unauthorized redirect URI." };
  }
  if (params.codeChallengeMethod !== "S256" || !isValidPkceChallenge(params.codeChallenge)) {
    return { ok: false, status: 400, error: "Valid S256 PKCE code challenge is required." };
  }
  if (!params.state || params.state.length < 16 || params.state.length > 160) {
    return { ok: false, status: 400, error: "Valid CSRF authorization state is required." };
  }
  if (params.session.isRestricted || params.session.profileStatus !== "active") {
    return { ok: false, status: 403, error: "Complete account verification before authorizing mobile access." };
  }
  if (params.session.role === "admin" && !await isAdminMfaSatisfied(params.session)) {
    return { ok: false, status: 403, error: "Administrator TOTP MFA (AAL2) verification is required first." };
  }
  const db = getServerDb();
  const rawCode = generateOpaqueToken(48);
  const codeHash = hashToken(`ncode:${rawCode}`);
  const stateHash = sha256Hex(`nstate:${params.state}`);
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString();
  const { error } = await db.from("native_auth_codes").insert({
    code_hash: codeHash,
    user_id: params.session.userId,
    session_id: params.session.sessionId,
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256",
    state_hash: stateHash,
    aal_level: params.session.aalLevel,
    expires_at: expiresAt
  });
  if (error) {
    return { ok: false, status: 500, error: "Unable to issue native authorization code." };
  }
  await logSecurityEvent({
    actorId: params.session.userId,
    actorEmail: params.session.email,
    actorRole: params.session.role,
    eventType: "NATIVE_AUTH_CODE_ISSUED",
    severity: "info",
    aalLevel: params.session.aalLevel,
    ipHash: getIpHash(params.req),
    userAgent: getUserAgentLabel(params.req)
  });
  const redirect = new URL(params.redirectUri);
  redirect.searchParams.set("code", rawCode);
  redirect.searchParams.set("state", params.state);
  return { ok: true, redirectUrl: redirect.toString() };
}
async function exchangeNativeAuthorizationCode(params) {
  if (params.clientId !== NATIVE_CLIENT_ID || !isValidNativeRedirectUri(params.redirectUri)) {
    return { ok: false, status: 400, error: "Invalid native client or redirect URI." };
  }
  if (!params.code || params.code.length < 24 || !isValidPkceVerifier(params.codeVerifier)) {
    return { ok: false, status: 400, error: "Invalid authorization code or PKCE code verifier." };
  }
  const db = getServerDb();
  const codeHash = hashToken(`ncode:${params.code}`);
  const now = /* @__PURE__ */ new Date();
  const nowIso = now.toISOString();
  const { data: consumedRow } = await db.from("native_auth_codes").update({ used_at: nowIso }).eq("code_hash", codeHash).is("used_at", null).is("revoked_at", null).select("*").maybeSingle();
  if (!consumedRow) {
    const { data: existingRow } = await db.from("native_auth_codes").select("id, user_id, used_at").eq("code_hash", codeHash).maybeSingle();
    if (existingRow?.used_at) {
      await revokeUserSessions(existingRow.user_id, null, "Native PKCE authorization code replay detected");
      await logSecurityEvent({
        actorId: existingRow.user_id,
        eventType: "NATIVE_AUTH_CODE_REPLAY_DETECTED",
        severity: "critical",
        ipHash: getIpHash(params.req),
        userAgent: getUserAgentLabel(params.req)
      });
    }
    return { ok: false, status: 401, error: "Authorization code is invalid, expired, or already used." };
  }
  if (consumedRow.client_id !== params.clientId || consumedRow.redirect_uri !== params.redirectUri || new Date(consumedRow.expires_at) <= now) {
    return { ok: false, status: 401, error: "Authorization code has expired or does not match client context." };
  }
  const computedChallenge = computePkceS256Challenge(params.codeVerifier);
  const aBuf = Buffer.from(computedChallenge, "utf8");
  const bBuf = Buffer.from(String(consumedRow.code_challenge), "utf8");
  if (aBuf.length !== bBuf.length || !crypto3.timingSafeEqual(aBuf, bBuf)) {
    await logSecurityEvent({
      actorId: consumedRow.user_id,
      eventType: "NATIVE_PKCE_VERIFICATION_FAILED",
      severity: "high",
      ipHash: getIpHash(params.req),
      userAgent: getUserAgentLabel(params.req)
    });
    return { ok: false, status: 401, error: "PKCE code verifier validation failed." };
  }
  const [{ data: profile }, settings] = await Promise.all([
    db.from("profiles").select("id, email, role, status").eq("id", consumedRow.user_id).maybeSingle(),
    getCachedInstitutionSettings()
  ]);
  if (!profile || profile.status !== "active") {
    return { ok: false, status: 403, error: "User account is no longer active." };
  }
  const aalLevel = consumedRow.aal_level === "aal2" ? "aal2" : "aal1";
  const requireAdminMfa = settings?.require_admin_mfa !== false;
  if (profile.role === "admin" && requireAdminMfa && aalLevel !== "aal2") {
    return { ok: false, status: 403, error: "Administrator AAL2 MFA is required." };
  }
  const createdSess = await createServerSession({
    req: params.req,
    res: params.res,
    userId: profile.id,
    channel: "native_bearer",
    aalLevel,
    isRestricted: false,
    rememberMe: true,
    idleMinutes: NATIVE_ACCESS_IDLE_MINUTES,
    maxHours: NATIVE_ACCESS_MAX_HOURS
  });
  if (!createdSess.accessToken) {
    return { ok: false, status: 500, error: "Failed to issue native session token." };
  }
  const rawRefresh = generateOpaqueToken(48);
  const refreshHash = hashToken(`nref:${rawRefresh}`);
  const familyId = crypto3.randomUUID();
  const refreshExpires = new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 864e5).toISOString();
  const cleanKeyId = params.keystoreKeyId ? params.keystoreKeyId.trim().slice(0, 128) : null;
  const { error: refErr } = await db.from("native_refresh_tokens").insert({
    family_id: familyId,
    user_id: profile.id,
    session_id: createdSess.sessionId,
    token_hash: refreshHash,
    keystore_key_id: cleanKeyId,
    device_label: getUserAgentLabel(params.req),
    aal_level: aalLevel,
    expires_at: refreshExpires,
    last_used_at: nowIso
  });
  if (refErr) {
    return { ok: false, status: 500, error: "Unable to persist native refresh credential." };
  }
  await logSecurityEvent({
    actorId: profile.id,
    actorEmail: profile.email,
    actorRole: profile.role,
    eventType: "NATIVE_TOKEN_ISSUED",
    severity: "info",
    aalLevel,
    ipHash: getIpHash(params.req),
    userAgent: getUserAgentLabel(params.req),
    metadata: { familyId, hasKeystoreKey: Boolean(cleanKeyId) }
  });
  return {
    ok: true,
    accessToken: createdSess.accessToken,
    refreshToken: rawRefresh,
    csrfToken: createdSess.csrfToken,
    expiresInSeconds: NATIVE_ACCESS_IDLE_MINUTES * 60,
    userId: profile.id,
    aalLevel
  };
}
async function rotateNativeRefreshToken(params) {
  if (!params.refreshToken || params.refreshToken.trim().length < 32) {
    return { ok: false, status: 401, error: "Missing or invalid refresh credential." };
  }
  const db = getServerDb();
  const tokenHash = hashToken(`nref:${params.refreshToken.trim()}`);
  const now = /* @__PURE__ */ new Date();
  const nowIso = now.toISOString();
  const { data: existing } = await db.from("native_refresh_tokens").select("*").eq("token_hash", tokenHash).maybeSingle();
  if (!existing) {
    return { ok: false, status: 401, error: "Session refresh credential not recognized." };
  }
  if (existing.rotated_at || existing.revoked_at) {
    await Promise.all([
      db.from("native_refresh_tokens").update({ revoked_at: nowIso, revoked_reason: "Refresh token reuse detected" }).eq("family_id", existing.family_id).is("revoked_at", null),
      revokeUserSessions(existing.user_id, null, "Native refresh token reuse detected"),
      logSecurityEvent({
        actorId: existing.user_id,
        eventType: "NATIVE_REFRESH_REUSE_REVOKED",
        severity: "critical",
        ipHash: getIpHash(params.req),
        userAgent: getUserAgentLabel(params.req),
        metadata: { familyId: existing.family_id, tokenId: existing.id }
      })
    ]);
    return { ok: false, status: 401, error: "Session security verification failed. Please sign in again." };
  }
  if (new Date(existing.expires_at) <= now) {
    return { ok: false, status: 401, error: "Mobile session expired. Please sign in again." };
  }
  if (existing.keystore_key_id && params.keystoreKeyId && existing.keystore_key_id !== params.keystoreKeyId.trim()) {
    return { ok: false, status: 403, error: "Hardware device key mismatch." };
  }
  const [{ data: profile }, settings] = await Promise.all([
    db.from("profiles").select("id, email, role, status").eq("id", existing.user_id).maybeSingle(),
    getCachedInstitutionSettings()
  ]);
  if (!profile || profile.status !== "active") {
    await db.from("native_refresh_tokens").update({ revoked_at: nowIso, revoked_reason: "Account inactive or suspended" }).eq("family_id", existing.family_id);
    return { ok: false, status: 403, error: "Account is suspended or inactive." };
  }
  const aalLevel = existing.aal_level === "aal2" ? "aal2" : "aal1";
  const requireAdminMfa = settings?.require_admin_mfa !== false;
  if (profile.role === "admin" && requireAdminMfa && aalLevel !== "aal2") {
    return { ok: false, status: 403, error: "Administrator AAL2 MFA is required." };
  }
  const { data: lockedOld } = await db.from("native_refresh_tokens").update({ rotated_at: nowIso, last_used_at: nowIso }).eq("id", existing.id).is("rotated_at", null).is("revoked_at", null).select("id").maybeSingle();
  if (!lockedOld) {
    return { ok: false, status: 401, error: "Concurrent refresh conflict. Please sign in again." };
  }
  const nextSess = await createServerSession({
    req: params.req,
    res: params.res,
    userId: profile.id,
    channel: "native_bearer",
    aalLevel,
    isRestricted: false,
    rememberMe: true,
    idleMinutes: NATIVE_ACCESS_IDLE_MINUTES,
    maxHours: NATIVE_ACCESS_MAX_HOURS
  });
  if (!nextSess.accessToken) {
    return { ok: false, status: 500, error: "Failed to create rotated native session." };
  }
  if (existing.session_id) {
    await db.from("auth_sessions").update({ revoked_at: nowIso, revoked_reason: "Rotated via native refresh" }).eq("id", existing.session_id).is("revoked_at", null);
  }
  const nextRawRefresh = generateOpaqueToken(48);
  const nextRefreshHash = hashToken(`nref:${nextRawRefresh}`);
  await db.from("native_refresh_tokens").insert({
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
    last_used_at: nowIso
  });
  return {
    ok: true,
    accessToken: nextSess.accessToken,
    refreshToken: nextRawRefresh,
    csrfToken: nextSess.csrfToken,
    expiresInSeconds: NATIVE_ACCESS_IDLE_MINUTES * 60,
    userId: profile.id,
    aalLevel
  };
}
async function revokeNativeRefreshToken(params) {
  const db = getServerDb();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (params.refreshToken && params.refreshToken.trim().length >= 32) {
    const tokenHash = hashToken(`nref:${params.refreshToken.trim()}`);
    const { data: row } = await db.from("native_refresh_tokens").select("family_id").eq("token_hash", tokenHash).maybeSingle();
    if (row?.family_id) {
      await db.from("native_refresh_tokens").update({ revoked_at: nowIso, revoked_reason: params.reason }).eq("family_id", row.family_id).is("revoked_at", null);
    }
  }
  if (params.userId) {
    await db.from("native_refresh_tokens").update({ revoked_at: nowIso, revoked_reason: params.reason }).eq("user_id", params.userId).is("revoked_at", null);
  }
}

// server/services/trustedDevices.ts
var DEFAULT_TRUSTED_DEVICE_DAYS = 90;
function getBrowserFamily(ua) {
  const s = ua || "";
  if (/Edg\//i.test(s)) return "Edge";
  if (/OPR\/|Opera/i.test(s)) return "Opera";
  if (/Firefox\//i.test(s)) return "Firefox";
  if (/Chrome\/|CriOS\//i.test(s)) return "Chrome";
  if (/Safari\//i.test(s) && !/Chrome\//i.test(s)) return "Safari";
  if (/node|curl|playwright|headless/i.test(s)) return "Automation";
  return "Other";
}
function parseUserAgentSummary(ua) {
  const browser = getBrowserFamily(ua);
  let os = "Browser";
  if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";
  return browser === "Other" ? `${os} Browser` : `${browser} on ${os}`;
}
function trustedDeviceCacheKey(userId, tokenHash) {
  return `${getRedisKeyPrefix()}:td:${userId}:${tokenHash}`;
}
function resolveTtlDays(rawDays) {
  const n = Number(rawDays ?? DEFAULT_TRUSTED_DEVICE_DAYS);
  if (!Number.isFinite(n)) return DEFAULT_TRUSTED_DEVICE_DAYS;
  return Math.min(365, Math.max(1, Math.floor(n)));
}
async function verifyStudentTrustedDevice(params) {
  const cookies = parseCookies(params.req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  if (!rawToken || rawToken.trim().length < 20) {
    return { trusted: false, reason: "no_cookie" };
  }
  if ((params.recentFailCount ?? 0) >= 3) {
    return { trusted: false, reason: "suspicious_activity" };
  }
  const tokenHash = hashToken(rawToken);
  const currentFamily = getBrowserFamily(params.ua);
  const cacheKey = trustedDeviceCacheKey(params.userId, tokenHash);
  const nowMs = Date.now();
  const cached = await redisGetJson(cacheKey);
  if (cached && cached.userId === params.userId) {
    if (cached.expiresAtMs <= nowMs) {
      await redisDeleteKeys([cacheKey]);
      return { trusted: false, reason: "expired" };
    }
    if (cached.browserFamily !== "Other" && currentFamily !== "Other" && cached.browserFamily !== currentFamily) {
      return { trusted: false, reason: "browser_mismatch" };
    }
    return {
      trusted: true,
      deviceId: cached.id,
      tokenHash,
      expiresAtIso: new Date(cached.expiresAtMs).toISOString(),
      isAttendanceApproved: Boolean(cached.isAttendanceApproved)
    };
  }
  const db = getServerDb();
  const { data: row } = await db.from("trusted_devices").select(
    "id, user_id, device_label, user_agent_summary, expires_at, revoked_at, is_trusted, is_attendance_approved, attendance_device_revoked_at"
  ).eq("token_hash", tokenHash).eq("user_id", params.userId).maybeSingle();
  if (!row) {
    return { trusted: false, reason: "not_found" };
  }
  if (!row.is_trusted || row.revoked_at) {
    return { trusted: false, reason: "revoked" };
  }
  const expiresAtMs = row.expires_at ? new Date(row.expires_at).getTime() : 0;
  if (!expiresAtMs || expiresAtMs <= nowMs) {
    return { trusted: false, reason: "expired" };
  }
  const storedFamily = getBrowserFamily(String(row.user_agent_summary || row.device_label || ""));
  if (storedFamily !== "Other" && currentFamily !== "Other" && storedFamily !== currentFamily) {
    return { trusted: false, reason: "browser_mismatch" };
  }
  const isAttendanceApproved = Boolean(row.is_attendance_approved && !row.attendance_device_revoked_at);
  const remainingSec = Math.max(1, Math.min(300, Math.floor((expiresAtMs - nowMs) / 1e3)));
  await redisSetJson(
    cacheKey,
    {
      id: row.id,
      userId: params.userId,
      browserFamily: storedFamily,
      expiresAtMs,
      isAttendanceApproved
    },
    remainingSec
  );
  return {
    trusted: true,
    deviceId: row.id,
    tokenHash,
    expiresAtIso: new Date(expiresAtMs).toISOString(),
    isAttendanceApproved
  };
}
async function issueOrRotateStudentTrustedDevice(params) {
  const db = getServerDb();
  const ua = getUserAgentLabel(params.req);
  const ipHash = getIpHash(params.req);
  const effectiveTtlDays = resolveTtlDays(params.ttlDays);
  const nowDt = /* @__PURE__ */ new Date();
  const nowIso = nowDt.toISOString();
  const rawToken = generateOpaqueToken(32);
  const newTokenHash = hashToken(rawToken);
  const expiresAtIso = params.verifiedOtpNow || !params.existingExpiresAtIso ? new Date(nowDt.getTime() + effectiveTtlDays * 864e5).toISOString() : params.existingExpiresAtIso;
  const remainingSec = Math.max(60, Math.floor((new Date(expiresAtIso).getTime() - nowDt.getTime()) / 1e3));
  const summary = parseUserAgentSummary(ua);
  const family = getBrowserFamily(ua);
  const deviceHash = sha256Hex(`td:${params.userId}:${params.deviceFingerprint || summary}:${Date.now()}:${rawToken.slice(0, 8)}`);
  if (params.existingDeviceId) {
    if (params.oldTokenHash) {
      await redisDeleteKeys([trustedDeviceCacheKey(params.userId, params.oldTokenHash)]);
    }
    const { data: updated } = await db.from("trusted_devices").update({
      token_hash: newTokenHash,
      device_label: summary,
      user_agent_summary: ua,
      last_ip_hash: ipHash,
      last_seen_at: nowIso
    }).eq("id", params.existingDeviceId).eq("user_id", params.userId).select("id, is_attendance_approved, attendance_device_revoked_at").maybeSingle();
    const rotatedAttApproved = Boolean(
      updated?.is_attendance_approved && !updated?.attendance_device_revoked_at
    );
    await redisSetJson(
      trustedDeviceCacheKey(params.userId, newTokenHash),
      {
        id: updated?.id ?? params.existingDeviceId,
        userId: params.userId,
        browserFamily: family,
        expiresAtMs: new Date(expiresAtIso).getTime(),
        isAttendanceApproved: rotatedAttApproved
      },
      Math.min(300, remainingSec)
    );
    appendSetCookieHeader(params.res, buildTrustedDeviceCookie(rawToken, remainingSec, params.req));
    return { deviceId: updated?.id ?? params.existingDeviceId, expiresAtIso };
  }
  const { data: inserted } = await db.from("trusted_devices").insert({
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
    revoked_reason: null
  }).select("id").maybeSingle();
  const cacheEntry = null;
  void cacheEntry;
  if (inserted?.id) {
    const isAttApp = Boolean(inserted.is_attendance_approved);
    await redisSetJson(
      trustedDeviceCacheKey(params.userId, newTokenHash),
      {
        id: inserted.id,
        userId: params.userId,
        browserFamily: family,
        expiresAtMs: new Date(expiresAtIso).getTime(),
        isAttendanceApproved: isAttApp
      },
      Math.min(300, remainingSec)
    );
  }
  appendSetCookieHeader(params.res, buildTrustedDeviceCookie(rawToken, remainingSec, params.req));
  return { deviceId: inserted?.id ?? null, expiresAtIso };
}
async function forgetCurrentTrustedDevice(req, res, userId, reason = "User forgot current device") {
  const cookies = parseCookies(req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  appendSetCookieHeader(res, clearTrustedDeviceCookie(req));
  if (!rawToken || rawToken.trim().length < 20) return false;
  const tokenHash = hashToken(rawToken);
  const db = getServerDb();
  let query = db.from("trusted_devices").update({
    is_trusted: false,
    revoked_at: (/* @__PURE__ */ new Date()).toISOString(),
    revoked_reason: reason,
    is_attendance_approved: false,
    attendance_device_revoked_at: (/* @__PURE__ */ new Date()).toISOString(),
    attendance_device_revoked_reason: reason
  }).eq("token_hash", tokenHash).is("revoked_at", null);
  if (userId) {
    query = query.eq("user_id", userId);
    await redisDeleteKeys([trustedDeviceCacheKey(userId, tokenHash)]);
  }
  const { data } = await query.select("id, user_id").maybeSingle();
  if (!userId && data?.user_id) {
    await redisDeleteKeys([trustedDeviceCacheKey(data.user_id, tokenHash)]);
  }
  return Boolean(data);
}
async function revokeTrustedDevicesForUser(userId, reason, exceptDeviceId) {
  const db = getServerDb();
  let sel = db.from("trusted_devices").select("id, token_hash").eq("user_id", userId).eq("is_trusted", true).is("revoked_at", null);
  if (exceptDeviceId) {
    sel = sel.neq("id", exceptDeviceId);
  }
  const { data: activeRows } = await sel;
  const rows = activeRows ?? [];
  if (rows.length === 0) return 0;
  const cacheKeys = rows.filter((r) => Boolean(r.token_hash)).map((r) => trustedDeviceCacheKey(userId, r.token_hash));
  let upd = db.from("trusted_devices").update({
    is_trusted: false,
    revoked_at: (/* @__PURE__ */ new Date()).toISOString(),
    revoked_reason: reason,
    is_attendance_approved: false,
    attendance_device_revoked_at: (/* @__PURE__ */ new Date()).toISOString(),
    attendance_device_revoked_reason: reason
  }).eq("user_id", userId).eq("is_trusted", true).is("revoked_at", null);
  if (exceptDeviceId) {
    upd = upd.neq("id", exceptDeviceId);
  }
  await Promise.all([
    upd,
    cacheKeys.length > 0 ? redisDeleteKeys(cacheKeys) : Promise.resolve(0)
  ]);
  return rows.length;
}
async function revokeTrustedDeviceById(req, res, userId, deviceId, reason = "Removed by user") {
  const cookies = parseCookies(req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  const currentHash = rawToken && rawToken.trim().length >= 20 ? hashToken(rawToken) : null;
  const db = getServerDb();
  const { data: target } = await db.from("trusted_devices").select("id, token_hash").eq("id", deviceId).eq("user_id", userId).is("revoked_at", null).maybeSingle();
  if (!target) {
    return { revoked: false, wasCurrent: false };
  }
  const wasCurrent = Boolean(currentHash && target.token_hash && currentHash === target.token_hash);
  await Promise.all([
    db.from("trusted_devices").update({
      is_trusted: false,
      revoked_at: (/* @__PURE__ */ new Date()).toISOString(),
      revoked_reason: reason,
      is_attendance_approved: false,
      attendance_device_revoked_at: (/* @__PURE__ */ new Date()).toISOString(),
      attendance_device_revoked_reason: reason
    }).eq("id", deviceId).eq("user_id", userId),
    target.token_hash ? redisDeleteKeys([trustedDeviceCacheKey(userId, target.token_hash)]) : Promise.resolve(0)
  ]);
  if (wasCurrent) {
    appendSetCookieHeader(res, clearTrustedDeviceCookie(req));
  }
  return { revoked: true, wasCurrent };
}
async function listTrustedDevicesForUser(req, userId) {
  const cookies = parseCookies(req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  const currentHash = rawToken && rawToken.trim().length >= 20 ? hashToken(rawToken) : null;
  const db = getServerDb();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const { data } = await db.from("trusted_devices").select(
    "id, device_label, user_agent_summary, first_seen_at, last_seen_at, expires_at, token_hash, is_attendance_approved, attendance_approved_at, attendance_device_revoked_at"
  ).eq("user_id", userId).eq("is_trusted", true).is("revoked_at", null).not("token_hash", "is", null).gt("expires_at", nowIso).order("last_seen_at", { ascending: false });
  return (data ?? []).map((row) => ({
    id: row.id,
    deviceLabel: row.device_label || parseUserAgentSummary(row.user_agent_summary || ""),
    userAgentSummary: row.user_agent_summary || row.device_label || "Browser Device",
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    isCurrent: Boolean(currentHash && row.token_hash && currentHash === row.token_hash),
    isAttendanceApproved: Boolean(row.is_attendance_approved && !row.attendance_device_revoked_at),
    attendanceApprovedAt: row.attendance_approved_at ?? null
  }));
}
async function verifyApprovedAttendanceDevice(params) {
  const cookies = parseCookies(params.req);
  const rawToken = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  if (!rawToken || rawToken.trim().length < 20) {
    return {
      approved: false,
      code: "NO_DEVICE_COOKIE",
      error: "No trusted device credential found in this browser. Sign in with Email OTP first."
    };
  }
  const verified = await verifyStudentTrustedDevice({ req: params.req, userId: params.userId, ua: params.ua });
  if (!verified.trusted) {
    if (verified.reason === "not_found") {
      const tokenHash = hashToken(rawToken);
      const db = getServerDb();
      const { data: foreign } = await db.from("trusted_devices").select("id, user_id").eq("token_hash", tokenHash).maybeSingle();
      if (foreign && foreign.user_id !== params.userId) {
        return {
          approved: false,
          code: "BOUND_TO_OTHER_STUDENT",
          error: "This device credential is bound to another student account. Sign out cleanly and authenticate your own device."
        };
      }
    }
    if (verified.reason === "browser_mismatch") {
      return {
        approved: false,
        code: "BROWSER_MISMATCH",
        error: "Browser signature changed. Re-verify this device before marking attendance."
      };
    }
    return {
      approved: false,
      code: "DEVICE_NOT_TRUSTED",
      error: "This browser is not currently a verified trusted device."
    };
  }
  if (!verified.isAttendanceApproved) {
    return {
      approved: false,
      code: "ATTENDANCE_NOT_APPROVED",
      deviceId: verified.deviceId,
      error: "This browser is trusted for login, but not yet approved as your registered attendance device."
    };
  }
  return { approved: true, deviceId: verified.deviceId, tokenHash: verified.tokenHash };
}
async function inspectAndRegisterAttendanceDevice(params) {
  const verified = await verifyStudentTrustedDevice({ req: params.req, userId: params.userId, ua: params.ua });
  if (!verified.trusted) {
    return {
      ok: false,
      code: "DEVICE_NOT_TRUSTED",
      error: "Verify this browser with Email OTP sign-in before registering it as an attendance device."
    };
  }
  if (verified.isAttendanceApproved) {
    return { ok: true, code: "ALREADY_APPROVED", deviceId: verified.deviceId };
  }
  const db = getServerDb();
  if (params.deviceFingerprint && params.deviceFingerprint.trim().length >= 8) {
    const devHash = sha256Hex(`dev:${params.deviceFingerprint.trim()}`);
    const { data: conflict } = await db.from("trusted_devices").select("id, user_id").eq("device_hash", devHash).neq("user_id", params.userId).eq("is_trusted", true).eq("is_attendance_approved", true).is("revoked_at", null).is("attendance_device_revoked_at", null).maybeSingle();
    if (conflict) {
      return {
        ok: false,
        code: "BOUND_TO_OTHER_STUDENT",
        error: "This device is already registered as an attendance device for another student. Request teacher or administrator approval to transfer it."
      };
    }
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const { count: currentApprovedCount } = await db.from("trusted_devices").select("id", { count: "exact", head: true }).eq("user_id", params.userId).eq("is_trusted", true).eq("is_attendance_approved", true).is("revoked_at", null).is("attendance_device_revoked_at", null).gt("expires_at", nowIso);
  if ((currentApprovedCount ?? 0) >= Math.max(1, params.maxApprovedDevices)) {
    return {
      ok: false,
      code: "APPROVAL_REQUIRED",
      deviceId: verified.deviceId,
      error: `Your account already has ${currentApprovedCount} approved attendance device(s) (limit: ${params.maxApprovedDevices}). Submit a device replacement request for teacher or admin approval.`
    };
  }
  const { error: updErr } = await db.from("trusted_devices").update({
    is_attendance_approved: true,
    attendance_approved_at: nowIso,
    attendance_approved_by: params.userId,
    attendance_device_revoked_at: null,
    attendance_device_revoked_reason: null
  }).eq("id", verified.deviceId).eq("user_id", params.userId);
  if (updErr) {
    return { ok: false, code: "DEVICE_NOT_TRUSTED", error: "Unable to approve current device." };
  }
  await redisDeleteKeys([trustedDeviceCacheKey(params.userId, verified.tokenHash)]);
  return { ok: true, code: "APPROVED", deviceId: verified.deviceId };
}
async function inspectNativeKeystoreDeviceStatus(params) {
  const cleanKey = params.keystoreKeyId?.trim();
  if (!cleanKey) {
    return { state: "key_required", deviceId: null };
  }
  const db = getServerDb();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const { data: ownRow } = await db.from("trusted_devices").select("id, is_trusted, is_attendance_approved, revoked_at, attendance_device_revoked_at, expires_at").eq("user_id", params.userId).eq("device_platform", "android_native").eq("keystore_key_id", cleanKey).maybeSingle();
  if (ownRow && ownRow.is_trusted && !ownRow.revoked_at && !ownRow.attendance_device_revoked_at && (!ownRow.expires_at || new Date(ownRow.expires_at).toISOString() > nowIso)) {
    if (ownRow.is_attendance_approved) {
      return { state: "approved", deviceId: ownRow.id };
    }
  }
  const { count } = await db.from("trusted_devices").select("id", { count: "exact", head: true }).eq("user_id", params.userId).eq("is_trusted", true).eq("is_attendance_approved", true).is("revoked_at", null).is("attendance_device_revoked_at", null);
  const limit = Math.min(5, Math.max(1, params.maxApprovedDevices));
  return {
    state: (count ?? 0) < limit ? "unregistered_eligible" : "limit_reached_needs_approval",
    deviceId: ownRow?.id ?? null
  };
}
async function registerOrInspectNativeKeystoreDevice(params) {
  const cleanKeyId = params.keystoreKeyId.trim();
  const cleanSpki = params.publicKeySpkiBase64.trim();
  if (!cleanKeyId || cleanKeyId.length > 128) {
    return { ok: false, code: "INVALID_KEY_PROOF", error: "Invalid hardware device key identifier." };
  }
  const sigCheck = verifyKeystoreEcdsaSignature({
    publicKeySpkiBase64: cleanSpki,
    challenge: params.proofChallenge,
    signatureBase64: params.signatureBase64
  });
  if (!sigCheck.ok) {
    return { ok: false, code: "INVALID_KEY_PROOF", error: sigCheck.error ?? "Cryptographic key proof failed." };
  }
  const db = getServerDb();
  const nowDt = /* @__PURE__ */ new Date();
  const nowIso = nowDt.toISOString();
  const expiresAtIso = new Date(nowDt.getTime() + DEFAULT_TRUSTED_DEVICE_DAYS * 864e5).toISOString();
  const label = (params.deviceLabel?.trim() || `Attendify Android (${params.hardwareBacked ? "Hardware Keystore" : "Android Keystore"})`).slice(0, 120);
  const { data: foreign } = await db.from("trusted_devices").select("id, user_id").eq("keystore_key_id", cleanKeyId).neq("user_id", params.userId).is("revoked_at", null).is("attendance_device_revoked_at", null).maybeSingle();
  if (foreign) {
    return {
      ok: false,
      code: "BOUND_TO_OTHER_STUDENT",
      error: "This physical Android device key is already bound to another student account. Request teacher or administrator approval to transfer it."
    };
  }
  const { data: existingOwn } = await db.from("trusted_devices").select("id, is_attendance_approved, revoked_at, attendance_device_revoked_at").eq("user_id", params.userId).eq("keystore_key_id", cleanKeyId).maybeSingle();
  if (existingOwn && existingOwn.is_attendance_approved && !existingOwn.revoked_at && !existingOwn.attendance_device_revoked_at) {
    return { ok: true, code: "ALREADY_APPROVED", deviceId: existingOwn.id };
  }
  const { count: currentApprovedCount } = await db.from("trusted_devices").select("id", { count: "exact", head: true }).eq("user_id", params.userId).eq("is_trusted", true).eq("is_attendance_approved", true).is("revoked_at", null).is("attendance_device_revoked_at", null);
  const canAutoApprove = (currentApprovedCount ?? 0) < Math.max(1, params.maxApprovedDevices);
  const deviceHash = sha256Hex(`android_ks:${params.userId}:${cleanKeyId}`);
  if (existingOwn) {
    await db.from("trusted_devices").update({
      device_platform: "android_native",
      device_public_key_spki: cleanSpki,
      hardware_backed: Boolean(params.hardwareBacked),
      security_level: params.securityLevel?.slice(0, 48) ?? null,
      key_bound_at: nowIso,
      device_label: label,
      user_agent_summary: `Attendify Android APK (${params.hardwareBacked ? "Hardware Keystore" : "Keystore"})`,
      is_trusted: true,
      revoked_at: null,
      revoked_reason: null,
      expires_at: expiresAtIso,
      is_attendance_approved: canAutoApprove,
      attendance_approved_at: canAutoApprove ? nowIso : null,
      attendance_approved_by: canAutoApprove ? params.userId : null,
      attendance_device_revoked_at: null,
      attendance_device_revoked_reason: null,
      last_seen_at: nowIso
    }).eq("id", existingOwn.id);
    if (!canAutoApprove) {
      return {
        ok: false,
        code: "APPROVAL_REQUIRED",
        deviceId: existingOwn.id,
        error: `Your account already has ${currentApprovedCount} approved attendance device(s) (limit: ${params.maxApprovedDevices}). Submit a replacement request for teacher or admin approval.`
      };
    }
    return { ok: true, code: "APPROVED", deviceId: existingOwn.id };
  }
  const { data: inserted, error: insErr } = await db.from("trusted_devices").insert({
    user_id: params.userId,
    device_hash: deviceHash,
    device_label: label,
    user_agent_summary: `Attendify Android APK (${params.hardwareBacked ? "Hardware Keystore" : "Keystore"})`,
    device_platform: "android_native",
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
    last_seen_at: nowIso
  }).select("id").single();
  if (insErr || !inserted) {
    return { ok: false, code: "INVALID_KEY_PROOF", error: "Unable to bind Android Keystore device." };
  }
  if (!canAutoApprove) {
    return {
      ok: false,
      code: "APPROVAL_REQUIRED",
      deviceId: inserted.id,
      error: `Your account already has ${currentApprovedCount} approved attendance device(s) (limit: ${params.maxApprovedDevices}). Submit a replacement request for teacher or admin approval.`
    };
  }
  return { ok: true, code: "APPROVED", deviceId: inserted.id };
}
async function verifyNativeKeystoreAttendanceDevice(params) {
  const cleanKeyId = params.keystoreKeyId?.trim() || "";
  if (!cleanKeyId) {
    return {
      approved: false,
      code: "KEYSTORE_KEY_REQUIRED",
      error: "Hardware-backed Android Keystore key ID is required for mobile attendance."
    };
  }
  const db = getServerDb();
  const { data: row } = await db.from("trusted_devices").select(
    "id, user_id, keystore_key_id, device_public_key_spki, hardware_backed, is_trusted, is_attendance_approved, revoked_at, attendance_device_revoked_at, expires_at"
  ).eq("keystore_key_id", cleanKeyId).maybeSingle();
  if (!row) {
    return {
      approved: false,
      code: "ATTENDANCE_NOT_APPROVED",
      error: "This Android phone is not yet registered as an approved attendance device."
    };
  }
  if (row.user_id !== params.userId) {
    return {
      approved: false,
      code: "BOUND_TO_OTHER_STUDENT",
      error: "This hardware device key is bound to another student account."
    };
  }
  if (!row.is_trusted || row.revoked_at || row.attendance_device_revoked_at) {
    return {
      approved: false,
      code: "DEVICE_REVOKED",
      error: "This Android device approval has been revoked. Request re-approval from your teacher or admin."
    };
  }
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return {
      approved: false,
      code: "DEVICE_REVOKED",
      error: "This Android device authorization has expired. Re-register this device."
    };
  }
  if (!row.is_attendance_approved) {
    return {
      approved: false,
      code: "ATTENDANCE_NOT_APPROVED",
      deviceId: row.id,
      error: "This Android device is awaiting teacher or administrator approval."
    };
  }
  if (params.requireSignature) {
    if (!row.device_public_key_spki || !params.challenge || !params.signatureBase64) {
      return {
        approved: false,
        code: "KEYSTORE_SIGNATURE_INVALID",
        deviceId: row.id,
        error: "Cryptographic Android Keystore assertion signature is required."
      };
    }
    const sigRes = verifyKeystoreEcdsaSignature({
      publicKeySpkiBase64: row.device_public_key_spki,
      challenge: params.challenge,
      signatureBase64: params.signatureBase64
    });
    if (!sigRes.ok) {
      return {
        approved: false,
        code: "KEYSTORE_SIGNATURE_INVALID",
        deviceId: row.id,
        error: sigRes.error ?? "Android Keystore signature verification failed."
      };
    }
  }
  return {
    approved: true,
    deviceId: row.id,
    keystoreKeyId: cleanKeyId,
    hardwareBacked: Boolean(row.hardware_backed)
  };
}

// server/services/otp.ts
import crypto4 from "node:crypto";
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
  const challengeId = crypto4.randomUUID();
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
async function fetchRoleContextForUser(db, role, userId, status, isRestricted = false) {
  if (status === "active" && !isRestricted) {
    if (role === "teacher") {
      const { data } = await db.from("teachers").select("id, profile_id, faculty_id, department_id, designation, approval_status, is_active, can_approve_leaves, can_edit_within_window, class_teacher_course_id, class_teacher_year, department:departments(id, name, code)").eq("profile_id", userId).maybeSingle();
      return { teacher: data ?? null, student: null, hodDepartments: [], parentLinks: [], application: null };
    }
    if (role === "student") {
      const { data } = await db.from("students").select("id, profile_id, full_name, email, roll_number, prn_number, course_id, academic_year_id, semester_id, division_id, batch_id, verification_status, is_active, avatar_url, graduation_status, course:courses(id, name, code), academic_year:academic_years(id, label), semester:semesters(id, name, semester_number), division:divisions(id, name), batch:batches(id, name)").eq("profile_id", userId).maybeSingle();
      return { teacher: null, student: data ?? null, hodDepartments: [], parentLinks: [], application: null };
    }
    if (role === "hod") {
      const { data } = await db.from("hod_departments").select("id, profile_id, department_id, department:departments(id, name, code)").eq("profile_id", userId);
      return { teacher: null, student: null, hodDepartments: data ?? [], parentLinks: [], application: null };
    }
    if (role === "parent") {
      const { data } = await db.from("parent_student_links").select("id, parent_profile_id, student_id, verification_status, student:students(id, full_name, roll_number, prn_number, course:courses(id, name, code), semester:semesters(id, name, semester_number), division:divisions(id, name))").eq("parent_profile_id", userId).eq("verification_status", "verified");
      return { teacher: null, student: null, hodDepartments: [], parentLinks: data ?? [], application: null };
    }
    return { teacher: null, student: null, hodDepartments: [], parentLinks: [], application: null };
  }
  if (role === "student") {
    const { data } = await db.from("student_registration_applications").select("id, application_ref, status, created_at, submitted_at, reviewed_at, rejection_reason, info_request_note, email_verified_at, password_set_at").eq("user_id", userId).maybeSingle();
    return { teacher: null, student: null, hodDepartments: [], parentLinks: [], application: data ?? null };
  }
  return { teacher: null, student: null, hodDepartments: [], parentLinks: [], application: null };
}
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
    const roleContext = await fetchRoleContextForUser(
      db2,
      profile.role,
      profile.id,
      profile.status,
      session.isRestricted
    );
    sendJson(res, 200, {
      authenticated: !session.isRestricted,
      restricted: session.isRestricted,
      pendingChallengeId: session.pendingChallengeId,
      csrfToken: session.csrfToken,
      aalLevel: session.aalLevel,
      hasVerifiedMfa: session.hasVerifiedMfa,
      profile,
      teacher: roleContext.teacher,
      student: roleContext.student,
      hodDepartments: roleContext.hodDepartments,
      parentLinks: roleContext.parentLinks,
      settings,
      application: roleContext.application
    });
    return true;
  }
  const db = getServerDb();
  if (cfg.usesAmplify && subPath === "/teacher-invite" && req.method === "POST") {
    const body = await readJsonBody(req);
    const token = String(body.token || "").trim();
    const password = String(body.password || "");
    const strength = isStrongServerPassword(password);
    if (!strength.ok || !token || token.length > 256) return sendJson(res, 400, { error: strength.error || "Invalid invitation" }), true;
    if (!(await consumeRateLimit("invite:" + ipHash, 20, 3600, 600)).allowed)
      return sendJson(res, 429, { error: "Too many requests" }), true;
    const { data: invite } = await db.from("teacher_invitations").select("id,email,full_name").eq("invite_token", token).eq("status", "pending").gt("expires_at", (/* @__PURE__ */ new Date()).toISOString()).maybeSingle();
    if (!invite) return sendJson(res, 400, { error: "Invalid or expired invitation" }), true;
    const email = invite.email.trim().toLowerCase();
    if (!body.challengeId) {
      const challenge = await createOtpChallenge({ purpose: "sensitive_action", email, metadata: { inviteId: invite.id }, req });
      if (!challenge.ok || !challenge.otp || !challenge.challengeId)
        return sendJson(res, 429, { error: challenge.error || "Please wait before retrying" }), true;
      const mail = await sendTransactionalEmail({
        recipientEmail: email,
        recipientName: invite.full_name,
        templateKey: "verification_otp",
        variables: { firstName: invite.full_name.split(" ")[0], otp: challenge.otp },
        idempotencyKey: "teacher_invite:" + challenge.challengeId
      });
      if (mail.status !== "accepted") return sendJson(res, 502, { error: "Verification email failed" }), true;
      return sendJson(res, 200, { challengeId: challenge.challengeId }), true;
    }
    const verified = await verifyOtpChallenge({ challengeId: String(body.challengeId), purpose: "sensitive_action", email, otp: String(body.otp || "") });
    const meta = verified.challenge?.metadata;
    if (!verified.ok || meta?.inviteId !== invite.id) return sendJson(res, 400, { error: verified.error || "Invalid challenge" }), true;
    const { error } = await db.rpc("activate_invited_teacher", {
      p_token: token,
      p_email: email,
      p_hash: await hashPasswordArgon2id(password)
    });
    if (error) return sendJson(res, 409, { error: "Account or invitation conflict. Contact the administrator." }), true;
    return sendJson(res, 201, { ok: true }), true;
  }
  if (subPath === "/register/start" && req.method === "POST") {
    const body = await readJsonBody(req);
    const parsed = StartRegistrationSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: "Please complete all required student and academic details accurately." }), true;
    }
    const email = parsed.data.email.toLowerCase();
    const prn = parsed.data.prnNumber.trim();
    const [turnstile, existingProfileRes, existingPrnRes] = await Promise.all([
      verifyTurnstileServer(parsed.data.turnstileToken, req, { expectedAction: "register_start" }),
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
    const turnstile = await verifyTurnstileServer(body.turnstileToken, req, { expectedAction: "register_resend" });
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
    const userId = crypto5.randomUUID();
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const applicationRef = `APP-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`;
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
      })
    ]);
    runInBackground(
      async () => {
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
      }
    );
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
    const [redisCounts, profileRes, settings, parallelTurnstile] = await Promise.all([
      redisPeekRateBuckets([ipBucketKey, failBucketKey]),
      db.from("profiles").select(
        "id, email, full_name, role, avatar_url, phone, status, notification_preferences, must_change_password, email_verified_at, password_set_at, login_email_verification_enabled, mfa_enrolled_at, auth_credentials(password_hash, hash_algorithm), mfa_totp_factors(id, verified_at)"
      ).eq("email", email).maybeSingle(),
      getInstitutionSettingsWithRedis(),
      parsed.data.turnstileToken ? verifyTurnstileServer(parsed.data.turnstileToken, req, { expectedAction: "login" }) : Promise.resolve(null)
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
    if (settings?.enable_turnstile !== false) {
      const turnstile = parallelTurnstile ?? await verifyTurnstileServer(parsed.data.turnstileToken, req, { expectedAction: "login" });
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
      await Promise.all([
        consumeRateLimit(ipBucketKey, 350, 900, 300),
        consumeRateLimit(failBucketKey, 5, 900, 120),
        logSecurityEvent({
          actorEmail: email,
          eventType: "LOGIN_FAILED_UNKNOWN",
          outcome: "failure",
          severity: "warning",
          ipHash,
          userAgent: ua
        })
      ]);
      return sendJson(res, 401, {
        error: genericFail,
        captchaRequired: recentFailCount + 1 >= 3
      }), true;
    }
    const { auth_credentials: embeddedCred, mfa_totp_factors: embeddedMfa, ...profile } = rawProfile;
    const credObj = Array.isArray(embeddedCred) ? embeddedCred[0] : embeddedCred;
    const hasVerifiedMfa = Array.isArray(embeddedMfa) ? embeddedMfa.some((f) => Boolean(f?.verified_at)) : Boolean(embeddedMfa?.verified_at);
    let passwordValid = false;
    if (credObj?.password_hash) {
      passwordValid = await verifyPasswordArgon2id(parsed.data.password, credObj.password_hash);
    } else if (!cfg.usesAmplify && cfg.supabaseUrl && (cfg.supabaseAnonKey || cfg.supabaseSecretKey)) {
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
        consumeRateLimit(ipBucketKey, 350, 900, 300),
        logSecurityEvent({
          actorId: profile.id,
          actorEmail: email,
          actorRole: profile.role,
          eventType: "LOGIN_FAILED",
          outcome: "failure",
          severity: "warning",
          targetUserId: profile.id,
          ipHash,
          userAgent: ua
        })
      ]);
      if (failBucket.attemptCount === 5) {
        runInBackground(
          () => sendTransactionalEmail({
            recipientEmail: email,
            recipientName: profile.full_name,
            templateKey: "security_incident_warning",
            variables: {
              firstName: profile.full_name.split(/\s+/)[0] || "User",
              detectedAt: (/* @__PURE__ */ new Date()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
            },
            idempotencyKey: `sec_warn:${profile.id}:${Math.floor(Date.now() / 36e5)}`
          }),
          { label: "security_incident_warning" }
        );
      }
      return sendJson(res, 401, {
        error: genericFail,
        captchaRequired: failBucket.attemptCount >= 3
      }), true;
    }
    if (["suspended", "inactive", "disabled"].includes(profile.status)) {
      await logSecurityEvent({
        actorId: profile.id,
        actorEmail: email,
        actorRole: profile.role,
        eventType: "LOGIN_BLOCKED_ACCOUNT_STATUS",
        outcome: "blocked",
        severity: "warning",
        targetUserId: profile.id,
        ipHash,
        userAgent: ua,
        metadata: { status: profile.status }
      });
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
    const isStudentRole = profile.role === "student";
    const deviceHash = sha256Hex(`dev:${profile.id}:${parsed.data.deviceFingerprint || ua}`);
    const emailPolicy = String(settings?.require_login_email_verification_policy ?? "new_device");
    const trustTtlDays = Number(settings?.student_trusted_device_days ?? 90);
    const shouldCheckDeviceForOtp = !skipLoginEmailChallenge && Boolean(cfg.brevoApiKey && cfg.brevoSenderEmail) && (emailPolicy === "every_login" || emailPolicy === "new_device" || Boolean(profile.login_email_verification_enabled));
    const fetchRoleEntity = () => profile.role === "teacher" ? db.from("teachers").select("id, profile_id, faculty_id, department_id, designation, approval_status, is_active, can_approve_leaves, can_edit_within_window, class_teacher_course_id, class_teacher_year, department:departments(id, name, code)").eq("profile_id", profile.id).maybeSingle() : profile.role === "student" ? db.from("students").select("id, profile_id, full_name, email, roll_number, prn_number, course_id, academic_year_id, semester_id, division_id, batch_id, verification_status, is_active, avatar_url, graduation_status, course:courses(id, name, code), academic_year:academic_years(id, label), semester:semesters(id, name, semester_number), division:divisions(id, name), batch:batches(id, name)").eq("profile_id", profile.id).maybeSingle() : profile.role === "hod" ? db.from("hod_departments").select("id, profile_id, department_id, department:departments(id, name, code)").eq("profile_id", profile.id) : profile.role === "parent" ? db.from("parent_student_links").select("id, parent_profile_id, student_id, verification_status, student:students(id, full_name, roll_number, prn_number, course:courses(id, name, code), semester:semesters(id, name, semester_number), division:divisions(id, name))").eq("parent_profile_id", profile.id).eq("verification_status", "verified") : Promise.resolve({ data: null });
    let roleSubRes;
    let fullSess;
    let isNewDevice = false;
    let trustedDeviceUsed = false;
    const nowDt = /* @__PURE__ */ new Date();
    const nowIso = nowDt.toISOString();
    if (skipLoginEmailChallenge) {
      const [sessCreated, roleRes] = await Promise.all([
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
        fetchRoleEntity(),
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
        })
      ]);
      fullSess = sessCreated;
      roleSubRes = roleRes;
    } else if (isStudentRole) {
      const [trustedCheck, roleRes] = await Promise.all([
        shouldCheckDeviceForOtp ? verifyStudentTrustedDevice({
          req,
          userId: profile.id,
          ua,
          recentFailCount
        }) : Promise.resolve({ trusted: false, reason: "no_cookie" }),
        fetchRoleEntity()
      ]);
      roleSubRes = roleRes;
      const trustedStudentDeviceValid = trustedCheck.trusted === true;
      trustedDeviceUsed = trustedStudentDeviceValid;
      isNewDevice = !trustedStudentDeviceValid;
      const requireEmailChallenge = Boolean(cfg.brevoApiKey && cfg.brevoSenderEmail) && (emailPolicy === "every_login" || Boolean(profile.login_email_verification_enabled) || emailPolicy === "new_device" && !trustedStudentDeviceValid);
      if (requireEmailChallenge) {
        const otpRes = await createOtpChallenge({
          purpose: "login",
          email,
          userId: profile.id,
          metadata: {
            deviceHash,
            deviceFingerprint: parsed.data.deviceFingerprint ?? "",
            rememberMe: parsed.data.rememberMe,
            deviceLabel: ua,
            reason: trustedCheck.trusted ? "policy_reverify" : trustedCheck.reason
          },
          req
        });
        if (!otpRes.ok || !otpRes.challengeId || !otpRes.otp) {
          return sendJson(res, otpRes.retryAfterSeconds ? 429 : 503, {
            error: otpRes.error ?? "Unable to initialize verification code. Please try again shortly.",
            ...otpRes.retryAfterSeconds ? { retryAfterSeconds: otpRes.retryAfterSeconds } : {}
          }), true;
        }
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
        if (emailSend.status !== "accepted") {
          return sendJson(res, 503, {
            error: "Unable to deliver verification email right now. Please try again shortly."
          }), true;
        }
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
      const [sessCreated] = await Promise.all([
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
        trustedCheck.trusted ? issueOrRotateStudentTrustedDevice({
          req,
          res,
          userId: profile.id,
          deviceFingerprint: parsed.data.deviceFingerprint,
          ttlDays: trustTtlDays,
          existingDeviceId: trustedCheck.deviceId,
          oldTokenHash: trustedCheck.tokenHash,
          existingExpiresAtIso: trustedCheck.expiresAtIso
        }) : Promise.resolve(null),
        db.from("profiles").update({ last_login_at: nowIso }).eq("id", profile.id),
        db.from("login_history").insert({
          user_id: profile.id,
          email,
          event_type: trustedStudentDeviceValid ? "login_trusted_device" : "login",
          user_agent: ua
        }),
        logSecurityEvent({
          actorId: profile.id,
          actorEmail: email,
          actorRole: profile.role,
          eventType: trustedStudentDeviceValid ? "LOGIN_SUCCESS_TRUSTED_DEVICE" : "LOGIN_SUCCESS",
          severity: "info",
          targetUserId: profile.id,
          ipHash,
          userAgent: ua,
          aalLevel: "aal1",
          metadata: trustedStudentDeviceValid ? { deviceId: trustedCheck.deviceId } : {}
        })
      ]);
      fullSess = sessCreated;
    } else {
      const [trustedRes, roleRes] = await Promise.all([
        shouldCheckDeviceForOtp ? db.from("trusted_devices").select("id").eq("user_id", profile.id).eq("device_hash", deviceHash).maybeSingle() : Promise.resolve({ data: { id: "skipped" } }),
        fetchRoleEntity()
      ]);
      roleSubRes = roleRes;
      isNewDevice = !trustedRes.data;
      const requireEmailChallenge = Boolean(cfg.brevoApiKey && cfg.brevoSenderEmail) && (emailPolicy === "every_login" || Boolean(profile.login_email_verification_enabled) || emailPolicy === "new_device" && isNewDevice);
      if (requireEmailChallenge) {
        const otpRes = await createOtpChallenge({
          purpose: "login",
          email,
          userId: profile.id,
          metadata: { deviceHash, rememberMe: parsed.data.rememberMe, deviceLabel: ua },
          req
        });
        if (!otpRes.ok || !otpRes.challengeId || !otpRes.otp) {
          return sendJson(res, otpRes.retryAfterSeconds ? 429 : 503, {
            error: otpRes.error ?? "Unable to initialize verification code. Please try again shortly.",
            ...otpRes.retryAfterSeconds ? { retryAfterSeconds: otpRes.retryAfterSeconds } : {}
          }), true;
        }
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
        if (emailSend.status !== "accepted") {
          return sendJson(res, 503, {
            error: "Unable to deliver verification email right now. Please try again shortly."
          }), true;
        }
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
      const [sessCreated] = await Promise.all([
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
        })
      ]);
      fullSess = sessCreated;
    }
    if (!skipLoginEmailChallenge && !trustedDeviceUsed && isNewDevice && cfg.brevoApiKey) {
      runInBackground(
        () => sendTransactionalEmail({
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
        }),
        { label: "login_new_device_email" }
      );
    }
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
    const [rotated, profRes, settings, roleContext] = await Promise.all([
      promoteRestrictedSession({
        req,
        res,
        sessionId: session.sessionId,
        userId: session.userId,
        aalLevel: "aal2",
        rememberMe: true
      }),
      db.from("profiles").select("id, email, full_name, role, avatar_url, phone, status, notification_preferences, must_change_password, email_verified_at, password_set_at, login_email_verification_enabled, mfa_enrolled_at, created_at").eq("id", session.userId).maybeSingle(),
      getInstitutionSettingsWithRedis(),
      fetchRoleContextForUser(db, session.role, session.userId, session.profileStatus, false),
      db.from("profiles").update({ last_login_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", session.userId),
      db.from("login_history").insert({ user_id: session.userId, email: session.email, event_type: "mfa_verified", user_agent: ua }),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "MFA_VERIFIED_AAL2",
        severity: "info",
        aalLevel: "aal2",
        ipHash,
        userAgent: ua
      })
    ]);
    sendJson(res, 200, {
      ok: true,
      role: session.role,
      aalLevel: "aal2",
      hasVerifiedMfa: true,
      csrfToken: rotated.csrfToken,
      profile: profRes.data ?? null,
      settings,
      teacher: roleContext.teacher,
      student: roleContext.student,
      hodDepartments: roleContext.hodDepartments,
      parentLinks: roleContext.parentLinks,
      application: roleContext.application
    });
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
    const challengeMeta = check.challenge?.metadata ?? {};
    const rememberMe = typeof challengeMeta.rememberMe === "boolean" ? challengeMeta.rememberMe : true;
    const settings = await getInstitutionSettingsWithRedis();
    const trustTtlDays = Number(settings?.student_trusted_device_days ?? 90);
    const [rotated, profRes, roleContext, issuedTrust] = await Promise.all([
      promoteRestrictedSession({
        req,
        res,
        sessionId: session.sessionId,
        userId: session.userId,
        aalLevel: session.aalLevel,
        rememberMe
      }),
      db.from("profiles").select("id, email, full_name, role, avatar_url, phone, status, notification_preferences, must_change_password, email_verified_at, password_set_at, login_email_verification_enabled, mfa_enrolled_at, created_at").eq("id", session.userId).maybeSingle(),
      fetchRoleContextForUser(db, session.role, session.userId, session.profileStatus, false),
      session.role === "student" ? issueOrRotateStudentTrustedDevice({
        req,
        res,
        userId: session.userId,
        deviceFingerprint: String(challengeMeta.deviceFingerprint ?? ""),
        ttlDays: trustTtlDays,
        verifiedOtpNow: true
      }) : db.from("trusted_devices").upsert(
        {
          user_id: session.userId,
          device_hash: session.deviceHash,
          device_label: ua,
          last_ip_hash: ipHash,
          last_seen_at: (/* @__PURE__ */ new Date()).toISOString()
        },
        { onConflict: "user_id,device_hash" }
      ),
      db.from("profiles").update({ last_login_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", session.userId),
      db.from("login_history").insert({
        user_id: session.userId,
        email: session.email,
        event_type: "login_email_verified",
        user_agent: ua
      }),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "LOGIN_EMAIL_VERIFIED",
        severity: "info",
        ipHash,
        userAgent: ua,
        metadata: session.role === "student" ? { trustedDeviceIssued: true } : {}
      })
    ]);
    sendJson(res, 200, {
      ok: true,
      role: session.role,
      aalLevel: session.aalLevel,
      hasVerifiedMfa: session.hasVerifiedMfa,
      csrfToken: rotated.csrfToken,
      trustedDeviceId: issuedTrust?.deviceId ?? null,
      profile: profRes.data ?? null,
      settings,
      teacher: roleContext.teacher,
      student: roleContext.student,
      hodDepartments: roleContext.hodDepartments,
      parentLinks: roleContext.parentLinks,
      application: roleContext.application
    });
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
    const turnstile = await verifyTurnstileServer(body.turnstileToken, req, { expectedAction: "recovery_start" });
    if (!turnstile.verified) {
      return sendJson(res, 400, { error: turnstile.error }), true;
    }
    if (!email.includes("@")) {
      return sendJson(res, 400, { error: "Enter a valid institutional email." }), true;
    }
    const { data: prof } = await db.from("profiles").select("id, full_name").eq("email", email).maybeSingle();
    let challengeId = crypto5.randomUUID();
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
    await Promise.all([
      revokeUserSessions(prof.id, null, "Password recovery reset"),
      revokeTrustedDevicesForUser(prof.id, "Password recovery reset")
    ]);
    appendSetCookieHeader(res, clearTrustedDeviceCookie(req));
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
    const ipHash2 = getIpHash(req);
    const ua2 = getUserAgentLabel(req);
    await Promise.all([
      revokeUserSessions(session.userId, session.sessionId, "Password updated by user"),
      revokeTrustedDevicesForUser(session.userId, "Password updated by user"),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "PASSWORD_CHANGED",
        outcome: "success",
        severity: "info",
        targetUserId: session.userId,
        ipHash: ipHash2,
        userAgent: ua2,
        idempotencyKey: `pwd_chg:${session.userId}:${Math.floor(Date.now() / 15e3)}`
      })
    ]);
    appendSetCookieHeader(res, clearTrustedDeviceCookie(req));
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
  if (subPath === "/trusted-devices" && req.method === "GET") {
    const session = await getSessionFromRequest(req);
    if (!session || session.profileStatus !== "active") {
      return sendJson(res, 401, { error: "Active authenticated session required." }), true;
    }
    const [devices, settings] = await Promise.all([
      listTrustedDevicesForUser(req, session.userId),
      getInstitutionSettingsWithRedis()
    ]);
    const trustDays = Number(settings?.student_trusted_device_days ?? 90);
    sendJson(res, 200, { ok: true, devices, trustDays });
    return true;
  }
  if (subPath === "/trusted-devices/revoke-all" && req.method === "POST") {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: "Invalid session or CSRF token." }), true;
    }
    const [revokedCount] = await Promise.all([
      revokeTrustedDevicesForUser(session.userId, "User revoked all trusted devices"),
      forgetCurrentTrustedDevice(req, res, session.userId, "User revoked all trusted devices"),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "ALL_TRUSTED_DEVICES_REVOKED",
        severity: "warning",
        targetUserId: session.userId,
        ipHash,
        userAgent: ua
      })
    ]);
    sendJson(res, 200, { ok: true, revokedCount });
    return true;
  }
  if (subPath.startsWith("/trusted-devices/") && req.method === "DELETE") {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: "Invalid session or CSRF token." }), true;
    }
    const deviceId = subPath.slice("/trusted-devices/".length).trim();
    if (!deviceId || !/^[0-9a-f-]{36}$/i.test(deviceId)) {
      return sendJson(res, 400, { error: "Valid device ID is required." }), true;
    }
    const result = await revokeTrustedDeviceById(req, res, session.userId, deviceId, "User removed trusted device");
    if (!result.revoked) {
      return sendJson(res, 404, { error: "Trusted device not found or already revoked." }), true;
    }
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: "TRUSTED_DEVICE_REVOKED",
      severity: "info",
      targetUserId: session.userId,
      targetResource: deviceId,
      ipHash,
      userAgent: ua
    });
    sendJson(res, 200, { ok: true, wasCurrent: result.wasCurrent });
    return true;
  }
  if (subPath === "/native/authorize" && req.method === "POST") {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: "Authenticated web session and valid CSRF header required." }), true;
    }
    if (session.authChannel === "native_bearer") {
      return sendJson(res, 403, { error: "Native authorization codes must originate from a verified browser session." }), true;
    }
    const body = await readJsonBody(req);
    const authRes = await createNativeAuthorizationCode({
      req,
      session,
      clientId: String(body.clientId ?? "").trim(),
      redirectUri: String(body.redirectUri ?? "").trim(),
      codeChallenge: String(body.codeChallenge ?? "").trim(),
      codeChallengeMethod: String(body.codeChallengeMethod ?? "S256").trim(),
      state: String(body.state ?? "").trim()
    });
    if (!authRes.ok) {
      return sendJson(res, authRes.status, { error: authRes.error }), true;
    }
    sendJson(res, 200, { ok: true, redirectUrl: authRes.redirectUrl });
    return true;
  }
  if (subPath === "/native/token" && req.method === "POST") {
    const rl = await consumeRateLimit(`native_tok:${ipHash}`, 60, 300, 120);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: "Too many mobile token requests. Please retry shortly." }), true;
    }
    const body = await readJsonBody(req);
    const grantType = String(body.grantType ?? body.grant_type ?? "").trim();
    let tokenResult;
    if (grantType === "authorization_code") {
      tokenResult = await exchangeNativeAuthorizationCode({
        req,
        res,
        code: String(body.code ?? "").trim(),
        codeVerifier: String(body.codeVerifier ?? body.code_verifier ?? "").trim(),
        redirectUri: String(body.redirectUri ?? body.redirect_uri ?? "").trim(),
        clientId: String(body.clientId ?? body.client_id ?? "").trim(),
        keystoreKeyId: typeof body.keystoreKeyId === "string" ? body.keystoreKeyId : void 0
      });
    } else if (grantType === "refresh_token") {
      tokenResult = await rotateNativeRefreshToken({
        req,
        res,
        refreshToken: String(body.refreshToken ?? body.refresh_token ?? "").trim(),
        keystoreKeyId: typeof body.keystoreKeyId === "string" ? body.keystoreKeyId : void 0
      });
    } else {
      return sendJson(res, 400, { error: "Unsupported native grant_type." }), true;
    }
    if (!tokenResult.ok) {
      return sendJson(res, tokenResult.status, { error: tokenResult.error }), true;
    }
    const [{ data: prof }, settings] = await Promise.all([
      db.from("profiles").select("id, email, full_name, role, avatar_url, phone, status, notification_preferences, must_change_password, email_verified_at, password_set_at, login_email_verification_enabled, mfa_enrolled_at, created_at, mfa_totp_factors(verified_at)").eq("id", tokenResult.userId).maybeSingle(),
      getInstitutionSettingsWithRedis()
    ]);
    if (!prof || prof.status !== "active") {
      return sendJson(res, 403, { error: "Account inactive or suspended." }), true;
    }
    const roleContext = await fetchRoleContextForUser(db, prof.role, prof.id, prof.status, false);
    const profObj = prof;
    const { mfa_totp_factors: mfaNodes, ...cleanProfile } = profObj;
    const hasVerifiedMfa = Array.isArray(mfaNodes) ? mfaNodes.some((f) => Boolean(f?.verified_at)) : Boolean(mfaNodes?.verified_at);
    sendJson(res, 200, {
      ok: true,
      accessToken: tokenResult.accessToken,
      refreshToken: tokenResult.refreshToken,
      csrfToken: tokenResult.csrfToken,
      expiresInSeconds: tokenResult.expiresInSeconds,
      aalLevel: tokenResult.aalLevel,
      hasVerifiedMfa,
      profile: cleanProfile,
      teacher: roleContext.teacher,
      student: roleContext.student,
      hodDepartments: roleContext.hodDepartments,
      parentLinks: roleContext.parentLinks,
      settings,
      application: roleContext.application
    });
    return true;
  }
  if (subPath === "/native/revoke" && req.method === "POST") {
    const session = await getSessionFromRequest(req, { allowRestricted: true });
    const body = await readJsonBody(req).catch(() => ({}));
    const refreshToken = typeof body.refreshToken === "string" ? body.refreshToken : void 0;
    if (session) {
      if (!verifyCsrfHeader(req, session)) {
        return sendJson(res, 403, { error: "Invalid CSRF header." }), true;
      }
      await revokeCurrentSession(req, res);
      await logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "NATIVE_LOGOUT",
        outcome: "success",
        severity: "info",
        targetUserId: session.userId,
        ipHash: getIpHash(req),
        userAgent: getUserAgentLabel(req),
        idempotencyKey: `native_logout:${session.sessionId}`
      });
    }
    await revokeNativeRefreshToken({
      refreshToken,
      userId: session?.userId,
      reason: "User signed out of mobile app"
    });
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (subPath === "/logout" && req.method === "POST") {
    const session = await getSessionFromRequest(req, { allowRestricted: true });
    const body = await readJsonBody(req).catch(() => ({}));
    const forgetDevice = Boolean(body.forgetDevice);
    const refreshToken = typeof body.refreshToken === "string" ? body.refreshToken : void 0;
    await revokeCurrentSession(req, res);
    if (session) {
      const ipHash2 = getIpHash(req);
      const ua2 = getUserAgentLabel(req);
      await Promise.all([
        logSecurityEvent({
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          eventType: "USER_LOGOUT",
          outcome: "success",
          severity: "info",
          targetUserId: session.userId,
          ipHash: ipHash2,
          userAgent: ua2,
          metadata: { forgotDevice: forgetDevice },
          idempotencyKey: `logout:${session.sessionId}`
        }),
        db.from("login_history").insert({
          user_id: session.userId,
          role: session.role,
          event_type: "logout",
          status: "success",
          ip_hash: ipHash2,
          user_agent: ua2
        })
      ]);
    }
    if (refreshToken) {
      await revokeNativeRefreshToken({ refreshToken, reason: "User signed out" });
    }
    if (forgetDevice) {
      await forgetCurrentTrustedDevice(req, res, void 0, "User signed out and forgot device");
    }
    sendJson(res, 200, { ok: true, forgotDevice: forgetDevice });
    return true;
  }
  return false;
}

// server/services/presenceGuard.ts
import crypto6 from "node:crypto";
var DEFAULT_QR_ROTATION_SECONDS = 5;
var DEFAULT_CAMPUS_RADIUS_METERS = 100;
var DEFAULT_MAX_LOCATION_ACCURACY_METERS = 100;
var DEFAULT_LIVE_SESSION_MINUTES = 2;
var DEFAULT_APPROVED_DEVICES_LIMIT = 1;
function isPresenceGuardFeatureEnabled(settings) {
  const cfg = getServerConfig();
  if (cfg.disablePresenceGuard) return false;
  if (settings && settings.enable_presence_guard === false) return false;
  return true;
}
function buildCampusSnapshot(settings) {
  const latRaw = settings?.campus_latitude;
  const lngRaw = settings?.campus_longitude;
  const lat = typeof latRaw === "number" && Number.isFinite(latRaw) ? latRaw : null;
  const lng = typeof lngRaw === "number" && Number.isFinite(lngRaw) ? lngRaw : null;
  return {
    enable_presence_guard: settings?.enable_presence_guard !== false && !getServerConfig().disablePresenceGuard,
    campus_name: String(settings?.campus_name || "Main Campus").trim().slice(0, 120) || "Main Campus",
    latitude: lat,
    longitude: lng,
    radius_meters: Math.min(5e3, Math.max(20, Math.round(Number(settings?.campus_radius_meters ?? DEFAULT_CAMPUS_RADIUS_METERS)))),
    geofencing_enabled: Boolean(settings?.geofencing_enabled),
    max_accuracy_meters: Math.min(
      1e3,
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
    snapshotted_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function validateCoordinates(lat, lng) {
  const nLat = typeof lat === "number" ? lat : Number(lat);
  const nLng = typeof lng === "number" ? lng : Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    return { ok: false, error: "Latitude and longitude must be valid numbers." };
  }
  if (nLat < -90 || nLat > 90) {
    return { ok: false, error: "Latitude must be between -90 and 90 degrees." };
  }
  if (nLng < -180 || nLng > 180) {
    return { ok: false, error: "Longitude must be between -180 and 180 degrees." };
  }
  return { ok: true, lat: nLat, lng: nLng };
}
function computeHaversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371e3;
  const toRad = (deg) => deg * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}
function getCurrentQrSlot(nowMs = Date.now(), rotationSeconds = DEFAULT_QR_ROTATION_SECONDS) {
  const stepMs = Math.max(5, rotationSeconds) * 1e3;
  return Math.floor(nowMs / stepMs);
}
function constantTimeStrEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto6.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}
function signQrSlotToken(params) {
  const rotSec = Math.max(5, params.rotationSeconds ?? DEFAULT_QR_ROTATION_SECONDS);
  const { qrSigningSecret } = getServerConfig();
  const expSec = (params.slot + 1) * rotSec;
  const nonce = crypto6.createHmac("sha256", qrSigningSecret).update(`nonce:v1:${params.sessionId}:${params.slot}:${params.secretSalt}`).digest("hex").slice(0, 12);
  const sig = crypto6.createHmac("sha256", qrSigningSecret).update(`pgqr:v1:${params.sessionId}:${params.slot}:${expSec}:${nonce}:${params.secretSalt}`).digest("base64url").slice(0, 22);
  return {
    token: `PG1.${params.sessionId}.${params.slot}.${expSec}.${nonce}.${sig}`,
    slot: params.slot,
    validFromMs: params.slot * rotSec * 1e3,
    validUntilMs: expSec * 1e3
  };
}
function generateQrSlotBatch(params) {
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
        rotationSeconds: rotSec
      })
    );
  }
  return { serverNowMs, rotationSeconds: rotSec, currentSlot, slots };
}
function extractPresenceQrToken(rawInput) {
  const trimmed = String(rawInput ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.includes("pg=") || trimmed.includes("token=")) {
    try {
      const parsed = new URL(trimmed.startsWith("http") ? trimmed : `https://attendify.local/?${trimmed.split("?").pop()}`);
      const pg = parsed.searchParams.get("pg") || parsed.searchParams.get("token");
      if (pg) return pg.trim();
    } catch {
      const m = trimmed.match(/[?&]?(?:pg|token)=([^&#\s]+)/i);
      if (m?.[1]) return decodeURIComponent(m[1]).trim();
    }
  }
  return trimmed;
}
function verifyQrSlotToken(params) {
  const clean = extractPresenceQrToken(params.rawToken);
  const parts = clean.split(".");
  if (parts.length !== 6 || parts[0] !== "PG1") {
    return { ok: false, code: "QR_INVALID_FORMAT", slot: null, error: "Unrecognized QR token format. Scan the live projector QR code." };
  }
  const [, sid, slotStr, expStr, nonce, sig] = parts;
  if (sid !== params.expectedSessionId) {
    return { ok: false, code: "QR_SCOPE_MISMATCH", slot: null, error: "This QR code belongs to a different lecture session." };
  }
  const slot = Number(slotStr);
  const expSec = Number(expStr);
  if (!Number.isInteger(slot) || slot < 0 || !Number.isInteger(expSec) || expSec <= 0) {
    return { ok: false, code: "QR_TAMPERED", slot: null, error: "Malformed QR challenge window." };
  }
  const rotSec = Math.max(5, params.rotationSeconds ?? DEFAULT_QR_ROTATION_SECONDS);
  if (expSec !== (slot + 1) * rotSec) {
    return { ok: false, code: "QR_TAMPERED", slot, error: "QR window binding mismatch." };
  }
  const { qrSigningSecret } = getServerConfig();
  const expectedNonce = crypto6.createHmac("sha256", qrSigningSecret).update(`nonce:v1:${sid}:${slot}:${params.secretSalt}`).digest("hex").slice(0, 12);
  const expectedSig = crypto6.createHmac("sha256", qrSigningSecret).update(`pgqr:v1:${sid}:${slot}:${expSec}:${expectedNonce}:${params.secretSalt}`).digest("base64url").slice(0, 22);
  if (!constantTimeStrEqual(nonce, expectedNonce) || !constantTimeStrEqual(sig, expectedSig)) {
    return { ok: false, code: "QR_TAMPERED", slot, error: "Invalid cryptographic QR signature." };
  }
  const nowMs = params.nowMs ?? Date.now();
  const currentSlot = getCurrentQrSlot(nowMs, rotSec);
  if (slot > currentSlot) {
    return { ok: false, code: "QR_FUTURE_DATED", slot, error: "QR challenge timestamp is ahead of server clock." };
  }
  if (slot < currentSlot || nowMs >= expSec * 1e3) {
    return {
      ok: false,
      code: "QR_EXPIRED",
      slot,
      error: "This 5-second QR code expired before check-in completed. Keep your camera aimed at the projector for the next code."
    };
  }
  return { ok: true, slot, expSec };
}
function issueAttemptChallenge(params) {
  const { qrSigningSecret } = getServerConfig();
  const iat = params.nowMs ?? Date.now();
  const payload = {
    v: 1,
    uid: params.userId,
    sid: params.studentId,
    qid: params.sessionId,
    devId: params.deviceId,
    iat,
    exp: iat + (params.ttlMs ?? 12e4)
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto6.createHmac("sha256", qrSigningSecret).update(`pg_attempt:v1:${body}`).digest("base64url");
  return `${body}.${sig}`;
}
function issueDeviceBindChallenge(userId, nowMs = Date.now()) {
  const { qrSigningSecret } = getServerConfig();
  const exp = nowMs + 12e4;
  const nonce = crypto6.randomBytes(12).toString("hex");
  const body = Buffer.from(JSON.stringify({ v: 1, uid: userId, nonce, exp }), "utf8").toString("base64url");
  const sig = crypto6.createHmac("sha256", qrSigningSecret).update(`pg_devbind:v1:${body}`).digest("base64url");
  return `${body}.${sig}`;
}
function verifyDeviceBindChallenge(userId, token, nowMs = Date.now()) {
  const raw = String(token ?? "").trim();
  const dot = raw.indexOf(".");
  if (dot <= 10) {
    return { ok: false, error: "Missing or invalid device registration challenge." };
  }
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const { qrSigningSecret } = getServerConfig();
  const expected = crypto6.createHmac("sha256", qrSigningSecret).update(`pg_devbind:v1:${body}`).digest("base64url");
  if (!constantTimeStrEqual(sig, expected)) {
    return { ok: false, error: "Invalid device registration challenge signature." };
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (parsed.v !== 1 || parsed.uid !== userId || !parsed.exp || nowMs > parsed.exp) {
      return { ok: false, error: "Device registration challenge expired. Tap Sync and try again." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Malformed device registration challenge." };
  }
}
function verifyAttemptChallenge(params) {
  const raw = String(params.token ?? "").trim();
  const dot = raw.indexOf(".");
  if (dot <= 10) {
    return { ok: false, error: "Missing or malformed attendance verification challenge. Tap Scan QR again." };
  }
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const { qrSigningSecret } = getServerConfig();
  const expectedSig = crypto6.createHmac("sha256", qrSigningSecret).update(`pg_attempt:v1:${body}`).digest("base64url");
  if (!constantTimeStrEqual(sig, expectedSig)) {
    return { ok: false, error: "Invalid attendance attempt challenge signature." };
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "Malformed attendance challenge payload." };
  }
  const nowMs = params.nowMs ?? Date.now();
  if (parsed.v !== 1 || parsed.uid !== params.userId || parsed.sid !== params.studentId || parsed.qid !== params.sessionId || parsed.devId !== params.deviceId) {
    return { ok: false, error: "Attendance verification challenge scope mismatch. Refresh and retry." };
  }
  if (parsed.iat > nowMs + 5e3) {
    return { ok: false, error: "Attendance challenge timestamp invalid." };
  }
  if (parsed.exp < nowMs) {
    return { ok: false, error: "Location verification window expired. Re-verify location before scanning." };
  }
  return { ok: true, payload: parsed };
}
function activeDivisionCacheKey(divisionId) {
  return `${getRedisKeyPrefix()}:pg:active:${divisionId}`;
}
async function invalidateLiveSessionDivisionCache(divisionId) {
  await redisDeleteKeys([activeDivisionCacheKey(divisionId)]);
}
async function broadcastDivisionSessionSignal(params) {
  try {
    if (getServerConfig().usesAmplify) return;
    const { supabaseUrl, supabaseSecretKey } = getServerConfig();
    if (!supabaseUrl || !supabaseSecretKey || !params.divisionId) return;
    await fetch(`${supabaseUrl.replace(/\/$/, "")}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseSecretKey,
        Authorization: `Bearer ${supabaseSecretKey}`
      },
      body: JSON.stringify({
        messages: [
          {
            topic: `pg-division-${params.divisionId}`,
            event: "session_update",
            payload: {
              divisionId: params.divisionId,
              sessionId: params.sessionId,
              action: params.event,
              sentAtMs: Date.now()
            }
          }
        ]
      }),
      signal: AbortSignal.timeout(800)
    });
  } catch {
  }
}
async function getCachedActiveLiveSessionsByDivision(divisionId, fetcher, options) {
  const key = activeDivisionCacheKey(divisionId);
  if (!options?.forceRefresh) {
    const hit = await redisGetJson(key);
    if (hit !== null) {
      return { data: hit, cacheHit: true };
    }
  }
  const fresh = await fetcher();
  const ttlSeconds = Array.isArray(fresh) && fresh.length === 0 ? 3 : 5;
  await redisSetJson(key, fresh, ttlSeconds);
  return { data: fresh, cacheHit: false };
}
async function recordPresenceAttempt(params) {
  try {
    const db = getServerDb();
    await db.from("presence_guard_attempts").insert({
      qr_token_id: params.qrTokenId,
      student_id: params.studentId,
      trusted_device_id: params.trustedDeviceId ?? null,
      verification_outcome: params.outcome,
      failure_code: params.failureCode ?? null,
      failure_reason: params.failureReason ?? null,
      distance_meters: typeof params.distanceMeters === "number" ? Math.round(params.distanceMeters) : null,
      reported_accuracy_meters: typeof params.reportedAccuracyMeters === "number" ? Math.round(params.reportedAccuracyMeters) : null,
      within_geofence: params.withinGeofence ?? null,
      device_verified: params.deviceVerified,
      qr_window_slot: typeof params.qrWindowSlot === "number" ? params.qrWindowSlot : null,
      resolved_by: params.resolvedBy ?? null,
      resolution_reason: params.resolutionReason ?? null
    });
  } catch (err) {
    console.error("[presence-guard-attempt-log-error]", err instanceof Error ? err.message : err);
  }
}

// server/services/liveActivity.ts
import { z as z2 } from "zod";
var QuerySchema = z2.object({
  page: z2.coerce.number().int().min(1).max(200).default(1),
  pageSize: z2.coerce.number().int().min(10).max(50).default(25),
  search: z2.string().trim().max(120).default(""),
  role: z2.enum(["all", "admin", "teacher", "student", "hod", "parent"]).default("all"),
  eventCategory: z2.enum([
    "all",
    "auth_success",
    "auth_logout",
    "auth_failure",
    "account_status",
    "password_change",
    "mfa_change",
    "attendance_submission",
    "attendance_correction",
    "leave_decision",
    "admin_action"
  ]).default("all"),
  outcome: z2.enum(["all", "success", "failure", "blocked", "warning", "info"]).default("all"),
  range: z2.enum(["1h", "24h", "7d", "30d", "custom"]).default("24h"),
  from: z2.string().trim().max(64).optional(),
  to: z2.string().trim().max(64).optional()
});
var PENDING_STATUSES = /* @__PURE__ */ new Set([
  "pending",
  "pending_email_verification",
  "pending_password_setup",
  "pending_admin_approval"
]);
var LOGIN_SUCCESS_EVENTS = /* @__PURE__ */ new Set([
  "LOGIN_SUCCESS",
  "LOGIN_SUCCESS_TRUSTED_DEVICE",
  "LOGIN_EMAIL_VERIFIED",
  "MFA_VERIFIED_AAL2",
  "NATIVE_TOKEN_ISSUED"
]);
var LOGOUT_EVENTS = /* @__PURE__ */ new Set(["USER_LOGOUT", "NATIVE_LOGOUT"]);
var LOGIN_FAILURE_EVENTS = /* @__PURE__ */ new Set([
  "LOGIN_FAILED_UNKNOWN",
  "LOGIN_FAILED",
  "LOGIN_BLOCKED_ACCOUNT_STATUS",
  "MFA_VERIFICATION_FAILED",
  "REGISTRATION_OTP_FAILED",
  "NATIVE_AUTH_CODE_REPLAY_DETECTED",
  "NATIVE_PKCE_VERIFICATION_FAILED",
  "NATIVE_REFRESH_REUSE_REVOKED"
]);
var FORBIDDEN_SUMMARY_KEYS = /* @__PURE__ */ new Set([
  "password",
  "password_hash",
  "newpassword",
  "otp",
  "otp_hash",
  "code",
  "token",
  "refresh_token",
  "access_token",
  "csrf_token",
  "secret",
  "totp_secret",
  "mfa_secret",
  "recovery_code",
  "session_id",
  "session_token",
  "familyid",
  "family_id",
  "cookie",
  "private_key",
  "document_content",
  "attachment_body"
]);
function isSyntheticTestEmail(email) {
  if (!email) return false;
  return /@(?:attendify\.test|loadtest\.invalid|preview-verify\.invalid)$/i.test(email.trim());
}
var IPV4_REGEX = /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g;
var IPV6_REGEX = /\b(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{1,4}\b/g;
var EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
var SECRET_PATTERN_REGEX = /\b(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]{6,})?|(?:password|otp|token|secret|session_id|totp_secret|recovery_code)\s*[:=]\s*\S+)\b/gi;
function redactSensitiveText(raw) {
  return raw.replace(SECRET_PATTERN_REGEX, "[REDACTED]").replace(IPV4_REGEX, "[REDACTED_IP]").replace(IPV6_REGEX, "[REDACTED_IP]").replace(EMAIL_REGEX, (email) => maskEmail(email)).slice(0, 260);
}
function classifyEventCategory(rawType) {
  const upper = rawType.toUpperCase();
  if (LOGOUT_EVENTS.has(upper)) return "auth_logout";
  if (LOGIN_FAILURE_EVENTS.has(upper) || upper === "OTA_SIGNATURE_REJECTED") return "auth_failure";
  if (LOGIN_SUCCESS_EVENTS.has(upper) || upper === "NATIVE_AUTH_CODE_ISSUED") return "auth_success";
  if (upper === "PASSWORD_CHANGED" || upper === "PASSWORD_RESET_COMPLETED" || upper === "LEGACY_CREDENTIAL_MIGRATED_ARGON2ID") {
    return "password_change";
  }
  if (upper === "TOTP_MFA_ENABLED" || upper === "TOTP_MFA_DISABLED" || upper === "TRUSTED_DEVICE_REVOKED" || upper === "ALL_TRUSTED_DEVICES_REVOKED" || upper === "ADMIN_REVOKED_SESSIONS" || upper.startsWith("MFA_")) {
    return "mfa_change";
  }
  if (upper === "ACCOUNT_SUSPENDED" || upper === "ACCOUNT_REACTIVATED" || upper.startsWith("ADMIN_REGISTRATION_") || upper === "STUDENT_REGISTRATION_SUBMITTED" || upper === "ATTENDANCE_DEVICE_REQUEST_REVIEWED") {
    return "account_status";
  }
  if (upper === "ATTENDANCE_SUBMITTED" || upper === "PRESENCE_SESSION_STARTED" || upper === "ATTENDANCE_DEVICE_REGISTERED" || upper === "ANDROID_KEYSTORE_DEVICE_REGISTERED") {
    return "attendance_submission";
  }
  if (upper === "ATTENDANCE_EDITED_IN_WINDOW" || upper.startsWith("CORRECTION_") || upper === "PRESENCE_EXCEPTION_RESOLVED") {
    return "attendance_correction";
  }
  if (upper.startsWith("LEAVE_")) return "leave_decision";
  return "admin_action";
}
function formatEventLabel(rawType) {
  const map = {
    LOGIN_SUCCESS: "Sign-In Verified",
    LOGIN_SUCCESS_TRUSTED_DEVICE: "Sign-In (Trusted Device)",
    LOGIN_EMAIL_VERIFIED: "Sign-In (Email OTP)",
    MFA_VERIFIED_AAL2: "Admin MFA Verified",
    NATIVE_TOKEN_ISSUED: "Mobile Sign-In Completed",
    NATIVE_AUTH_CODE_ISSUED: "Mobile Auth Code Issued",
    USER_LOGOUT: "Signed Out",
    NATIVE_LOGOUT: "Mobile App Signed Out",
    LOGIN_FAILED: "Failed Sign-In",
    LOGIN_FAILED_UNKNOWN: "Failed Sign-In (Unknown Account)",
    LOGIN_BLOCKED_ACCOUNT_STATUS: "Blocked Sign-In (Inactive/Suspended)",
    MFA_VERIFICATION_FAILED: "Failed MFA Verification",
    REGISTRATION_OTP_FAILED: "Failed Registration OTP",
    ACCOUNT_SUSPENDED: "Account Suspended",
    ACCOUNT_REACTIVATED: "Account Reactivated",
    ADMIN_REGISTRATION_APPROVED: "Registration Approved",
    ADMIN_REGISTRATION_REJECTED: "Registration Rejected",
    STUDENT_REGISTRATION_SUBMITTED: "Student Registration Submitted",
    PASSWORD_CHANGED: "Password Changed",
    PASSWORD_RESET_COMPLETED: "Password Reset Completed",
    TOTP_MFA_ENABLED: "TOTP MFA Enabled",
    TRUSTED_DEVICE_REVOKED: "Trusted Device Revoked",
    ALL_TRUSTED_DEVICES_REVOKED: "All Trusted Devices Revoked",
    ADMIN_REVOKED_SESSIONS: "Sessions Revoked by Admin",
    ATTENDANCE_SUBMITTED: "Attendance Submitted",
    ATTENDANCE_EDITED_IN_WINDOW: "Attendance Edited",
    PRESENCE_SESSION_STARTED: "PresenceGuard Live Session Started",
    PRESENCE_EXCEPTION_RESOLVED: "PresenceGuard Exception Resolved",
    CORRECTION_SUBMITTED: "Correction Requested",
    CORRECTION_APPROVED: "Correction Approved",
    CORRECTION_REJECTED: "Correction Rejected",
    LEAVE_APPROVED: "Leave Approved",
    LEAVE_REJECTED: "Leave Rejected",
    LEAVE_FORWARDED_TO_HOD: "Leave Forwarded to HOD",
    CAMPUS_SECURITY_UPDATED: "Campus Geofence Policy Updated",
    CAMPUS_LOCATION_SAVED: "Campus Location Saved",
    CAMPUS_LOCATION_DELETED: "Campus Location Deleted",
    ADMIN_ACTION: "Administrator Action",
    SUBJECT_DELETED_WITH_ANALYTICS: "Subject & Analytics Deleted"
  };
  const upper = rawType.toUpperCase();
  if (map[upper]) return map[upper];
  return upper.toLowerCase().split("_").filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}
function buildSafeSummary(eventType, targetResource, rawMeta) {
  const safeMeta = sanitizeAuditMetadata(
    rawMeta && typeof rawMeta === "object" && !Array.isArray(rawMeta) ? Object.fromEntries(
      Object.entries(rawMeta).filter(
        ([k]) => !FORBIDDEN_SUMMARY_KEYS.has(k.toLowerCase())
      )
    ) : void 0
  );
  const upper = eventType.toUpperCase();
  if (upper === "NATIVE_TOKEN_ISSUED") {
    const bound = safeMeta?.hasKeystoreKey === true ? " (Android Keystore bound)" : "";
    return `Mobile app session activated${bound}`;
  }
  if (upper === "NATIVE_AUTH_CODE_ISSUED") {
    return "Mobile sign-in PKCE authorization code issued";
  }
  if (upper === "ATTENDANCE_SUBMITTED" && safeMeta) {
    const subj = safeMeta.subject_name ? String(safeMeta.subject_name) : "Lecture session";
    const dt = safeMeta.session_date ? ` on ${String(safeMeta.session_date)}` : "";
    const count = typeof safeMeta.record_count === "number" ? ` (${safeMeta.record_count} students)` : "";
    return redactSensitiveText(`${subj}${dt}${count}`);
  }
  if (upper === "ATTENDANCE_EDITED_IN_WINDOW" && safeMeta) {
    const fromSt = safeMeta.old_status ?? safeMeta.original_status;
    const toSt = safeMeta.new_status ?? safeMeta.updated_status;
    if (fromSt && toSt) {
      return redactSensitiveText(`Changed status from ${String(fromSt)} to ${String(toSt)}`);
    }
  }
  if (upper.startsWith("CORRECTION_") && safeMeta) {
    const fromSt = safeMeta.original ?? safeMeta.original_status;
    const toSt = safeMeta.updated ?? safeMeta.new_status ?? safeMeta.updated_status;
    if (fromSt && toSt) {
      return redactSensitiveText(`Correction (${String(fromSt)} -> ${String(toSt)})`);
    }
  }
  if (upper.startsWith("LEAVE_") && safeMeta) {
    const count = typeof safeMeta.auto_updated_records === "number" ? ` (${safeMeta.auto_updated_records} lecture record(s) synced)` : "";
    return redactSensitiveText(`Leave status updated${count}`);
  }
  if (upper === "ADMIN_ACTION" && safeMeta) {
    const method = safeMeta.method ? String(safeMeta.method).toUpperCase() : "";
    const target = safeMeta.target ?? targetResource ?? "resource";
    return redactSensitiveText(`${method ? `${method} on ` : ""}${String(target)}`);
  }
  const parts = [];
  if (targetResource && !targetResource.includes("@")) {
    parts.push(`Target: ${targetResource.split(":")[0]}`);
  }
  if (safeMeta) {
    for (const [k, v] of Object.entries(safeMeta)) {
      if (v === null || v === void 0) continue;
      if (FORBIDDEN_SUMMARY_KEYS.has(k.toLowerCase())) continue;
      if (typeof v === "string" && v.length > 0 && v !== "[REDACTED]") {
        parts.push(`${k}: ${v}`);
      } else if (typeof v === "number" || typeof v === "boolean") {
        parts.push(`${k}: ${String(v)}`);
      }
      if (parts.length >= 3) break;
    }
  }
  return redactSensitiveText(parts.length > 0 ? parts.join(" \xB7 ") : formatEventLabel(eventType));
}
function resolveDateBounds(input, nowMs) {
  const maxLookbackMs = 30 * 24 * 60 * 60 * 1e3;
  let toMs = nowMs;
  let fromMs = nowMs - 24 * 60 * 60 * 1e3;
  if (input.range === "1h") fromMs = nowMs - 60 * 60 * 1e3;
  else if (input.range === "24h") fromMs = nowMs - 24 * 60 * 60 * 1e3;
  else if (input.range === "7d") fromMs = nowMs - 7 * 24 * 60 * 60 * 1e3;
  else if (input.range === "30d") fromMs = nowMs - 30 * 24 * 60 * 60 * 1e3;
  else if (input.range === "custom") {
    const parsedFrom = input.from ? Date.parse(input.from) : NaN;
    const parsedTo = input.to ? Date.parse(input.to) : NaN;
    if (Number.isFinite(parsedTo)) toMs = Math.min(nowMs + 6e4, parsedTo);
    if (Number.isFinite(parsedFrom)) fromMs = parsedFrom;
    if (fromMs > toMs) fromMs = toMs - 24 * 60 * 60 * 1e3;
    if (toMs - fromMs > maxLookbackMs) fromMs = toMs - maxLookbackMs;
  }
  if (fromMs < nowMs - maxLookbackMs) {
    fromMs = nowMs - maxLookbackMs;
  }
  return { fromMs, toMs };
}
function parseLiveActivityQuery(url) {
  const parsed = QuerySchema.safeParse({
    page: url.searchParams.get("page") ?? void 0,
    pageSize: url.searchParams.get("pageSize") ?? void 0,
    search: url.searchParams.get("search") ?? void 0,
    role: url.searchParams.get("role") ?? void 0,
    eventCategory: url.searchParams.get("eventCategory") ?? void 0,
    outcome: url.searchParams.get("outcome") ?? void 0,
    range: url.searchParams.get("range") ?? void 0,
    from: url.searchParams.get("from") ?? void 0,
    to: url.searchParams.get("to") ?? void 0
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid live activity filter parameters." };
  }
  return { ok: true, data: parsed.data };
}
async function getLiveActivityDashboardData(input) {
  return computeLiveActivityData(input, false);
}
async function getLiveActivityCsvExport(input) {
  const result = await computeLiveActivityData(input, true);
  return buildLiveActivityCsv(result.events);
}
async function computeLiveActivityData(input, forCsvExport) {
  const db = getServerDb();
  const nowMs = Date.now();
  const twoMinAgoMs = nowMs - 2 * 60 * 1e3;
  const fiveMinAgoMs = nowMs - 5 * 60 * 1e3;
  const thirtyMinAgoMs = nowMs - 30 * 60 * 1e3;
  const oneHourAgoMs = nowMs - 60 * 60 * 1e3;
  const twentyFourHoursAgoMs = nowMs - 24 * 60 * 60 * 1e3;
  const { fromMs, toMs } = resolveDateBounds(input, nowMs);
  const fromIso = new Date(fromMs).toISOString();
  const toIso = new Date(toMs).toISOString();
  const thirtyMinAgoIso = new Date(thirtyMinAgoMs).toISOString();
  const twentyFourHoursAgoIso = new Date(twentyFourHoursAgoMs).toISOString();
  const [
    profilesRes,
    activeSessionsRes,
    redisActive2m,
    redisActive5m,
    redisActive30m,
    auth24hRes,
    secFeedRes,
    actFeedRes,
    trustedDevicesRes,
    pushDevicesRes,
    pendingRegRes,
    pendingCorrRes,
    pendingLeaveRes,
    redisHealth
  ] = await Promise.all([
    db.from("profiles").select("id, full_name, email, role, status").limit(5e3),
    db.from("auth_sessions").select("user_id, auth_channel, aal_level, device_label, last_activity_at").is("revoked_at", null).gte("last_activity_at", thirtyMinAgoIso).order("last_activity_at", { ascending: false }).limit(2e3),
    getRedisRecentActiveUserIds(twoMinAgoMs),
    getRedisRecentActiveUserIds(fiveMinAgoMs),
    getRedisRecentActiveUserIds(thirtyMinAgoMs),
    db.from("security_audit_logs").select("actor_id, actor_email, target_user_id, event_type, created_at").gte("created_at", twentyFourHoursAgoIso).order("created_at", { ascending: false }).limit(2e3),
    db.from("security_audit_logs").select("*").gte("created_at", fromIso).lte("created_at", toIso).order("created_at", { ascending: false }).limit(500),
    db.from("activity_logs").select("id, actor_id, actor_role, action, entity_type, entity_id, metadata, created_at").gte("created_at", fromIso).lte("created_at", toIso).order("created_at", { ascending: false }).limit(500),
    db.from("trusted_devices").select("id", { count: "exact", head: true }).is("revoked_at", null),
    db.from("push_device_tokens").select("id", { count: "exact", head: true }).eq("is_active", true),
    db.from("student_registration_applications").select("id", { count: "exact", head: true }).in("status", ["pending", "pending_admin_approval"]),
    db.from("attendance_corrections").select("id", { count: "exact", head: true }).eq("approval_status", "pending"),
    db.from("leave_applications").select("id", { count: "exact", head: true }).in("status", ["pending", "awaiting_hod"]),
    pingRedisHealth().catch(() => ({ connected: false, latencyMs: null }))
  ]);
  const allProfiles = profilesRes.data ?? [];
  const syntheticProfileIds = /* @__PURE__ */ new Set();
  const profiles = [];
  for (const p of allProfiles) {
    if (isSyntheticTestEmail(p.email)) {
      syntheticProfileIds.add(p.id);
    } else {
      profiles.push(p);
    }
  }
  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const byRole = { admin: 0, teacher: 0, student: 0, hod: 0, parent: 0 };
  const byStatus = { active: 0, inactive: 0, suspended: 0, disabled: 0, pending: 0, rejected: 0 };
  for (const p of profiles) {
    if (p.role in byRole) {
      byRole[p.role] += 1;
    }
    const st = String(p.status ?? "").toLowerCase();
    if (st === "active") byStatus.active += 1;
    else if (st === "inactive") byStatus.inactive += 1;
    else if (st === "suspended") byStatus.suspended += 1;
    else if (st === "disabled") byStatus.disabled += 1;
    else if (st === "rejected") byStatus.rejected += 1;
    else if (PENDING_STATUSES.has(st)) byStatus.pending += 1;
  }
  const users2m = /* @__PURE__ */ new Set();
  const users5m = /* @__PURE__ */ new Set();
  const users30m = /* @__PURE__ */ new Set();
  const onlineByUser = /* @__PURE__ */ new Map();
  const sessionRows = (activeSessionsRes.data ?? []).filter((row) => row.user_id && !syntheticProfileIds.has(row.user_id));
  for (const row of sessionRows) {
    const ts = Date.parse(row.last_activity_at);
    if (!Number.isFinite(ts) || !row.user_id) continue;
    if (ts >= thirtyMinAgoMs) users30m.add(row.user_id);
    if (ts >= fiveMinAgoMs) users5m.add(row.user_id);
    if (ts >= twoMinAgoMs) users2m.add(row.user_id);
    const existing = onlineByUser.get(row.user_id);
    if (!existing || Date.parse(existing.lastActivityAt) < ts) {
      const prof = profileMap.get(row.user_id);
      const win = ts >= twoMinAgoMs ? "now_2m" : ts >= fiveMinAgoMs ? "recent_5m" : "recent_30m";
      onlineByUser.set(row.user_id, {
        userId: row.user_id,
        name: redactSensitiveText(prof?.full_name || (prof?.email ? maskEmail(prof.email) : `User ${row.user_id.slice(0, 8)}`)),
        emailMasked: prof?.email ? maskEmail(prof.email) : null,
        role: String(prof?.role ?? "unknown").toLowerCase(),
        channel: row.auth_channel === "native_bearer" ? "android_native" : "web",
        aalLevel: row.aal_level === "aal2" ? "aal2" : "aal1",
        deviceLabel: row.device_label ? redactSensitiveText(String(row.device_label)).slice(0, 48) : null,
        lastActivityAt: row.last_activity_at,
        window: win
      });
    }
  }
  const filteredRedis30m = redisActive30m.filter((uid) => uid && !syntheticProfileIds.has(uid));
  for (const uid of filteredRedis30m) {
    users30m.add(uid);
    if (!onlineByUser.has(uid)) {
      const prof = profileMap.get(uid);
      const is2m = redisActive2m.includes(uid);
      const is5m = redisActive5m.includes(uid);
      onlineByUser.set(uid, {
        userId: uid,
        name: redactSensitiveText(prof?.full_name || (prof?.email ? maskEmail(prof.email) : `User ${uid.slice(0, 8)}`)),
        emailMasked: prof?.email ? maskEmail(prof.email) : null,
        role: String(prof?.role ?? "unknown").toLowerCase(),
        channel: "web",
        aalLevel: "aal1",
        deviceLabel: "Recent API activity (Redis)",
        lastActivityAt: new Date(is2m ? nowMs - 6e4 : is5m ? nowMs - 3 * 6e4 : nowMs - 10 * 6e4).toISOString(),
        window: is2m ? "now_2m" : is5m ? "recent_5m" : "recent_30m"
      });
    }
  }
  for (const uid of redisActive5m) {
    if (uid && !syntheticProfileIds.has(uid)) users5m.add(uid);
  }
  for (const uid of redisActive2m) {
    if (uid && !syntheticProfileIds.has(uid)) users2m.add(uid);
  }
  const onlineUsers = Array.from(onlineByUser.values()).sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt)).slice(0, 25);
  const authMetrics = {
    last1h: { logins: 0, logouts: 0, failedSignIns: 0 },
    last24h: { logins: 0, logouts: 0, failedSignIns: 0 }
  };
  const eventCategoryCounts24h = {
    auth_success: 0,
    auth_logout: 0,
    auth_failure: 0,
    account_status: 0,
    password_change: 0,
    mfa_change: 0,
    attendance_submission: 0,
    attendance_correction: 0,
    leave_decision: 0,
    admin_action: 0
  };
  let totalEvents24h = 0;
  for (const row of auth24hRes.data ?? []) {
    if (row.actor_id && syntheticProfileIds.has(row.actor_id) || row.target_user_id && syntheticProfileIds.has(row.target_user_id) || isSyntheticTestEmail(row.actor_email)) {
      continue;
    }
    const ts = Date.parse(row.created_at);
    if (!Number.isFinite(ts)) continue;
    const upper = String(row.event_type ?? "").toUpperCase();
    const in1h = ts >= oneHourAgoMs;
    const cat = classifyEventCategory(upper);
    eventCategoryCounts24h[cat] += 1;
    totalEvents24h += 1;
    if (LOGIN_SUCCESS_EVENTS.has(upper)) {
      authMetrics.last24h.logins += 1;
      if (in1h) authMetrics.last1h.logins += 1;
    } else if (LOGOUT_EVENTS.has(upper)) {
      authMetrics.last24h.logouts += 1;
      if (in1h) authMetrics.last1h.logouts += 1;
    } else if (LOGIN_FAILURE_EVENTS.has(upper)) {
      authMetrics.last24h.failedSignIns += 1;
      if (in1h) authMetrics.last1h.failedSignIns += 1;
    }
  }
  const secRows = secFeedRes.data ?? [];
  const actRows = actFeedRes.data ?? [];
  const seenAuditTargetKeys = /* @__PURE__ */ new Set();
  const combined = [];
  for (const row of secRows) {
    const actorId = row.actor_id ? String(row.actor_id) : null;
    const targetUserId = row.target_user_id ? String(row.target_user_id) : null;
    const rowEmail = row.actor_email ? String(row.actor_email) : null;
    if (actorId && syntheticProfileIds.has(actorId) || targetUserId && syntheticProfileIds.has(targetUserId) || isSyntheticTestEmail(rowEmail)) {
      continue;
    }
    const eventType = String(row.event_type ?? "ADMIN_ACTION");
    const prof = actorId ? profileMap.get(actorId) : void 0;
    const rawEmail = rowEmail ?? prof?.email ?? null;
    const actorEmailMasked = rawEmail ? maskEmail(rawEmail) : null;
    const actorName = redactSensitiveText(
      prof?.full_name || actorEmailMasked || (actorId ? `User ${actorId.slice(0, 8)}` : "System / Guest")
    );
    const role = String(row.actor_role ?? prof?.role ?? "unknown").toLowerCase();
    const outcomeRaw = typeof row.outcome === "string" ? row.outcome : null;
    const outcome = outcomeRaw === "success" || outcomeRaw === "failure" || outcomeRaw === "blocked" || outcomeRaw === "warning" || outcomeRaw === "info" ? outcomeRaw : inferSecurityOutcome(eventType, String(row.severity ?? "info"));
    const targetResource = row.target_resource ? String(row.target_resource) : null;
    if (targetResource) {
      seenAuditTargetKeys.add(`${targetResource}:${eventType.toUpperCase()}`);
    }
    const rawIpHash = row.ip_hash ? String(row.ip_hash) : "";
    const networkTag = rawIpHash.length >= 6 ? `iphash:${rawIpHash.slice(0, 8)}` : null;
    combined.push({
      id: `sec_${String(row.id ?? `${eventType}_${String(row.created_at ?? "")}`)}`,
      timestamp: String(row.created_at ?? ""),
      actorName,
      actorEmailMasked,
      role,
      eventType,
      eventCategory: classifyEventCategory(eventType),
      eventLabel: formatEventLabel(eventType),
      outcome,
      summary: buildSafeSummary(eventType, targetResource, row.metadata),
      networkTag,
      source: "security_audit"
    });
  }
  for (const row of actRows) {
    const actorId = row.actor_id ? String(row.actor_id) : null;
    if (actorId && syntheticProfileIds.has(actorId)) {
      continue;
    }
    const action = String(row.action ?? "ADMIN_ACTION");
    const entityType = row.entity_type ? String(row.entity_type) : "";
    const entityId = row.entity_id ? String(row.entity_id) : "";
    const targetResource = entityType && entityId ? `${entityType}:${entityId}` : entityType || null;
    const dedupeType = action.toUpperCase() === "SUBJECT_DELETED_WITH_ANALYTICS" ? "ADMIN_ACTION" : action.toUpperCase();
    if (targetResource && seenAuditTargetKeys.has(`${targetResource}:${dedupeType}`)) {
      continue;
    }
    const prof = actorId ? profileMap.get(actorId) : void 0;
    const actorEmailMasked = prof?.email ? maskEmail(prof.email) : null;
    const actorName = redactSensitiveText(
      prof?.full_name || actorEmailMasked || (actorId ? `User ${actorId.slice(0, 8)}` : "System")
    );
    const role = String(row.actor_role ?? prof?.role ?? "unknown").toLowerCase();
    combined.push({
      id: `act_${String(row.id ?? `${action}_${String(row.created_at ?? "")}`)}`,
      timestamp: String(row.created_at ?? ""),
      actorName,
      actorEmailMasked,
      role,
      eventType: action,
      eventCategory: classifyEventCategory(action),
      eventLabel: formatEventLabel(action),
      outcome: inferSecurityOutcome(action, "info"),
      summary: buildSafeSummary(action, targetResource, row.metadata),
      networkTag: null,
      source: "activity_log"
    });
  }
  combined.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const searchLower = input.search.toLowerCase();
  const filtered = combined.filter((item) => {
    if (input.role !== "all" && item.role !== input.role) return false;
    if (input.eventCategory !== "all" && item.eventCategory !== input.eventCategory) return false;
    if (input.outcome !== "all" && item.outcome !== input.outcome) return false;
    if (searchLower) {
      const hay = `${item.actorName} ${item.actorEmailMasked ?? ""} ${item.role} ${item.eventType} ${item.eventLabel} ${item.outcome} ${item.summary}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / input.pageSize));
  const safePage = Math.min(input.page, totalPages);
  const start = (safePage - 1) * input.pageSize;
  const pageEvents = forCsvExport ? filtered.slice(0, 500) : filtered.slice(start, start + input.pageSize);
  return {
    generatedAt: new Date(nowMs).toISOString(),
    onlinePresenceMode: "estimated",
    onlinePresenceLabel: "Estimated from authenticated session activity & 10s polling (not persistent WebSockets)",
    pollIntervalSeconds: 10,
    accountCounts: {
      total: profiles.length,
      byRole,
      byStatus
    },
    presenceCounts: {
      activeNowEstimated: users2m.size,
      onlineLast5mEstimated: users5m.size,
      onlineLast30mEstimated: users30m.size,
      activeSessionRowsLast30m: sessionRows.length,
      redisPresenceActiveLast30m: filteredRedis30m.length
    },
    onlineUsers,
    eventCategoryCounts24h,
    systemSnapshot: {
      redisConnected: Boolean(redisHealth.connected),
      trustedDevicesActive: trustedDevicesRes.count ?? 0,
      pushDevicesActive: pushDevicesRes.count ?? 0,
      pendingRegistrations: pendingRegRes.count ?? 0,
      pendingCorrections: pendingCorrRes.count ?? 0,
      pendingLeaves: pendingLeaveRes.count ?? 0,
      totalEvents24h
    },
    authMetrics,
    pagination: {
      page: safePage,
      pageSize: input.pageSize,
      totalItems,
      totalPages,
      truncatedWindow: secRows.length >= 500 || actRows.length >= 500
    },
    events: pageEvents
  };
}
function escapeCsvCell(value) {
  const safeFormula = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safeFormula.replace(/"/g, '""')}"`;
}
function buildLiveActivityCsv(events) {
  const headers = ["Timestamp", "Actor", "Email (Masked)", "Role", "Event", "Category", "Outcome", "Summary", "Network Reference"];
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const item of events.slice(0, 500)) {
    lines.push(
      [
        item.timestamp,
        item.actorName,
        item.actorEmailMasked ?? "",
        item.role,
        item.eventLabel,
        item.eventCategory,
        item.outcome,
        item.summary,
        item.networkTag ?? ""
      ].map(escapeCsvCell).join(",")
    );
  }
  return lines.join("\r\n");
}

// server/services/qstash.ts
import { Client as QStashClient, Receiver as QStashReceiver } from "@upstash/qstash";

// server/services/fcm.ts
import crypto7 from "node:crypto";
var accessTokenCache = null;
function base64UrlEncode(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function getFirebaseAccessToken() {
  const cfg = getServerConfig();
  if (!cfg.statusReport.fcmConfigured) {
    return null;
  }
  const nowMs = Date.now();
  if (accessTokenCache && accessTokenCache.expiresAtMs - 6e4 > nowMs) {
    return accessTokenCache.token;
  }
  const iat = Math.floor(nowMs / 1e3);
  const exp = iat + 3600;
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: cfg.firebaseClientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat,
      exp
    })
  );
  const unsignedJwt = `${header}.${claim}`;
  const signer = crypto7.createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  signer.end();
  let signingKey = cfg.firebasePrivateKey;
  if (cfg.usesAmplify && process.env.FCM_WRAP_KEY) {
    const { data } = await getServerDb().from("app_runtime_config").select("sealed").eq("id", "fcm").single();
    if (!data?.sealed) return null;
    const box = Buffer.from(data.sealed, "base64");
    const cipher = crypto7.createDecipheriv("aes-256-gcm", Buffer.from(process.env.FCM_WRAP_KEY, "base64"), box.subarray(0, 12));
    cipher.setAuthTag(box.subarray(-16));
    signingKey = Buffer.concat([cipher.update(box.subarray(12, -16)), cipher.final()]).toString("utf8");
  }
  const signature = base64UrlEncode(signer.sign(signingKey));
  const assertion = `${unsignedJwt}.${signature}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    }),
    signal: AbortSignal.timeout(5e3)
  });
  if (!res.ok) {
    throw new Error(`Google OAuth token exchange failed (${res.status})`);
  }
  const json = await res.json();
  if (!json.access_token) {
    throw new Error("Missing access_token in Google OAuth response");
  }
  accessTokenCache = {
    token: json.access_token,
    expiresAtMs: nowMs + Number(json.expires_in ?? 3600) * 1e3
  };
  return accessTokenCache.token;
}
async function sendFcmPushToUsers(params) {
  const uniqueUserIds = [...new Set(params.userIds.filter(Boolean))];
  if (uniqueUserIds.length === 0) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: "no_recipients" };
  }
  const pushFlag = (process.env.DISABLE_FCM_PUSH || "").trim().toLowerCase();
  if (pushFlag === "1" || pushFlag === "true") {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: "push_safely_disabled" };
  }
  const cfg = getServerConfig();
  if (!cfg.statusReport.fcmConfigured) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: "fcm_not_configured" };
  }
  const db = getServerDb();
  let allowedUserIds = uniqueUserIds;
  const userPrefsById = /* @__PURE__ */ new Map();
  if (params.preferenceKey) {
    const { data: profPrefs, error: profError } = await db.from("profiles").select("id, notification_preferences").in("id", uniqueUserIds);
    if (profError) {
      return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: "db_error" };
    }
    for (const p of profPrefs ?? []) {
      userPrefsById.set(String(p.id), p.notification_preferences ?? {});
    }
    allowedUserIds = (profPrefs ?? []).filter((p) => {
      const prefs = p.notification_preferences ?? {};
      if (prefs.push === false) return false;
      if (params.preferenceKey === "shortage_alerts" && prefs.email_shortage === false && prefs.browser_push === false && prefs.native_push === false) {
        return false;
      }
      return prefs[params.preferenceKey] !== false;
    }).map((p) => String(p.id));
  }
  if (allowedUserIds.length === 0) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: "opted_out" };
  }
  const { data: tokens } = await db.from("push_device_tokens").select("id, token, user_id, platform").in("user_id", allowedUserIds).eq("is_active", true).limit(500);
  const tokenRows = (tokens ?? []).filter((row) => {
    const prefs = userPrefsById.get(row.user_id);
    if (!prefs) return true;
    if (row.platform === "android_native") {
      return prefs.native_push !== false;
    }
    return prefs.browser_push !== false;
  });
  if (tokenRows.length === 0) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: "no_active_tokens" };
  }
  let accessToken = null;
  try {
    accessToken = await getFirebaseAccessToken();
  } catch (err) {
    captureServerException(err, { jobType: "fcm_oauth" });
    return { attempted: tokenRows.length, delivered: 0, deactivatedTokens: 0, skippedReason: "oauth_error" };
  }
  if (!accessToken) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: "oauth_unavailable" };
  }
  const safeTitle = params.title.slice(0, 100);
  const safeBody = params.body.slice(0, 200);
  const safeLink = params.link && params.link.startsWith("/") ? params.link : "/";
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(cfg.firebaseProjectId)}/messages:send`;
  const androidChannelId = params.preferenceKey === "shortage_alerts" ? "attendify_alerts" : params.preferenceKey === "announcements" ? "attendify_announcements" : "attendify_attendance";
  let delivered = 0;
  const expiredTokenIds = [];
  for (let i = 0; i < tokenRows.length; i += 20) {
    const chunk = tokenRows.slice(i, i + 20);
    await Promise.all(
      chunk.map(async (row) => {
        try {
          const r = await fetch(endpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              message: {
                token: row.token,
                notification: {
                  title: safeTitle,
                  body: safeBody
                },
                android: {
                  priority: "high",
                  notification: {
                    channel_id: androidChannelId
                  }
                },
                webpush: {
                  fcm_options: {
                    link: safeLink
                  }
                },
                data: {
                  link: safeLink
                }
              }
            }),
            signal: AbortSignal.timeout(5e3)
          });
          if (r.ok) {
            delivered += 1;
            return;
          }
          const errBody = await r.text();
          if (r.status === 404 || r.status === 410 || /UNREGISTERED|REGISTRATION_TOKEN_NOT_VALID|INVALID_ARGUMENT/i.test(errBody)) {
            expiredTokenIds.push(row.id);
          }
        } catch {
        }
      })
    );
  }
  if (expiredTokenIds.length > 0) {
    await db.from("push_device_tokens").update({ is_active: false }).in("id", expiredTokenIds);
  }
  return {
    attempted: tokenRows.length,
    delivered,
    deactivatedTokens: expiredTokenIds.length
  };
}

// server/services/qstash.ts
var QSTASH_DAILY_SOFT_LIMIT = 450;
function todayUtcKey() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function todayKolkataKey(referenceDate = /* @__PURE__ */ new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(referenceDate);
}
function getQStashClient() {
  const cfg = getServerConfig();
  if (!cfg.qstashToken) return null;
  return new QStashClient({
    token: cfg.qstashToken,
    baseUrl: cfg.qstashUrl || void 0
  });
}
function getQStashReceiver() {
  const cfg = getServerConfig();
  if (!cfg.qstashCurrentSigningKey) return null;
  return new QStashReceiver({
    currentSigningKey: cfg.qstashCurrentSigningKey,
    nextSigningKey: cfg.qstashNextSigningKey || cfg.qstashCurrentSigningKey
  });
}
async function enqueueBackgroundJob(params) {
  const db = getServerDb();
  const cfg = getServerConfig();
  let outboxId = null;
  try {
    const { data: inserted, error: insErr } = await db.from("notification_outbox").insert({
      recipient_email: params.payload.emailRecipient?.email ?? null,
      recipient_user_id: params.payload.userIds?.[0] ?? null,
      template_key: params.jobType,
      channel: params.channel ?? "push",
      job_type: params.jobType,
      variables: {},
      payload: params.payload,
      idempotency_key: params.idempotencyKey,
      status: "pending"
    }).select("id").maybeSingle();
    if (insErr?.code === "23505") {
      return { queued: true, outboxId: null, qstashMessageId: null, fallbackPending: false };
    }
    outboxId = inserted?.id ?? null;
  } catch (err) {
    captureServerException(err, { jobType: params.jobType });
    return { queued: false, outboxId: null, qstashMessageId: null, fallbackPending: true };
  }
  const isPreviewEnv = process.env.VERCEL_ENV === "preview";
  if (isPreviewEnv && (params.payload.userIds?.length ?? 0) > 5) {
    return { queued: false, outboxId, qstashMessageId: null, fallbackPending: true };
  }
  const qstash = getQStashClient();
  const previewOrigin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.replace(/^https?:\/\//i, "")}` : "";
  const callbackBase = isPreviewEnv && previewOrigin ? previewOrigin : cfg.appUrl;
  const canUsePublicCallback = Boolean(callbackBase && /^https?:\/\//i.test(callbackBase) && !callbackBase.includes("localhost"));
  if (!qstash || !canUsePublicCallback) {
    return { queued: false, outboxId, qstashMessageId: null, fallbackPending: true };
  }
  const dailyPublished = await redisIncrementDailyCounter("qstash_pub", todayUtcKey());
  if (dailyPublished !== null && dailyPublished > QSTASH_DAILY_SOFT_LIMIT) {
    if (outboxId) {
      await db.from("notification_outbox").update({ last_error: "Deferred to maintenance sweep (QStash daily free-tier soft cap)." }).eq("id", outboxId);
    }
    return { queued: false, outboxId, qstashMessageId: null, fallbackPending: true };
  }
  try {
    const published = await qstash.publishJSON({
      url: `${callbackBase}/api/jobs/qstash`,
      body: {
        outboxId,
        jobType: params.jobType,
        idempotencyKey: params.idempotencyKey
      },
      retries: 2,
      deduplicationId: params.idempotencyKey,
      ...params.delaySeconds && params.delaySeconds > 0 ? { delay: params.delaySeconds } : {}
    });
    const msgId = published.messageId ?? null;
    if (outboxId && msgId) {
      await db.from("notification_outbox").update({ qstash_message_id: msgId }).eq("id", outboxId);
    }
    void maybeRecoverPendingOutboxBatch();
    return { queued: true, outboxId, qstashMessageId: msgId, fallbackPending: false };
  } catch (err) {
    captureServerException(err, { jobType: params.jobType });
    if (outboxId) {
      await db.from("notification_outbox").update({
        last_error: err instanceof Error ? err.message.slice(0, 240) : "QStash publish error",
        next_retry_at: new Date(Date.now() + 12e4).toISOString()
      }).eq("id", outboxId);
    }
    void maybeRecoverPendingOutboxBatch();
    return { queued: false, outboxId, qstashMessageId: null, fallbackPending: true };
  }
}
async function maybeRecoverPendingOutboxBatch() {
  try {
    const acquired = await redisAcquireCooldownLock("outbox_recovery_sweep", 300);
    if (!acquired) return 0;
    const db = getServerDb();
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const { data: dueJobs } = await db.from("notification_outbox").select("*").eq("status", "pending").lte("next_retry_at", nowIso).order("created_at", { ascending: true }).limit(5);
    let processed = 0;
    for (const item of dueJobs ?? []) {
      try {
        await processOutboxRecord(item);
        processed += 1;
      } catch (err) {
        captureServerException(err, { jobType: String(item.job_type ?? "outbox_sweep") });
      }
    }
    return processed;
  } catch {
    return 0;
  }
}
async function pingBetterStackHeartbeat(url) {
  if (process.env.VERCEL_ENV === "preview" && process.env.ALLOW_PREVIEW_HEARTBEAT !== "1") {
    return { sent: false, status: null };
  }
  if (!url || !/^https:\/\//i.test(url)) {
    return { sent: false, status: null };
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(5e3)
    });
    return { sent: res.ok, status: res.status };
  } catch {
    return { sent: false, status: null };
  }
}
async function runDailyMaintenanceTask(triggerSource) {
  const db = getServerDb();
  const cfg = getServerConfig();
  const startedMs = Date.now();
  const { data: runRow } = await db.from("system_maintenance_runs").insert({
    run_type: "daily_maintenance",
    status: "running",
    started_at: (/* @__PURE__ */ new Date()).toISOString()
  }).select("id").single();
  let cleanedSessions = 0;
  let retriedJobs = 0;
  let removedPushTokens = 0;
  let lowAttendanceAlerts = 0;
  try {
    const cutoffIso = new Date(Date.now() - 3 * 864e5).toISOString();
    const { data: delSess } = await db.from("auth_sessions").delete().lt("absolute_expires_at", cutoffIso).select("id");
    cleanedSessions = (delSess ?? []).length;
    await db.from("otp_challenges").delete().lt("expires_at", cutoffIso);
    const staleTokenCutoff = new Date(Date.now() - 30 * 864e5).toISOString();
    const { data: delTokens } = await db.from("push_device_tokens").delete().eq("is_active", false).lt("updated_at", staleTokenCutoff).select("id");
    removedPushTokens = (delTokens ?? []).length;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const { data: pendingOutbox } = await db.from("notification_outbox").select("*").eq("status", "pending").lte("next_retry_at", nowIso).order("created_at", { ascending: true }).limit(25);
    for (const item of pendingOutbox ?? []) {
      try {
        await processOutboxRecord(item);
        retriedJobs += 1;
      } catch (jobErr) {
        captureServerException(jobErr, { jobType: String(item.job_type ?? "outbox_sweep") });
      }
    }
    const { data: sett } = await db.from("institution_settings").select("min_attendance_percentage").limit(1).maybeSingle();
    const minThreshold = Number(sett?.min_attendance_percentage ?? 75);
    const { data: lowStudents } = await db.from("students").select("id, profile_id").eq("verification_status", "verified").eq("is_active", true).limit(450);
    const notifyLowIds = [];
    const todayTag = todayUtcKey();
    for (const s of (lowStudents ?? []).slice(0, 60)) {
      if (!s.profile_id) continue;
      const { data: stats } = await db.rpc("get_student_subject_stats", { p_student_id: s.id });
      const rows = stats ?? [];
      const conducted = rows.reduce((a, r) => a + Number(r.total_conducted ?? 0), 0);
      const attended = rows.reduce((a, r) => a + Number(r.effective_attended ?? 0), 0);
      if (conducted >= 4 && attended / conducted * 100 < minThreshold) {
        notifyLowIds.push(s.profile_id);
      }
    }
    if (notifyLowIds.length > 0) {
      await db.from("notifications").insert(
        notifyLowIds.map((uid) => ({
          user_id: uid,
          title: "Attendance Shortage Reminder",
          message: `Your overall attendance is currently below ${minThreshold}%. Open your Recovery Planner to stay eligible.`,
          category: "shortage",
          link: "/student/recovery-planner"
        }))
      );
      await sendFcmPushToUsers({
        userIds: notifyLowIds,
        title: "Attendance Reminder",
        body: "Check your subject attendance status and recovery plan inside Attendify.",
        link: "/student/recovery-planner",
        preferenceKey: "shortage_alerts"
      });
      lowAttendanceAlerts = notifyLowIds.length;
    }
    const hb = await pingBetterStackHeartbeat(cfg.betterstackHeartbeatUrl);
    if (runRow?.id) {
      await db.from("system_maintenance_runs").update({
        status: "completed",
        heartbeat_sent: hb.sent,
        heartbeat_status: hb.status,
        cleaned_sessions: cleanedSessions,
        retried_jobs: retriedJobs,
        removed_push_tokens: removedPushTokens,
        low_attendance_alerts: lowAttendanceAlerts,
        duration_ms: Date.now() - startedMs,
        completed_at: (/* @__PURE__ */ new Date()).toISOString(),
        error_summary: hb.sent ? null : `Trigger=${triggerSource}; today=${todayTag}; heartbeat_skipped_or_unreached`
      }).eq("id", runRow.id);
    }
    return {
      ok: true,
      cleanedSessions,
      retriedJobs,
      removedPushTokens,
      lowAttendanceAlerts,
      heartbeatSent: hb.sent,
      heartbeatStatus: hb.status
    };
  } catch (err) {
    captureServerException(err, { jobType: "daily_maintenance" });
    if (runRow?.id) {
      await db.from("system_maintenance_runs").update({
        status: "failed",
        heartbeat_sent: false,
        duration_ms: Date.now() - startedMs,
        completed_at: (/* @__PURE__ */ new Date()).toISOString(),
        error_summary: err instanceof Error ? err.message.slice(0, 240) : "Maintenance failure"
      }).eq("id", runRow.id);
    }
    throw err;
  }
}
async function processOutboxRecord(record) {
  const db = getServerDb();
  const jobType = String(record.job_type ?? record.template_key ?? "");
  const payload = record.payload ?? {};
  const outboxId = String(record.id);
  const attempts = Number(record.attempts ?? 0) + 1;
  const maxAttempts = Number(record.max_attempts ?? 3);
  try {
    await db.from("notification_outbox").update({ status: "processing", attempts }).eq("id", outboxId);
    const summary = { jobType };
    if (payload.userIds && payload.userIds.length > 0 && payload.title && payload.body) {
      if (payload.insertInApp === true) {
        const rows = payload.userIds.map((uid) => ({
          user_id: uid,
          title: payload.title,
          message: payload.body,
          category: payload.category ?? "attendance",
          link: payload.link ?? "/"
        }));
        await db.from("notifications").insert(rows);
        summary.inAppInserted = rows.length;
      }
      const pushRes = await sendFcmPushToUsers({
        userIds: payload.userIds,
        title: payload.title,
        body: payload.body,
        link: payload.link,
        preferenceKey: payload.preferenceKey
      });
      summary.push = pushRes;
    }
    if (payload.emailRecipient?.email) {
      const mailRes = await sendTransactionalEmail({
        recipientEmail: payload.emailRecipient.email,
        recipientName: payload.emailRecipient.name,
        templateKey: payload.emailRecipient.templateKey,
        variables: payload.emailRecipient.variables,
        idempotencyKey: `outbox_mail:${String(record.idempotency_key ?? outboxId)}`
      });
      summary.emailStatus = mailRes.status;
    }
    await db.from("notification_outbox").update({
      status: "sent",
      processed_at: (/* @__PURE__ */ new Date()).toISOString(),
      last_error: null
    }).eq("id", outboxId);
    return summary;
  } catch (err) {
    const nextStatus = attempts >= maxAttempts ? "dead_letter" : "pending";
    await db.from("notification_outbox").update({
      status: nextStatus,
      last_error: err instanceof Error ? err.message.slice(0, 240) : "Outbox execution failed",
      next_retry_at: new Date(Date.now() + attempts * 12e4).toISOString()
    }).eq("id", outboxId);
    throw err;
  }
}
async function handleQstashCallback(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Method not allowed." }), true;
  }
  const receiver = getQStashReceiver();
  if (!receiver) {
    return sendJson(res, 503, { error: "QStash signing keys not configured on server." }), true;
  }
  const signature = req.headers["upstash-signature"];
  const messageIdHeader = req.headers["upstash-message-id"];
  const qstashMessageId = typeof messageIdHeader === "string" ? messageIdHeader : null;
  if (typeof signature !== "string" || !signature.trim()) {
    return sendJson(res, 401, { error: "Missing Upstash-Signature header." }), true;
  }
  const rawBody = await readRawBody(req, 256e3);
  const cfg = getServerConfig();
  const host = typeof req.headers.host === "string" ? req.headers.host : "";
  const previewCallbackUrl = process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.replace(/^https?:\/\//i, "")}/api/jobs/qstash` : "";
  const callbackUrl = previewCallbackUrl ? previewCallbackUrl : cfg.appUrl && !cfg.appUrl.includes("localhost") ? `${cfg.appUrl}/api/jobs/qstash` : host ? `https://${host}/api/jobs/qstash` : void 0;
  try {
    const valid = await receiver.verify({
      signature,
      body: rawBody,
      url: callbackUrl
    });
    if (!valid) {
      return sendJson(res, 401, { error: "Invalid QStash signature." }), true;
    }
  } catch (err) {
    captureServerException(err, { route: "/jobs/qstash", method: "POST", status: 401 });
    return sendJson(res, 401, { error: "QStash signature verification failed." }), true;
  }
  let parsed = {};
  try {
    parsed = JSON.parse(rawBody || "{}");
  } catch {
    return sendJson(res, 400, { error: "Invalid QStash JSON payload." }), true;
  }
  const jobType = parsed.jobType ?? "daily_maintenance";
  const idempotencyKey = jobType === "daily_maintenance" ? `maint:kolkata:${todayKolkataKey()}` : parsed.idempotencyKey || (qstashMessageId ? `qmsg:${qstashMessageId}` : `${jobType}:${todayUtcKey()}`);
  const db = getServerDb();
  const startedMs = Date.now();
  const { data: existingExec } = await db.from("background_job_executions").select("id, status, started_at").eq("idempotency_key", idempotencyKey).maybeSingle();
  if (existingExec?.status === "completed") {
    return sendJson(res, 200, { ok: true, idempotentSkip: true }), true;
  }
  if (existingExec?.status === "processing" && existingExec.started_at) {
    const startedAgeMs = Date.now() - Date.parse(String(existingExec.started_at));
    if (Number.isFinite(startedAgeMs) && startedAgeMs < 3e5) {
      return sendJson(res, 200, { ok: true, idempotentSkip: true, inProgress: true }), true;
    }
  }
  await db.from("background_job_executions").upsert(
    {
      idempotency_key: idempotencyKey,
      job_type: jobType,
      qstash_message_id: qstashMessageId,
      status: "processing",
      started_at: (/* @__PURE__ */ new Date()).toISOString()
    },
    { onConflict: "idempotency_key" }
  );
  try {
    let summary = {};
    if (jobType === "daily_maintenance") {
      summary = await runDailyMaintenanceTask("qstash_schedule");
    } else if (parsed.outboxId) {
      const { data: outboxRow } = await db.from("notification_outbox").select("*").eq("id", parsed.outboxId).maybeSingle();
      if (outboxRow && outboxRow.status !== "sent") {
        summary = await processOutboxRecord(outboxRow);
      } else {
        summary = { skipped: true, reason: "already_sent_or_missing" };
      }
    }
    await db.from("background_job_executions").update({
      status: "completed",
      duration_ms: Date.now() - startedMs,
      summary,
      completed_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("idempotency_key", idempotencyKey);
    return sendJson(res, 200, { ok: true, jobType, summary }), true;
  } catch (err) {
    captureServerException(err, { route: "/jobs/qstash", method: "POST", status: 500, jobType });
    await db.from("background_job_executions").update({
      status: "failed",
      duration_ms: Date.now() - startedMs,
      error_message: err instanceof Error ? err.message.slice(0, 240) : "Job failed",
      completed_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("idempotency_key", idempotencyKey);
    return sendJson(res, 500, { error: "Background job execution failed; eligible for retry." }), true;
  }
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
  if (options?.requireMfa !== false && !await isAdminMfaSatisfied(session)) {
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
  if ((subPath === "/live-activity" || subPath === "/live-activity/export") && req.method === "GET") {
    const admin = await requireVerifiedAdmin(req, res, { requireMfa: true });
    if (!admin) return true;
    const rl = await consumeRateLimit(`live_activity:${admin.userId}:${ipHash}`, 120, 60, 60);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: "Live activity refresh rate exceeded. Wait a few seconds before retrying." }), true;
    }
    const reqUrl = new URL(req.url ?? "/api/admin/live-activity", "http://localhost");
    const parsedQuery = parseLiveActivityQuery(reqUrl);
    if (!parsedQuery.ok) {
      return sendJson(res, 400, { error: parsedQuery.error }), true;
    }
    if (subPath === "/live-activity/export") {
      const csv = await getLiveActivityCsvExport(parsedQuery.data);
      res.statusCode = 200;
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="attendify-live-activity.csv"');
      res.end(csv);
      return true;
    }
    const payload = await getLiveActivityDashboardData(parsedQuery.data);
    res.setHeader("Cache-Control", "no-store");
    sendJson(res, 200, { ok: true, ...payload });
    return true;
  }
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
    if (decision === "approved" || decision === "rejected") {
      void enqueueBackgroundJob({
        jobType: "account_approval_notify",
        idempotencyKey: `acct_decision:${applicationId}:${decision}`,
        channel: "push",
        payload: {
          userIds: [String(app.user_id)],
          insertInApp: true,
          title: decision === "approved" ? "Account Approved" : "Registration Update",
          body: decision === "approved" ? "Your student registration has been approved. Open Attendify to access your portal." : "An administrator updated your registration status. Check your email for details.",
          category: "approval",
          link: decision === "approved" ? "/student/dashboard" : "/account/pending"
        }
      });
    }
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
      await Promise.all([
        revokeUserSessions(targetUserId, null, `Account ${newStatus}: ${reason}`),
        revokeTrustedDevicesForUser(targetUserId, `Account ${newStatus}: ${reason}`)
      ]);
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
    const [count, devicesRevoked] = await Promise.all([
      revokeUserSessions(targetUserId, null, "Administrator security revocation"),
      revokeTrustedDevicesForUser(targetUserId, "Administrator security revocation")
    ]);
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
      metadata: { revokedCount: count, devicesRevoked }
    });
    sendJson(res, 200, { ok: true, revokedCount: count, devicesRevoked });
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
  if ((subPath === "/jobs/maintenance" || subPath === "/jobs/recover-outbox") && req.method === "POST") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const result = await runDailyMaintenanceTask("admin_manual");
    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: "admin",
      eventType: "ADMIN_MAINTENANCE_EXECUTED",
      severity: "info",
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: result
    });
    sendJson(res, 200, result);
    return true;
  }
  if (subPath === "/campus-security" && req.method === "GET") {
    const admin = await requireVerifiedAdmin(req, res, { requireMfa: true });
    if (!admin) return true;
    const [settings, devReqRes, locRes, deptRes] = await Promise.all([
      getInstitutionSettingsWithRedis(),
      db.from("attendance_device_requests").select("*, student:students(id, full_name, roll_number, prn_number)").order("created_at", { ascending: false }).limit(40),
      db.from("campus_locations").select("*, department:departments(id, code, name)").order("is_default", { ascending: false }).order("name", { ascending: true }),
      db.from("departments").select("id, code, name").order("name", { ascending: true })
    ]);
    sendJson(res, 200, {
      ok: true,
      campusSecurity: {
        enable_presence_guard: settings?.enable_presence_guard !== false,
        campus_name: String(settings?.campus_name ?? "Main Campus"),
        campus_latitude: typeof settings?.campus_latitude === "number" ? settings.campus_latitude : null,
        campus_longitude: typeof settings?.campus_longitude === "number" ? settings.campus_longitude : null,
        campus_radius_meters: Number(settings?.campus_radius_meters ?? 100),
        geofencing_enabled: Boolean(settings?.geofencing_enabled),
        max_location_accuracy_meters: Number(settings?.max_location_accuracy_meters ?? 100),
        approved_attendance_devices_limit: Number(settings?.approved_attendance_devices_limit ?? 1),
        live_attendance_session_minutes: Number(settings?.live_attendance_session_minutes ?? 2)
      },
      campusLocations: locRes.data ?? [],
      departments: deptRes.data ?? [],
      deviceRequests: devReqRes.data ?? [],
      disablePresenceGuardEnv: cfg.disablePresenceGuard
    });
    return true;
  }
  if (subPath === "/campus-security" && req.method === "POST") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const body = await readJsonBody(req);
    const campusName = String(body.campus_name ?? "Main Campus").trim().slice(0, 120);
    const geofencingEnabled = Boolean(body.geofencing_enabled);
    const enablePresenceGuard = body.enable_presence_guard !== false;
    const radiusMeters = Math.round(Number(body.campus_radius_meters ?? 100));
    const maxAccuracyMeters = Math.round(Number(body.max_location_accuracy_meters ?? 100));
    const approvedDevicesLimit = Math.round(Number(body.approved_attendance_devices_limit ?? 1));
    const sessionMinutes = Math.round(Number(body.live_attendance_session_minutes ?? 2));
    if (!campusName || campusName.length < 2) {
      return sendJson(res, 400, { error: "Campus name must be at least 2 characters." }), true;
    }
    if (!Number.isFinite(radiusMeters) || radiusMeters < 20 || radiusMeters > 5e3) {
      return sendJson(res, 400, { error: "Attendance radius must be between 20 and 5000 metres." }), true;
    }
    if (!Number.isFinite(maxAccuracyMeters) || maxAccuracyMeters < 10 || maxAccuracyMeters > 1e3) {
      return sendJson(res, 400, { error: "Maximum acceptable location accuracy must be between 10 and 1000 metres." }), true;
    }
    if (!Number.isFinite(approvedDevicesLimit) || approvedDevicesLimit < 1 || approvedDevicesLimit > 5) {
      return sendJson(res, 400, { error: "Approved attendance devices per student must be between 1 and 5." }), true;
    }
    if (!Number.isFinite(sessionMinutes) || sessionMinutes < 1 || sessionMinutes > 60) {
      return sendJson(res, 400, { error: "Attendance session duration must be between 1 and 60 minutes." }), true;
    }
    let campusLat = null;
    let campusLng = null;
    const hasCoords = body.campus_latitude !== null && body.campus_latitude !== void 0 && body.campus_latitude !== "" && body.campus_longitude !== null && body.campus_longitude !== void 0 && body.campus_longitude !== "";
    if (hasCoords) {
      const coordCheck = validateCoordinates(body.campus_latitude, body.campus_longitude);
      if (!coordCheck.ok) {
        return sendJson(res, 400, { error: coordCheck.error }), true;
      }
      campusLat = coordCheck.lat;
      campusLng = coordCheck.lng;
    } else if (geofencingEnabled) {
      return sendJson(res, 400, { error: "Valid campus latitude and longitude are required when geofencing is enabled." }), true;
    }
    const { data: currentSettings } = await db.from("institution_settings").select("*").limit(1).maybeSingle();
    if (!currentSettings?.id) {
      return sendJson(res, 404, { error: "Institution settings row not found." }), true;
    }
    const beforeConfig = {
      enable_presence_guard: currentSettings.enable_presence_guard ?? true,
      campus_name: currentSettings.campus_name ?? "Main Campus",
      campus_latitude: currentSettings.campus_latitude ?? null,
      campus_longitude: currentSettings.campus_longitude ?? null,
      campus_radius_meters: currentSettings.campus_radius_meters ?? 100,
      geofencing_enabled: currentSettings.geofencing_enabled ?? false,
      max_location_accuracy_meters: currentSettings.max_location_accuracy_meters ?? 100,
      approved_attendance_devices_limit: currentSettings.approved_attendance_devices_limit ?? 1,
      live_attendance_session_minutes: currentSettings.live_attendance_session_minutes ?? 2
    };
    const afterConfig = {
      enable_presence_guard: enablePresenceGuard,
      campus_name: campusName,
      campus_latitude: campusLat,
      campus_longitude: campusLng,
      campus_radius_meters: radiusMeters,
      geofencing_enabled: geofencingEnabled,
      max_location_accuracy_meters: maxAccuracyMeters,
      approved_attendance_devices_limit: approvedDevicesLimit,
      live_attendance_session_minutes: sessionMinutes
    };
    const { error: updErr } = await db.from("institution_settings").update(afterConfig).eq("id", currentSettings.id);
    if (updErr) {
      return sendJson(res, 500, { error: updErr.message || "Failed to update campus security settings." }), true;
    }
    if (campusLat !== null && campusLng !== null) {
      const { data: defLoc } = await db.from("campus_locations").select("id").eq("is_default", true).limit(1).maybeSingle();
      if (defLoc?.id) {
        await db.from("campus_locations").update({
          name: campusName,
          latitude: campusLat,
          longitude: campusLng,
          radius_meters: radiusMeters,
          max_accuracy_meters: maxAccuracyMeters,
          is_active: true
        }).eq("id", defLoc.id);
      } else {
        await db.from("campus_locations").insert({
          name: campusName,
          department_id: null,
          latitude: campusLat,
          longitude: campusLng,
          radius_meters: radiusMeters,
          max_accuracy_meters: maxAccuracyMeters,
          is_default: true,
          is_active: true,
          created_by: admin.userId
        });
      }
    }
    invalidateInstitutionSettingsCache();
    await Promise.all([
      invalidateInstitutionSettingsRedisCache(),
      logSecurityEvent({
        actorId: admin.userId,
        actorEmail: admin.email,
        actorRole: "admin",
        eventType: "CAMPUS_SECURITY_UPDATED",
        severity: "warning",
        targetResource: String(currentSettings.id),
        aalLevel: admin.aalLevel,
        ipHash,
        userAgent: ua,
        metadata: { before: beforeConfig, after: afterConfig, changedAt: (/* @__PURE__ */ new Date()).toISOString() }
      }),
      db.from("activity_logs").insert({
        actor_id: admin.userId,
        actor_role: "admin",
        action: "CAMPUS_SECURITY_UPDATED",
        entity_type: "institution_settings",
        entity_id: currentSettings.id,
        metadata: { before: beforeConfig, after: afterConfig }
      })
    ]);
    sendJson(res, 200, { ok: true, campusSecurity: afterConfig });
    return true;
  }
  if (subPath === "/campus-locations" && req.method === "POST") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const body = await readJsonBody(req);
    const id = body.id ? String(body.id).trim() : null;
    const name = String(body.name ?? "").trim().slice(0, 120);
    const rawDept = body.departmentId ?? body.department_id;
    const departmentId = rawDept ? String(rawDept).trim() : null;
    const radiusMeters = Math.round(Number(body.radiusMeters ?? body.radius_meters ?? 100));
    const maxAccuracyMeters = Math.round(Number(body.maxAccuracyMeters ?? body.max_accuracy_meters ?? 100));
    const isDefault = Boolean(body.isDefault ?? body.is_default);
    const isActive = (body.isActive ?? body.is_active) !== false;
    if (!name || name.length < 2) {
      return sendJson(res, 400, { error: "Location name must be at least 2 characters." }), true;
    }
    const coordCheck = validateCoordinates(body.latitude, body.longitude);
    if (!coordCheck.ok) {
      return sendJson(res, 400, { error: coordCheck.error }), true;
    }
    if (!Number.isFinite(radiusMeters) || radiusMeters < 20 || radiusMeters > 5e3) {
      return sendJson(res, 400, { error: "Radius must be between 20 and 5000 metres." }), true;
    }
    if (!Number.isFinite(maxAccuracyMeters) || maxAccuracyMeters < 10 || maxAccuracyMeters > 1e3) {
      return sendJson(res, 400, { error: "Acceptable GPS accuracy must be between 10 and 1000 metres." }), true;
    }
    let beforeRow = null;
    if (id) {
      const { data: ex } = await db.from("campus_locations").select("*").eq("id", id).maybeSingle();
      if (!ex) return sendJson(res, 404, { error: "Campus location not found." }), true;
      beforeRow = ex;
    }
    if (isDefault) {
      await db.from("campus_locations").update({ is_default: false }).neq("id", id ?? "00000000-0000-0000-0000-000000000000");
    }
    const rowData = {
      name,
      department_id: departmentId || null,
      latitude: coordCheck.lat,
      longitude: coordCheck.lng,
      radius_meters: radiusMeters,
      max_accuracy_meters: maxAccuracyMeters,
      is_default: isDefault,
      is_active: isActive,
      ...id ? {} : { created_by: admin.userId }
    };
    const { data: savedLoc, error: saveErr } = id ? await db.from("campus_locations").update(rowData).eq("id", id).select("*, department:departments(id, code, name)").single() : await db.from("campus_locations").insert(rowData).select("*, department:departments(id, code, name)").single();
    if (saveErr || !savedLoc) {
      return sendJson(res, 500, { error: saveErr?.message || "Unable to save campus location." }), true;
    }
    if (isDefault && isActive) {
      await db.from("institution_settings").update({
        campus_name: name,
        campus_latitude: coordCheck.lat,
        campus_longitude: coordCheck.lng,
        campus_radius_meters: radiusMeters,
        max_location_accuracy_meters: maxAccuracyMeters
      }).neq("id", "00000000-0000-0000-0000-000000000000");
      invalidateInstitutionSettingsCache();
      await invalidateInstitutionSettingsRedisCache();
    }
    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: "admin",
      eventType: "CAMPUS_LOCATION_SAVED",
      severity: "warning",
      targetResource: String(savedLoc.id),
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: { before: beforeRow, after: rowData }
    });
    sendJson(res, 200, { ok: true, location: savedLoc });
    return true;
  }
  if (subPath.startsWith("/campus-locations/") && req.method === "DELETE") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const locId = subPath.slice("/campus-locations/".length).trim();
    if (!/^[0-9a-f-]{36}$/i.test(locId)) {
      return sendJson(res, 400, { error: "Valid campus location ID is required." }), true;
    }
    const { data: existing } = await db.from("campus_locations").select("*").eq("id", locId).maybeSingle();
    if (!existing) {
      return sendJson(res, 404, { error: "Campus location not found." }), true;
    }
    await Promise.all([
      db.from("campus_locations").delete().eq("id", locId),
      logSecurityEvent({
        actorId: admin.userId,
        actorEmail: admin.email,
        actorRole: "admin",
        eventType: "CAMPUS_LOCATION_DELETED",
        severity: "warning",
        targetResource: locId,
        aalLevel: admin.aalLevel,
        ipHash,
        userAgent: ua,
        metadata: { deleted: existing }
      })
    ]);
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (subPath === "/campus-security/test-location" && req.method === "POST") {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;
    const body = await readJsonBody(req);
    const probeCoord = validateCoordinates(body.latitude, body.longitude);
    if (!probeCoord.ok) {
      return sendJson(res, 400, { error: probeCoord.error }), true;
    }
    let targetLat = null;
    let targetLng = null;
    let radiusMeters = 100;
    let maxAccuracyMeters = 100;
    let campusName = "Main Campus";
    if (body.locationId) {
      const locRes = await db.from("campus_locations").select("name, latitude, longitude, radius_meters, max_accuracy_meters").eq("id", String(body.locationId).trim()).maybeSingle();
      if (!locRes.data) {
        return sendJson(res, 404, { error: "Selected campus zone was not found." }), true;
      }
      targetLat = Number(locRes.data.latitude);
      targetLng = Number(locRes.data.longitude);
      radiusMeters = Number(locRes.data.radius_meters ?? 100);
      maxAccuracyMeters = Number(locRes.data.max_accuracy_meters ?? 100);
      campusName = String(locRes.data.name ?? campusName);
    } else if (body.targetLatitude !== void 0 && body.targetLongitude !== void 0 && body.targetLatitude !== null && body.targetLongitude !== null) {
      const tgt = validateCoordinates(body.targetLatitude, body.targetLongitude);
      if (!tgt.ok) return sendJson(res, 400, { error: tgt.error }), true;
      targetLat = tgt.lat;
      targetLng = tgt.lng;
      radiusMeters = Math.min(5e3, Math.max(20, Math.round(Number(body.radiusMeters ?? 100))));
      maxAccuracyMeters = Math.min(1e3, Math.max(10, Math.round(Number(body.maxAccuracyMeters ?? 100))));
    } else {
      const settings = await getInstitutionSettingsWithRedis();
      if (typeof settings?.campus_latitude === "number" && typeof settings?.campus_longitude === "number") {
        targetLat = settings.campus_latitude;
        targetLng = settings.campus_longitude;
        radiusMeters = Number(settings.campus_radius_meters ?? 100);
        maxAccuracyMeters = Number(settings.max_location_accuracy_meters ?? 100);
        campusName = String(settings.campus_name ?? campusName);
      }
    }
    if (targetLat === null || targetLng === null) {
      return sendJson(res, 400, { error: "Enter or save campus coordinates before testing boundary distance." }), true;
    }
    const distanceMeters = computeHaversineMeters(probeCoord.lat, probeCoord.lng, targetLat, targetLng);
    const accuracy = body.accuracyMeters ? Math.round(Number(body.accuracyMeters)) : null;
    const withinBoundary = distanceMeters <= radiusMeters;
    const accuracyOk = accuracy === null || accuracy <= maxAccuracyMeters;
    sendJson(res, 200, {
      ok: true,
      campusName,
      distanceMeters,
      radiusMeters,
      inside: withinBoundary,
      withinBoundary,
      accuracyOk,
      maxAccuracyMeters,
      reportedAccuracyMeters: accuracy ?? 0
    });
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
    if (!await isAdminMfaSatisfied(session)) {
      return sendJson(res, 403, { error: "Administrator MFA (AAL2) enrollment and verification required." }), true;
    }
    const cacheKey = buildCacheKey(instId, "admin", "overview");
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
      fenceKey,
      fetcher: async () => {
        const todayStartIso = `${today}T00:00:00+05:30`;
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const [
          rpcResult,
          settingsRow,
          liveSessRes,
          liveCheckinsRes,
          liveExRes,
          devReqPendRes,
          camCountRes,
          shortageRecRes
        ] = await Promise.all([
          db.rpc("get_admin_dashboard_overview", { p_today: today, p_dow: dow }),
          getInstitutionSettingsWithRedis(),
          db.from("qr_attendance_tokens").select("id", { count: "exact", head: true }).eq("session_mode", "presence_guard").eq("is_active", true).is("finalized_session_id", null).gt("expires_at", nowIso),
          db.from("qr_checkins").select("id", { count: "exact", head: true }).in("verification_status", ["verified", "assisted_verified"]).gte("checked_in_at", todayStartIso),
          db.from("qr_checkins").select("id", { count: "exact", head: true }).in("verification_status", ["pending_teacher", "rejected"]).gte("checked_in_at", todayStartIso),
          db.from("attendance_device_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
          db.from("campus_locations").select("id", { count: "exact", head: true }).eq("is_active", true),
          db.from("attendance_records").select("student_id, status").limit(2e3)
        ]);
        const minPct = Number(settingsRow?.min_attendance_percentage ?? 75);
        const byStudent = /* @__PURE__ */ new Map();
        for (const r of shortageRecRes.data ?? []) {
          const cur = byStudent.get(r.student_id) ?? { attended: 0, total: 0 };
          cur.total += 1;
          if (["present", "late", "approved_leave"].includes(r.status)) cur.attended += 1;
          byStudent.set(r.student_id, cur);
        }
        let shortageStudentsCount = 0;
        for (const v of byStudent.values()) {
          if (v.total > 0 && calcPct(v.attended, v.total) < minPct) {
            shortageStudentsCount += 1;
          }
        }
        const missionStats = {
          activeLiveSessionsCount: liveSessRes.count ?? 0,
          liveCheckinsTodayCount: liveCheckinsRes.count ?? 0,
          liveExceptionsCount: (liveExRes.count ?? 0) + (devReqPendRes.count ?? 0),
          shortageStudentsCount
        };
        const campusGeofenceStatus = {
          geofencingEnabled: Boolean(settingsRow?.geofencing_enabled),
          enablePresenceGuard: settingsRow?.enable_presence_guard !== false,
          campusName: String(settingsRow?.campus_name ?? "Main Campus"),
          radiusMeters: Number(settingsRow?.campus_radius_meters ?? 100),
          maxAccuracyMeters: Number(settingsRow?.max_location_accuracy_meters ?? 100),
          campusLocationsCount: camCountRes.count ?? 0,
          coordinatesConfigured: typeof settingsRow?.campus_latitude === "number" && typeof settingsRow?.campus_longitude === "number"
        };
        if (!rpcResult.error && rpcResult.data) {
          const payload = rpcResult.data;
          const normalizedLogs = Array.isArray(payload.logs) ? payload.logs.map((l) => ({ ...l, actor_role: l.actor_role ?? "system" })) : [];
          return {
            ok: true,
            source: "rpc",
            ...payload,
            stats: { ...payload.stats ?? {}, ...missionStats },
            campusGeofenceStatus,
            logs: normalizedLogs
          };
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
        if (stAll.error && deptRes.error && subRes.error) {
          throw new HttpError(503, `Database temporarily unavailable: ${stAll.error.message}`);
        }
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
            totalAssessedFines,
            ...missionStats
          },
          campusGeofenceStatus,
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
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const [rpcRes, liveRes, leavesRes, devReqRes] = await Promise.all([
          db.rpc("get_teacher_dashboard_overview", {
            p_teacher_id: resolvedTeacherId,
            p_today: today,
            p_dow: dow
          }),
          db.from("qr_attendance_tokens").select("id, expires_at, subject:subjects(code, name), division:divisions(name)").eq("teacher_id", resolvedTeacherId).eq("session_mode", "presence_guard").eq("is_active", true).is("finalized_session_id", null).gt("expires_at", nowIso).order("created_at", { ascending: false }).limit(3),
          db.from("leave_applications").select("id", { count: "exact", head: true }).in("status", ["pending", "under_review"]),
          db.from("attendance_device_requests").select("id", { count: "exact", head: true }).eq("status", "pending")
        ]);
        const opsExtra = {
          activeLiveSessions: liveRes.data ?? [],
          pendingLeavesCount: leavesRes.count ?? 0,
          pendingDeviceRequestsCount: devReqRes.count ?? 0
        };
        if (!rpcRes.error && rpcRes.data) {
          return { ok: true, source: "rpc", ...rpcRes.data, ...opsExtra };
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
        if (assignRes.error && ttRes.error && sessRecentRes.error) {
          throw new HttpError(503, `Database temporarily unavailable: ${assignRes.error.message}`);
        }
        return {
          ok: true,
          source: "fallback",
          assignments: assignRes.data ?? [],
          todayLectures: sortedLectures,
          todaySessions: sessTodayRes.data ?? [],
          recentSessions: sessRecentRes.data ?? [],
          drafts: draftRes.data ?? [],
          pendingCorrections: corrRes.count ?? 0,
          ...opsExtra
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
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const [rpcRes, notifRes, devRes] = await Promise.all([
          db.rpc("get_student_dashboard_overview", {
            p_student_id: studentRow.id,
            p_today: today,
            p_dow: dow
          }),
          db.from("notifications").select("id, title, message, category, link, is_read, created_at").eq("user_id", session.userId).order("created_at", { ascending: false }).limit(4),
          db.from("trusted_devices").select("id, is_attendance_approved, attendance_device_revoked_at").eq("user_id", session.userId).eq("is_trusted", true).is("revoked_at", null).gt("expires_at", nowIso)
        ]);
        const activeDevs = devRes.data ?? [];
        const studentExtras = {
          recentNotifications: notifRes.data ?? [],
          deviceSecuritySummary: {
            trustedLoginCount: activeDevs.length,
            approvedAttendanceCount: activeDevs.filter(
              (d) => d.is_attendance_approved && !d.attendance_device_revoked_at
            ).length
          }
        };
        if (!rpcRes.error && rpcRes.data) {
          return { ok: true, source: "rpc", ...rpcRes.data, ...studentExtras };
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
        if (statsRes.error && recRes.error && ttRes.error) {
          throw new HttpError(503, `Database temporarily unavailable: ${statsRes.error.message}`);
        }
        const allRecs = recRes.data ?? [];
        const theoryList = allRecs.filter((r) => r.session?.lecture_type === "Theory" || r.session?.lecture_type === "Tutorial");
        const practicalList = allRecs.filter((r) => r.session?.lecture_type === "Practical");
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
          })),
          ...studentExtras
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
      if (!await isAdminMfaSatisfied(session)) {
        return sendJson(res, 403, { error: "Administrator MFA (AAL2) enrollment and verification required." }), true;
      }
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
          if (tsRes.error && subRes.error && entriesRes.error) {
            throw new HttpError(503, `Database temporarily unavailable: ${tsRes.error.message}`);
          }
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
          const { data, error } = await db.from("attendance_sessions").select("*").eq("session_date", today);
          if (error) throw new HttpError(503, `Database temporarily unavailable: ${error.message}`);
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
        const [{ count, error }, itemsRes] = await Promise.all([
          db.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", session.userId).eq("is_read", false),
          db.from("notifications").select("id, title, message, category, link, is_read, created_at").eq("user_id", session.userId).order("created_at", { ascending: false }).limit(4)
        ]);
        if (error) throw new HttpError(503, `Database temporarily unavailable: ${error.message}`);
        return { count: count ?? 0, items: itemsRes.data ?? [] };
      }
    });
    sendJson(
      res,
      200,
      { ok: true, count: data.count, items: data.items ?? [], cache: cacheStatus },
      { "X-Cache": cacheStatus.toUpperCase() }
    );
    return true;
  }
  if (subPath === "/system-health") {
    if (session.role !== "admin") {
      return sendJson(res, 403, { error: "Administrator privileges required." }), true;
    }
    if (!await isAdminMfaSatisfied(session)) {
      return sendJson(res, 403, { error: "Administrator MFA (AAL2) enrollment and verification required." }), true;
    }
    const dbStart = performance.now();
    const [
      redisHealth,
      dbHealthRes,
      activeSessRes,
      quota,
      settingsRes,
      outboxPendingRes,
      outboxFailedRes,
      outboxDeadRes,
      outboxSentRes,
      jobsCompletedRes,
      jobsFailedRes,
      recentJobErrorsRes,
      maintLatestRes,
      pushTokensRes,
      secErrorsRes
    ] = await Promise.all([
      pingRedisHealth(),
      db.from("institution_settings").select("id").limit(1).maybeSingle(),
      db.from("auth_sessions").select("id", { count: "exact", head: true }).is("revoked_at", null).gt("idle_expires_at", (/* @__PURE__ */ new Date()).toISOString()),
      getBrevoQuotaStats(),
      db.from("institution_settings").select("daily_email_budget").limit(1).maybeSingle(),
      db.from("notification_outbox").select("id", { count: "exact", head: true }).eq("status", "pending"),
      db.from("notification_outbox").select("id", { count: "exact", head: true }).eq("status", "failed"),
      db.from("notification_outbox").select("id", { count: "exact", head: true }).eq("status", "dead_letter"),
      db.from("notification_outbox").select("id", { count: "exact", head: true }).eq("status", "sent"),
      db.from("background_job_executions").select("id", { count: "exact", head: true }).eq("status", "completed"),
      db.from("background_job_executions").select("id", { count: "exact", head: true }).in("status", ["failed", "dead_letter"]),
      db.from("background_job_executions").select("id, job_type, status, error_message, created_at").in("status", ["failed", "dead_letter"]).order("created_at", { ascending: false }).limit(8),
      db.from("system_maintenance_runs").select("*").eq("run_type", "daily_maintenance").order("started_at", { ascending: false }).limit(1).maybeSingle(),
      db.from("push_device_tokens").select("id", { count: "exact", head: true }).eq("is_active", true),
      db.from("security_audit_logs").select("id, event_type, severity, created_at").in("severity", ["high", "critical"]).order("created_at", { ascending: false }).limit(6)
    ]);
    const dbPingMs = Number((performance.now() - dbStart).toFixed(1));
    const apiPerf = getApiPerformanceSummary();
    const totalApiReqs = apiPerf.routes.reduce((s, r) => s + r.count, 0);
    const totalApiErrors = apiPerf.routes.reduce((s, r) => s + r.errorCount, 0);
    const dailyRedisLimitRef = 1e4;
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
    const pendingJobsCount = outboxPendingRes.count ?? 0;
    const failedJobsCount = (outboxFailedRes.count ?? 0) + (outboxDeadRes.count ?? 0);
    if (failedJobsCount > 0) {
      warnings.push({
        level: "warning",
        source: "QStash Outbox",
        message: `${failedJobsCount} background job(s) require inspection or recovery sweep.`
      });
    }
    sendJson(res, 200, {
      ok: true,
      checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
      configStatus: cfg.statusReport,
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
      jobs: {
        pendingOutbox: pendingJobsCount,
        failedOutbox: failedJobsCount,
        sentOutbox: outboxSentRes.count ?? 0,
        completedExecutions: jobsCompletedRes.count ?? 0,
        failedExecutions: jobsFailedRes.count ?? 0,
        activePushDevices: pushTokensRes.count ?? 0,
        qstashDailyFreeLimit: 500,
        lastMaintenance: maintLatestRes.data ?? null,
        recentJobErrors: recentJobErrorsRes.data ?? [],
        recentSecurityAlerts: secErrorsRes.data ?? []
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
    if (hasForbiddenSelectEmbedding(selectCols, "public")) {
      return sendJson(res, 403, { error: "Nested resource joins are prohibited on public queries." }), true;
    }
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
  if (hasForbiddenSelectEmbedding(selectCols, session.role === "admin" ? "admin" : "non_admin")) {
    return sendJson(res, 403, { error: "Requested resource embedding is prohibited." }), true;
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
import crypto8 from "node:crypto";
function sendRpcError(res, status, message, code = "P0001") {
  sendJson(res, status, { message, error: message, code });
  return true;
}
async function executeSubmitAttendanceAtomic(params) {
  const { payload, session } = params;
  const db = getServerDb();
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
    return { ok: false, status: 400, message: "Missing required session details.", code: "P0001" };
  }
  if (pRecords.length === 0) {
    return { ok: false, status: 400, message: "Attendance records cannot be empty", code: "P0001" };
  }
  let teacherId = null;
  if (session.role === "teacher") {
    const { data: tRow } = await db.from("teachers").select("id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
    if (!tRow || tRow.approval_status !== "approved" || !tRow.is_active) {
      return { ok: false, status: 403, message: "Only approved active teachers can submit attendance", code: "P0001" };
    }
    teacherId = tRow.id;
    const { data: assign } = await db.from("teacher_subject_assignments").select("id").eq("teacher_id", teacherId).eq("subject_id", pSubjectId).eq("division_id", pDivisionId).eq("academic_year_id", pAcademicYearId).eq("semester_id", pSemesterId).maybeSingle();
    if (!assign) {
      return { ok: false, status: 403, message: "You are not assigned to this subject and division", code: "P0001" };
    }
  } else if (session.role !== "admin") {
    return { ok: false, status: 403, message: "Only approved active teachers can submit attendance", code: "P0001" };
  } else {
    const { data: tRow } = await db.from("teacher_subject_assignments").select("teacher_id").eq("subject_id", pSubjectId).eq("division_id", pDivisionId).limit(1).maybeSingle();
    teacherId = tRow?.teacher_id ?? null;
    if (!teacherId) {
      return { ok: false, status: 400, message: "No teacher assignment found for target subject and division", code: "P0001" };
    }
  }
  const studentIds = pRecords.map((r) => String(r.student_id ?? "")).filter(Boolean);
  const { data: approvedLeaves } = await db.from("leave_applications").select("student_id").in("student_id", studentIds).eq("status", "approved").lte("start_date", pSessionDate).gte("end_date", pSessionDate);
  const approvedLeaveSet = new Set((approvedLeaves ?? []).map((l) => l.student_id));
  for (const r of pRecords) {
    const st = String(r.status ?? "");
    if (!["present", "absent", "late", "approved_leave"].includes(st)) {
      return { ok: false, status: 400, message: `Invalid attendance status: ${st}`, code: "P0001" };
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
    return {
      ok: false,
      status: code === "23505" ? 409 : 400,
      message: sessErr?.message ?? "Failed to create attendance session.",
      code
    };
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
    return {
      ok: false,
      status: recErr.code === "23505" ? 409 : 400,
      message: recErr.message,
      code: recErr.code ?? "P0001"
    };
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
    logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: "ATTENDANCE_SUBMITTED",
      outcome: "success",
      severity: "info",
      targetResource: `attendance_session:${sessRow.id}`,
      metadata: { subject_name: subjectName, session_date: pSessionDate, record_count: insertRows.length },
      idempotencyKey: `att_submit:${sessRow.id}`
    }),
    invalidateAttendanceMutationCaches({ studentIds, teacherId }),
    ...notifRows.map((n) => invalidateNotificationUnreadCache(n.user_id)),
    notifRows.length > 0 ? enqueueBackgroundJob({
      jobType: "attendance_submitted_batch",
      idempotencyKey: `att_push:${sessRow.id}`,
      channel: "push",
      payload: {
        userIds: notifRows.map((n) => n.user_id),
        title: "Attendance Updated",
        body: `Classroom attendance recorded for ${pSessionDate}. Open Attendify to review.`,
        category: "attendance",
        link: "/student/history",
        preferenceKey: "attendance_updates"
      }
    }) : Promise.resolve()
  ]);
  return { ok: true, sessionId: sessRow.id };
}
async function handleGatewayRpc(rpcName, payload, session, res) {
  const db = getServerDb();
  if (rpcName === "submit_attendance_atomic") {
    const result = await executeSubmitAttendanceAtomic({ payload, session });
    if (!result.ok) {
      return sendRpcError(res, result.status, result.message, result.code);
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(result.sessionId));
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
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "ATTENDANCE_EDITED_IN_WINDOW",
        outcome: "success",
        severity: "info",
        targetResource: `attendance_record:${rec.id}`,
        metadata: { old_status: rec.status, new_status: pNewStatus },
        idempotencyKey: `att_edit:${rec.id}:${pNewStatus}:${Math.floor(Date.now() / 5e3)}`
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
    await Promise.all([
      db.from("activity_logs").insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: "CORRECTION_SUBMITTED",
        entity_type: "attendance_correction",
        entity_id: corrRow.id,
        metadata: { original: rec.status, updated: pUpdatedStatus, auto_approved: autoApproved }
      }),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "CORRECTION_SUBMITTED",
        outcome: "success",
        severity: "info",
        targetResource: `attendance_correction:${corrRow.id}`,
        metadata: { original: rec.status, updated: pUpdatedStatus, auto_approved: autoApproved },
        idempotencyKey: `corr_sub:${corrRow.id}`
      })
    ]);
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
    } else if (session.role === "hod") {
      const [{ data: hodRows }, { data: stCourse }] = await Promise.all([
        db.from("hod_departments").select("department_id").eq("profile_id", session.userId),
        db.from("students").select("course:courses(department_id)").eq("id", corr.student_id).maybeSingle()
      ]);
      const hodDepts = new Set((hodRows ?? []).map((r) => String(r.department_id)));
      const stDept = String(stCourse?.course?.department_id ?? "");
      if (!stDept || !hodDepts.has(stDept)) {
        return sendRpcError(res, 403, "HOD may only review correction requests within their assigned department");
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
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: `CORRECTION_${pDecision.toUpperCase()}`,
        outcome: "success",
        severity: "info",
        targetResource: `attendance_correction:${pCorrectionId}`,
        metadata: { original_status: corr.original_status, updated_status: corr.updated_status },
        idempotencyKey: `corr_rev:${pCorrectionId}:${pDecision}`
      }),
      invalidateAttendanceMutationCaches({ studentIds: [corr.student_id], teacherId: corr.teacher_id }),
      stRow?.profile_id ? invalidateNotificationUnreadCache(stRow.profile_id) : Promise.resolve(),
      stRow?.profile_id ? enqueueBackgroundJob({
        jobType: "attendance_correction_notify",
        idempotencyKey: `corr_push:${pCorrectionId}:${pDecision}`,
        channel: "push",
        payload: {
          userIds: [stRow.profile_id],
          title: `Correction ${pDecision === "approved" ? "Approved" : "Rejected"}`,
          body: "An attendance correction request was reviewed. Open Attendify for details.",
          category: "correction",
          link: "/student/corrections",
          preferenceKey: "corrections"
        }
      }) : Promise.resolve()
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
    if (session.role === "teacher" || session.role === "hod") {
      const { data: stInfo } = await db.from("students").select("id, course_id, division_id, semester:semesters(semester_number), course:courses(department_id)").eq("id", leave.student_id).maybeSingle();
      if (session.role === "hod") {
        const { data: hodRows } = await db.from("hod_departments").select("department_id").eq("profile_id", session.userId);
        const hodDepts = new Set((hodRows ?? []).map((r) => String(r.department_id)));
        const stDept = String(stInfo?.course?.department_id ?? "");
        if (!stDept || !hodDepts.has(stDept)) {
          return sendRpcError(res, 403, "HOD may only review leave requests for students in their department");
        }
      } else {
        const { data: tRow } = await db.from("teachers").select("id, class_teacher_course_id, class_teacher_year").eq("profile_id", session.userId).maybeSingle();
        if (!tRow) return sendRpcError(res, 403, "Active teacher profile required");
        const semNum = Number(stInfo?.semester?.semester_number ?? 1);
        const stYear = Math.ceil(semNum / 2);
        const isClassTeacher = Boolean(stInfo?.course_id) && tRow.class_teacher_course_id === stInfo?.course_id && Number(tRow.class_teacher_year) === stYear;
        if (!isClassTeacher && stInfo?.division_id) {
          const { data: assign } = await db.from("teacher_subject_assignments").select("id").eq("teacher_id", tRow.id).eq("division_id", stInfo.division_id).limit(1).maybeSingle();
          if (!assign) {
            return sendRpcError(res, 403, "Teachers may only review leave requests for their own class or division");
          }
        } else if (!isClassTeacher) {
          return sendRpcError(res, 403, "Teachers may only review leave requests for their own class or division");
        }
      }
    }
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
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: `LEAVE_${finalStatus.toUpperCase()}`,
        outcome: "success",
        severity: "info",
        targetResource: `leave_application:${pLeaveId}`,
        metadata: { status: finalStatus, auto_updated_records: updatedCount },
        idempotencyKey: `leave_rev:${pLeaveId}:${finalStatus}:${Math.floor(Date.now() / 5e3)}`
      }),
      invalidateAttendanceMutationCaches({ studentIds: [leave.student_id], teacherId: null }),
      stRow?.profile_id ? invalidateNotificationUnreadCache(stRow.profile_id) : Promise.resolve(),
      stRow?.profile_id ? enqueueBackgroundJob({
        jobType: "leave_decision_notify",
        idempotencyKey: `leave_push:${pLeaveId}:${finalStatus}`,
        channel: "push",
        payload: {
          userIds: [stRow.profile_id],
          title: "Leave Request Updated",
          body: `Your leave application status is now ${finalStatus.replace("_", " ")}.`,
          category: "approval",
          link: "/student/leaves",
          preferenceKey: "attendance_updates"
        }
      }) : Promise.resolve()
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
    if (qr.session_mode === "presence_guard") {
      return sendRpcError(
        res,
        403,
        "This lecture uses PresenceGuard Live verification (approved device, campus boundary, and 5-second rotating QR). Use the live scanner instead."
      );
    }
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
    const receipt = `RCPT-${ymd}-${crypto8.randomBytes(3).toString("hex").toUpperCase()}`;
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
  if (rpcName === "teacher_add_own_subject_allocation") {
    if (session.role !== "teacher") {
      return sendRpcError(res, 403, "Only approved teachers can manage their subject allocations");
    }
    const { data: tRow } = await db.from("teachers").select("id, department_id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
    if (!tRow || tRow.approval_status !== "approved" || !tRow.is_active) {
      return sendRpcError(res, 403, "Only approved active teachers can add subject allocations");
    }
    const pDivisionId = String(payload.p_division_id ?? "").trim();
    const pAcademicYearId = String(payload.p_academic_year_id ?? "").trim();
    const pSemesterId = String(payload.p_semester_id ?? "").trim();
    const pExistingSubjectId = payload.p_existing_subject_id ? String(payload.p_existing_subject_id).trim() : null;
    if (!pDivisionId || !pAcademicYearId || !pSemesterId) {
      return sendRpcError(res, 400, "Division, academic year, and semester are required");
    }
    let subjectId = pExistingSubjectId;
    if (!subjectId) {
      const code = String(payload.p_code ?? "").trim().toUpperCase();
      const name = String(payload.p_name ?? "").trim();
      if (!code || !name) {
        return sendRpcError(res, 400, "Subject code and name are required");
      }
      const { data: createdSub, error: subErr } = await db.from("subjects").insert({
        department_id: tRow.department_id,
        course_id: payload.p_course_id ? String(payload.p_course_id) : null,
        semester_id: pSemesterId,
        code,
        name,
        credits: Number(payload.p_credits ?? 4),
        lecture_type: String(payload.p_lecture_type ?? "Theory"),
        total_planned_lectures: Number(payload.p_total_planned_lectures ?? 40),
        created_by_teacher_id: tRow.id
      }).select("id").single();
      if (subErr || !createdSub) {
        return sendRpcError(
          res,
          subErr?.code === "23505" ? 409 : 400,
          subErr?.code === "23505" ? `Subject code ${code} already exists. Switch to "Claim Existing Subject" to assign it.` : subErr?.message ?? "Failed to create subject"
        );
      }
      subjectId = createdSub.id;
    }
    const { error: assignErr } = await db.from("teacher_subject_assignments").insert({
      teacher_id: tRow.id,
      subject_id: subjectId,
      division_id: pDivisionId,
      academic_year_id: pAcademicYearId,
      semester_id: pSemesterId
    });
    if (assignErr) {
      return sendRpcError(res, assignErr.code === "23505" ? 409 : 400, assignErr.message);
    }
    await Promise.all([
      invalidateTimetableCaches(),
      invalidateAttendanceMutationCaches({ studentIds: [], teacherId: tRow.id })
    ]);
    res.statusCode = 204;
    res.end();
    return true;
  }
  if (rpcName === "set_own_class_teacher_role") {
    if (session.role !== "teacher") {
      return sendRpcError(res, 403, "Only teachers can update class teacher assignments");
    }
    const { data: tRow } = await db.from("teachers").select("id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
    if (!tRow || tRow.approval_status !== "approved" || !tRow.is_active) {
      return sendRpcError(res, 403, "Active approved teacher profile required");
    }
    const pCourseId = payload.p_course_id ? String(payload.p_course_id) : null;
    const pYear = payload.p_year !== null && payload.p_year !== void 0 ? Number(payload.p_year) : null;
    if (pCourseId && pYear) {
      const { data: conflict } = await db.from("teachers").select("id").eq("class_teacher_course_id", pCourseId).eq("class_teacher_year", pYear).neq("id", tRow.id).maybeSingle();
      if (conflict) {
        return sendRpcError(res, 409, "Another teacher is already assigned as Class Teacher for this course and year");
      }
    }
    const { error: updErr } = await db.from("teachers").update({
      class_teacher_course_id: pCourseId,
      class_teacher_year: pYear
    }).eq("id", tRow.id);
    if (updErr) return sendRpcError(res, 400, updErr.message);
    res.statusCode = 204;
    res.end();
    return true;
  }
  if (rpcName === "delete_subject_and_analytics") {
    if (!["admin", "teacher"].includes(session.role)) {
      return sendRpcError(res, 403, "Unauthorized to delete subject analytics");
    }
    const pSubjectId = String(payload.p_subject_id ?? "").trim();
    if (!pSubjectId) {
      return sendRpcError(res, 400, "Subject ID is required");
    }
    let actorTeacherId = null;
    if (session.role === "teacher") {
      const { data: tRow } = await db.from("teachers").select("id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
      if (!tRow || tRow.approval_status !== "approved" || !tRow.is_active) {
        return sendRpcError(res, 403, "Active approved teacher record required");
      }
      actorTeacherId = tRow.id;
      const { data: allAssigns } = await db.from("teacher_subject_assignments").select("teacher_id").eq("subject_id", pSubjectId);
      const assigns = allAssigns ?? [];
      const ownsSubject = assigns.some((a) => a.teacher_id === tRow.id);
      const sharedWithOther = assigns.some((a) => a.teacher_id !== tRow.id);
      if (!ownsSubject || sharedWithOther) {
        return sendRpcError(
          res,
          403,
          "Teachers can only delete subjects exclusively assigned to themselves. Contact an administrator for shared subjects."
        );
      }
    }
    const { data: sessions } = await db.from("attendance_sessions").select("id").eq("subject_id", pSubjectId);
    const sessionIds = (sessions ?? []).map((s) => s.id);
    if (sessionIds.length > 0) {
      await db.from("attendance_records").delete().in("session_id", sessionIds);
    }
    await db.from("attendance_sessions").delete().eq("subject_id", pSubjectId);
    await db.from("timetable_entries").delete().eq("subject_id", pSubjectId);
    await db.from("qr_attendance_tokens").delete().eq("subject_id", pSubjectId);
    await db.from("attendance_drafts").delete().eq("subject_id", pSubjectId);
    await db.from("teacher_subject_assignments").delete().eq("subject_id", pSubjectId);
    const { error: subDelErr } = await db.from("subjects").delete().eq("id", pSubjectId);
    if (subDelErr) {
      return sendRpcError(res, 400, subDelErr.message);
    }
    await Promise.all([
      db.from("activity_logs").insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: "SUBJECT_DELETED_WITH_ANALYTICS",
        entity_type: "subject",
        entity_id: pSubjectId,
        metadata: { deleted_sessions: sessionIds.length }
      }),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "ADMIN_ACTION",
        outcome: "warning",
        severity: "warning",
        targetResource: `subject:${pSubjectId}`,
        metadata: { action: "SUBJECT_DELETED_WITH_ANALYTICS", deleted_sessions: sessionIds.length },
        idempotencyKey: `subj_del:${pSubjectId}`
      }),
      invalidateTimetableCaches(),
      invalidateAttendanceMutationCaches({ studentIds: [], teacherId: actorTeacherId })
    ]);
    res.statusCode = 204;
    res.end();
    return true;
  }
  return null;
}

// server/routes/dbGateway.ts
var HARD_BLOCKED_TABLES = /* @__PURE__ */ new Set([
  "app_runtime_config",
  "app_documents",
  "native_auth_codes",
  "native_refresh_tokens",
  "activate_invited_teacher",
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
var TEACHER_GET_TABLES = /* @__PURE__ */ new Set([
  "subjects",
  "time_slots",
  "timetable_entries",
  "academic_calendar",
  "batches",
  "teachers",
  "announcements",
  "attendance_sessions",
  "attendance_records",
  "students",
  "student_enrollments",
  "teacher_subject_assignments",
  "attendance_drafts",
  "attendance_corrections",
  "leave_applications",
  "qr_attendance_tokens",
  "qr_checkins",
  "departments",
  "courses",
  "academic_years",
  "semesters",
  "divisions",
  "profiles"
]);
var HOD_GET_TABLES = /* @__PURE__ */ new Set([
  "teachers",
  "courses",
  "departments",
  "subjects",
  "academic_years",
  "semesters",
  "divisions",
  "batches",
  "time_slots",
  "timetable_entries",
  "attendance_sessions",
  "attendance_records",
  "students",
  "student_enrollments",
  "attendance_corrections",
  "leave_applications",
  "announcements",
  "academic_calendar",
  "profiles"
]);
var PARENT_CATALOG_GET_TABLES = /* @__PURE__ */ new Set([
  "announcements",
  "subjects",
  "time_slots",
  "timetable_entries",
  "academic_calendar",
  "fine_policies",
  "courses",
  "departments",
  "academic_years",
  "semesters",
  "divisions",
  "teachers",
  "attendance_sessions"
]);
var PARENT_STUDENT_SCOPED_TABLES = /* @__PURE__ */ new Set([
  "attendance_records",
  "leave_applications",
  "fine_assessments",
  "fine_payments",
  "attendance_corrections"
]);
var SAFE_PROFILE_FIELDS = [
  "full_name",
  "phone",
  "avatar_url",
  "notification_preferences",
  "login_email_verification_enabled"
];
function hasEncodedOrRawTraversal(raw) {
  if (!raw.startsWith("/rest/v1/")) return true;
  if (/[\r\n\0\\]/.test(raw) || raw.includes("..") || raw.includes("//")) return true;
  if (/%(?:2e|2f|5c|00|25)/i.test(raw)) return true;
  let decoded = raw;
  for (let pass = 0; pass < 3; pass += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (/[\r\n\0\\]/.test(next) || next.includes("..") || next.includes("//")) return true;
      if (next === decoded) break;
      decoded = next;
    } catch {
      return true;
    }
  }
  return false;
}
function sanitizeSafeProfilePatch(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const p = payload;
  const safePatch = {};
  for (const k of SAFE_PROFILE_FIELDS) {
    if (k in p) safePatch[k] = p[k];
  }
  return Object.keys(safePatch).length > 0 ? safePatch : null;
}
async function handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res) {
  if (method === "GET" && ["notifications", "login_history", "trusted_devices"].includes(targetName)) {
    parsedUrl.searchParams.set("user_id", `eq.${session.userId}`);
    if (targetName === "trusted_devices") {
      parsedUrl.searchParams.set(
        "select",
        "id,user_id,device_label,user_agent_summary,first_seen_at,last_seen_at,expires_at,is_trusted"
      );
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
  }
  if (targetName === "notifications" && method === "PATCH") {
    parsedUrl.searchParams.set("user_id", `eq.${session.userId}`);
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
      targetName,
      userId: session.userId
    });
  }
  if (targetName === "trusted_devices" && method === "DELETE") {
    parsedUrl.searchParams.set("user_id", `eq.${session.userId}`);
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
      targetName,
      userId: session.userId
    });
  }
  if (targetName === "profiles" && method === "PATCH") {
    const safePatch = sanitizeSafeProfilePatch(payload);
    if (!safePatch) {
      return sendJson(res, 400, { error: "No permitted profile fields supplied." }), true;
    }
    parsedUrl.searchParams.set("id", `eq.${session.userId}`);
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res);
  }
  return null;
}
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
  if (!["GET", "POST", "PATCH", "DELETE", "HEAD"].includes(method)) {
    return sendJson(res, 405, { error: "Unsupported HTTP method." }), true;
  }
  const rawPathAndQuery = String(body.pathAndQuery ?? "");
  const preferHeader = typeof body.prefer === "string" ? body.prefer : void 0;
  const payload = body.payload;
  if (hasEncodedOrRawTraversal(rawPathAndQuery)) {
    return sendJson(res, 400, { error: "Invalid REST path" }), true;
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(rawPathAndQuery, "http://localhost");
  } catch {
    return sendJson(res, 400, { error: "Malformed REST path" }), true;
  }
  if (parsedUrl.origin !== "http://localhost" || !parsedUrl.pathname.startsWith("/rest/v1/")) {
    return sendJson(res, 400, { error: "Invalid REST target path" }), true;
  }
  const pathAndQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
  const relPath = parsedUrl.pathname.replace(/^\/rest\/v1\//, "").replace(/\/+$/, "");
  const isRpc = relPath.startsWith("rpc/");
  const targetName = isRpc ? relPath.slice(4) : relPath;
  if (!/^[a-z0-9_]+$/.test(targetName)) {
    return sendJson(res, 400, { error: "Malformed REST resource identifier." }), true;
  }
  if (HARD_BLOCKED_TABLES.has(targetName)) {
    return sendJson(res, 403, { error: "Direct access to protected security tables is prohibited." }), true;
  }
  const selectParam = parsedUrl.searchParams.get("select");
  if (!isRpc && method === "GET" && PUBLIC_GET_TABLES.has(targetName)) {
    if (hasForbiddenSelectEmbedding(selectParam, "public")) {
      return sendJson(res, 403, { error: "Nested resource joins are not permitted on public queries." }), true;
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
  }
  if (!isRpc && method === "POST" && targetName === "demo_requests" && payload && typeof payload === "object") {
    const rl = await consumeRateLimit(`demo_req:${getIpHash(req)}`, 8, 3600, 900);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: "Too many requests. Please wait before submitting again." }), true;
    }
    const p = payload;
    const safeDemo = {
      full_name: String(p.full_name ?? "").trim().slice(0, 120),
      email: String(p.email ?? "").trim().toLowerCase().slice(0, 160),
      institution_name: String(p.institution_name ?? "").trim().slice(0, 180),
      role_title: p.role_title ? String(p.role_title).trim().slice(0, 120) : null,
      student_count_range: p.student_count_range ? String(p.student_count_range).trim().slice(0, 60) : null,
      message: p.message ? String(p.message).trim().slice(0, 1200) : null
    };
    if (!safeDemo.full_name || !safeDemo.email || !safeDemo.institution_name) {
      return sendJson(res, 400, { error: "Missing required demo request fields." }), true;
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, "POST", "/rest/v1/demo_requests", safeDemo, preferHeader, res);
  }
  if (isRpc && method === "POST" && targetName === "lookup_teacher_invitation" && payload && typeof payload === "object") {
    const pToken = String(payload.p_token ?? "").trim();
    if (!pToken) {
      return sendJson(res, 400, { error: "Invitation token required." }), true;
    }
    return forwardRest(
      cfg.supabaseUrl,
      cfg.supabaseSecretKey,
      "POST",
      "/rest/v1/rpc/lookup_teacher_invitation",
      { p_token: pToken },
      preferHeader,
      res
    );
  }
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== "active") {
    return sendJson(res, 401, { error: "Active authenticated session required." }), true;
  }
  if (method !== "GET" && !verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: "Invalid or missing CSRF header." }), true;
  }
  const db = getServerDb();
  if (method !== "GET" && ["security_audit_logs", "email_delivery_logs", "notification_outbox", "presence_guard_attempts", "attendance_device_requests", "campus_locations"].includes(
    targetName
  )) {
    return sendJson(res, 403, { error: "This security table cannot be modified directly." }), true;
  }
  if (targetName === "qr_attendance_tokens" && method === "GET") {
    const safeQrCols = "id,teacher_id,subject_id,division_id,batch_id,academic_year_id,semester_id,session_date,time_slot_id,lecture_type,token_code,short_pin,expires_at,is_active,finalized_session_id,session_mode,rotation_seconds,started_at,ended_at,campus_snapshot,teacher_notes,created_at";
    if (!selectParam || selectParam.includes("*") || selectParam.includes("qr_secret_salt")) {
      parsedUrl.searchParams.set("select", safeQrCols);
    }
  }
  if (session.role === "admin" && !await isAdminMfaSatisfied(session)) {
    return sendJson(res, 403, { error: "Administrator MFA (AAL2) enrollment and verification required." }), true;
  }
  if (hasForbiddenSelectEmbedding(selectParam, session.role === "admin" ? "admin" : "non_admin")) {
    return sendJson(res, 403, { error: "Requested resource embedding is prohibited." }), true;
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
    let forwardPayload = payload;
    if (targetName === "institution_settings" && method !== "GET") {
      if (forwardPayload && typeof forwardPayload === "object" && !Array.isArray(forwardPayload)) {
        const sanitized = { ...forwardPayload };
        for (const k of [
          "enable_presence_guard",
          "campus_name",
          "campus_latitude",
          "campus_longitude",
          "campus_radius_meters",
          "geofencing_enabled",
          "max_location_accuracy_meters",
          "approved_attendance_devices_limit",
          "live_attendance_session_minutes"
        ]) {
          delete sanitized[k];
        }
        forwardPayload = sanitized;
      }
      invalidateInstitutionSettingsCache();
    }
    if (method !== "GET") {
      void logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "ADMIN_ACTION",
        outcome: "success",
        severity: method === "DELETE" ? "warning" : "info",
        targetResource: targetName,
        ipHash: getIpHash(req),
        metadata: { method, target: targetName }
      });
    }
    return forwardRest(
      cfg.supabaseUrl,
      cfg.supabaseSecretKey,
      method,
      `${parsedUrl.pathname}${parsedUrl.search}`,
      forwardPayload,
      preferHeader,
      res,
      {
        targetName,
        userId: session.userId
      }
    );
  }
  if (session.role === "student") {
    let studentId = session.studentId;
    if (studentId === void 0) {
      const { data: st2, error: stErr } = await db.from("students").select("id").eq("profile_id", session.userId).eq("verification_status", "verified").eq("is_active", true).maybeSingle();
      if (stErr) {
        const isTimeout = /abort|timeout|timed out/i.test(stErr.message);
        return sendJson(res, isTimeout ? 504 : 503, {
          error: isTimeout ? "Database lookup timed out." : "Database connection temporarily unavailable."
        }), true;
      }
      studentId = st2?.id ?? null;
    }
    if (!studentId) {
      return sendJson(res, 403, { error: "Verified active student record required." }), true;
    }
    const st = { id: studentId };
    if (isRpc) {
      if (targetName === "get_student_subject_stats" && payload && typeof payload === "object") {
        const requestedId = payload.p_student_id;
        if (typeof requestedId === "string" && requestedId && requestedId !== st.id) {
          return sendJson(res, 403, { error: "Students may only view their own attendance statistics." }), true;
        }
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
    const sharedHandled = await handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res);
    if (sharedHandled !== null) return sharedHandled;
    if (method === "GET") {
      if (targetName === "students") {
        const reqId = parsedUrl.searchParams.get("id");
        if (reqId && reqId !== `eq.${st.id}`) {
          return sendJson(res, 403, { error: "Students may only read their own record." }), true;
        }
        parsedUrl.searchParams.set("id", `eq.${st.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (STUDENT_OWNED_TABLES.has(targetName)) {
        const reqStudentId = parsedUrl.searchParams.get("student_id");
        if (reqStudentId && reqStudentId !== `eq.${st.id}`) {
          return sendJson(res, 403, { error: "Access to another student record is prohibited." }), true;
        }
        parsedUrl.searchParams.set("student_id", `eq.${st.id}`);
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
    if (targetName === "profile_change_requests" && method === "POST" && payload && typeof payload === "object") {
      const p = payload;
      const safeBody = {
        user_id: session.userId,
        student_id: st.id,
        requested_changes: p.requested_changes ?? {},
        reason: String(p.reason ?? "").trim().slice(0, 500)
      };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safeBody, preferHeader, res);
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
    if (targetName === "fine_assessments" && method === "PATCH" && payload && typeof payload === "object") {
      const p = payload;
      parsedUrl.searchParams.set("student_id", `eq.${st.id}`);
      const safePatch = {
        status: "disputed",
        dispute_reason: String(p.dispute_reason ?? "").trim().slice(0, 500)
      };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res, {
        targetName,
        userId: session.userId,
        studentId: st.id
      });
    }
    return sendJson(res, 403, { error: "Unauthorized mutation for student role." }), true;
  }
  if (session.role === "teacher") {
    if (isRpc) {
      return sendJson(res, 403, { error: "Unauthorized RPC for teacher role." }), true;
    }
    const { data: tRow, error: tErr } = await db.from("teachers").select("id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
    if (tErr) {
      const isTimeout = /abort|timeout|timed out/i.test(tErr.message);
      return sendJson(res, isTimeout ? 504 : 503, {
        error: isTimeout ? "Database lookup timed out." : "Database connection temporarily unavailable."
      }), true;
    }
    if (!tRow || tRow.approval_status !== "approved" || !tRow.is_active) {
      return sendJson(res, 403, { error: "Active approved teacher record required." }), true;
    }
    const sharedHandled = await handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res);
    if (sharedHandled !== null) return sharedHandled;
    if (method === "GET") {
      if (!TEACHER_GET_TABLES.has(targetName)) {
        return sendJson(res, 403, { error: "Access denied for teacher role." }), true;
      }
      if (targetName === "attendance_drafts" || targetName === "qr_attendance_tokens") {
        const reqTeacher = parsedUrl.searchParams.get("teacher_id");
        if (reqTeacher && reqTeacher !== `eq.${tRow.id}`) {
          return sendJson(res, 403, { error: "Teachers may only access their own drafts and QR tokens." }), true;
        }
        parsedUrl.searchParams.set("teacher_id", `eq.${tRow.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (targetName === "qr_checkins") {
        const tokenFilter = parsedUrl.searchParams.get("qr_token_id");
        const tokenId = tokenFilter?.startsWith("eq.") ? tokenFilter.slice(3) : null;
        if (!tokenId) {
          return sendJson(res, 403, { error: "QR check-in reads require an owned qr_token_id filter." }), true;
        }
        const { data: ownTok } = await db.from("qr_attendance_tokens").select("id").eq("id", tokenId).eq("teacher_id", tRow.id).maybeSingle();
        if (!ownTok) {
          return sendJson(res, 403, { error: "You do not own the requested QR attendance token." }), true;
        }
      }
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
    }
    if (targetName === "attendance_drafts" && ["POST", "PATCH", "DELETE"].includes(method)) {
      parsedUrl.searchParams.set("teacher_id", `eq.${tRow.id}`);
      const safePayload = method === "POST" && payload && typeof payload === "object" ? { ...payload, teacher_id: tRow.id } : payload;
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePayload, preferHeader, res, {
        targetName,
        userId: session.userId
      });
    }
    if (targetName === "qr_attendance_tokens" && ["POST", "PATCH", "DELETE"].includes(method)) {
      if (method === "POST" && payload && typeof payload === "object") {
        const safePayload = { ...payload, teacher_id: tRow.id };
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safePayload, preferHeader, res, {
          targetName,
          userId: session.userId
        });
      }
      parsedUrl.searchParams.set("teacher_id", `eq.${tRow.id}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
        targetName,
        userId: session.userId
      });
    }
    if (targetName === "teacher_subject_assignments" && method === "DELETE") {
      parsedUrl.searchParams.set("teacher_id", `eq.${tRow.id}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
        targetName,
        userId: session.userId
      });
    }
    if (targetName === "timetable_entries" && ["POST", "PATCH"].includes(method) && payload && typeof payload === "object") {
      const p = payload;
      if (typeof p.teacher_id === "string" && p.teacher_id && p.teacher_id !== tRow.id) {
        return sendJson(res, 403, { error: "Teachers may only manage their own timetable entries." }), true;
      }
      if (method === "PATCH") {
        parsedUrl.searchParams.set("teacher_id", `eq.${tRow.id}`);
      }
      const safeBody = { ...p, teacher_id: tRow.id };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safeBody, preferHeader, res, {
        targetName,
        userId: session.userId
      });
    }
    return sendJson(res, 403, { error: "Unauthorized mutation for teacher role." }), true;
  }
  if (session.role === "hod") {
    if (isRpc) {
      return sendJson(res, 403, { error: "Unauthorized RPC for HOD role." }), true;
    }
    const { data: hodRows, error: hodErr } = await db.from("hod_departments").select("department_id").eq("profile_id", session.userId);
    if (hodErr) {
      const isTimeout = /abort|timeout|timed out/i.test(hodErr.message);
      return sendJson(res, isTimeout ? 504 : 503, {
        error: isTimeout ? "Database lookup timed out." : "Database connection temporarily unavailable."
      }), true;
    }
    const hodDeptIds = (hodRows ?? []).map((r) => String(r.department_id)).filter(Boolean);
    if (hodDeptIds.length === 0) {
      return sendJson(res, 403, { error: "Active department assignment required for HOD access." }), true;
    }
    const sharedHandled = await handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res);
    if (sharedHandled !== null) return sharedHandled;
    if (method === "GET") {
      if (!HOD_GET_TABLES.has(targetName)) {
        return sendJson(res, 403, { error: "Access denied for HOD role." }), true;
      }
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
    }
    if (targetName === "announcements" && method === "POST" && payload && typeof payload === "object") {
      const p = payload;
      const deptId = String(p.target_department_id ?? "");
      if (!deptId || !hodDeptIds.includes(deptId)) {
        return sendJson(res, 403, { error: "HOD announcements must target an assigned department." }), true;
      }
      const safeBody = {
        ...p,
        target_scope: "department",
        target_department_id: deptId,
        created_by: session.userId
      };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safeBody, preferHeader, res, {
        targetName,
        userId: session.userId
      });
    }
    return sendJson(res, 403, { error: "Unauthorized mutation for HOD role." }), true;
  }
  if (session.role === "parent") {
    const { data: links, error: linkErr } = await db.from("parent_student_links").select("student_id").eq("parent_profile_id", session.userId).eq("verification_status", "verified");
    if (linkErr) {
      const isTimeout = /abort|timeout|timed out/i.test(linkErr.message);
      return sendJson(res, isTimeout ? 504 : 503, {
        error: isTimeout ? "Database lookup timed out." : "Database connection temporarily unavailable."
      }), true;
    }
    const linkedStudentIds = (links ?? []).map((l) => String(l.student_id)).filter(Boolean);
    if (isRpc) {
      if (targetName === "get_student_subject_stats" && payload && typeof payload === "object") {
        const reqStudent = String(payload.p_student_id ?? "");
        if (!reqStudent || !linkedStudentIds.includes(reqStudent)) {
          return sendJson(res, 403, { error: "Parent access is restricted to verified linked students." }), true;
        }
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, { p_student_id: reqStudent }, preferHeader, res);
      }
      return sendJson(res, 403, { error: "Unauthorized RPC for parent role." }), true;
    }
    const sharedHandled = await handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res);
    if (sharedHandled !== null) return sharedHandled;
    if (method === "GET") {
      if (PARENT_STUDENT_SCOPED_TABLES.has(targetName)) {
        if (linkedStudentIds.length === 0) {
          return sendJson(res, 403, { error: "No verified student links found for parent account." }), true;
        }
        const reqStudent = parsedUrl.searchParams.get("student_id");
        if (reqStudent) {
          const singleId = reqStudent.startsWith("eq.") ? reqStudent.slice(3) : null;
          if (!singleId || !linkedStudentIds.includes(singleId)) {
            return sendJson(res, 403, { error: "Access denied for unlinked student record." }), true;
          }
        } else {
          parsedUrl.searchParams.set("student_id", `in.(${linkedStudentIds.join(",")})`);
        }
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (PARENT_CATALOG_GET_TABLES.has(targetName)) {
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
      }
      return sendJson(res, 403, { error: "Access denied for parent role." }), true;
    }
    return sendJson(res, 403, { error: "Unauthorized mutation for parent role." }), true;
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
      const pObj = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
      if (target === "timetable_entries" && pObj?.division_id) {
        const divId = String(pObj.division_id);
        const { data: stRows } = await db.from("students").select("profile_id").eq("division_id", divId).eq("is_active", true).eq("verification_status", "verified").limit(300);
        const userIds = (stRows ?? []).map((r) => r.profile_id).filter(Boolean);
        if (userIds.length > 0) {
          await enqueueBackgroundJob({
            jobType: "timetable_change_batch",
            idempotencyKey: `tt_change:${divId}:${Math.floor(Date.now() / 1e4)}`,
            channel: "push",
            payload: {
              userIds,
              insertInApp: true,
              title: "Timetable Schedule Updated",
              body: "Your class timetable was updated. Open Attendify to view the latest schedule.",
              category: "timetable",
              link: "/student/timetable",
              preferenceKey: "timetable_changes"
            }
          });
        }
      } else if (target === "announcements" && method === "POST" && pObj) {
        let q = db.from("profiles").select("id").eq("status", "active").limit(450);
        if (pObj.target_scope === "students") q = q.eq("role", "student");
        const { data: profRows } = await q;
        const userIds = (profRows ?? []).map((r) => String(r.id)).filter(Boolean);
        if (userIds.length > 0) {
          await enqueueBackgroundJob({
            jobType: "announcement_broadcast_batch",
            idempotencyKey: `ann_push:${Date.now()}`,
            channel: "push",
            payload: {
              userIds,
              insertInApp: true,
              title: String(pObj.title ?? "New Institutional Announcement").slice(0, 80),
              body: "A new notice was published in Attendify. Tap to read details.",
              category: "announcement",
              link: "/",
              preferenceKey: "announcements"
            }
          });
        }
      }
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);
  let upstream;
  try {
    upstream = await requestDatabase(`${supabaseUrl}${pathAndQuery}`, {
      method,
      headers,
      body: payload !== void 0 && method !== "GET" && method !== "HEAD" ? JSON.stringify(payload) : void 0,
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
    return sendJson(
      res,
      isTimeout ? 504 : 503,
      {
        error: isTimeout ? "Database gateway request timed out." : "Unable to connect to upstream database service."
      }
    ), true;
  }
  clearTimeout(timer);
  if (upstream.ok && method !== "GET" && method !== "HEAD" && mutationCtx) {
    await runPostCommitInvalidation(mutationCtx, method, payload);
  }
  const text = await upstream.text();
  const contentType = upstream.headers.get("content-type") || "application/json";
  if (upstream.status >= 500 && !contentType.includes("application/json")) {
    const mappedStatus = upstream.status === 502 || upstream.status === 503 || upstream.status === 504 ? upstream.status : 502;
    return sendJson(res, mappedStatus, {
      error: `Upstream database error (HTTP ${upstream.status}). Please retry.`
    }), true;
  }
  res.statusCode = upstream.status;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-store");
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) res.setHeader("Content-Range", contentRange);
  res.end(text);
  return true;
}

// server/routes/notificationRoutes.ts
var ALLOWED_PLATFORMS = /* @__PURE__ */ new Set(["web", "android_pwa", "ios_pwa", "desktop_pwa", "android_native"]);
async function handleNotificationRoute(subPath, req, res) {
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== "active") {
    return sendJson(res, 401, { error: "Active authenticated session required." }), true;
  }
  if (!verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: "Invalid or missing CSRF header." }), true;
  }
  const db = getServerDb();
  if (subPath === "/devices/register" && req.method === "POST") {
    const body = await readJsonBody(req);
    const token = String(body.token ?? "").trim();
    const rawPlatform = String(body.platform ?? "web").trim();
    const platform = ALLOWED_PLATFORMS.has(rawPlatform) ? rawPlatform : "web";
    const ua = getUserAgentLabel(req);
    const deviceLabel = String(body.deviceLabel ?? ua).trim().slice(0, 120);
    if (token.length < 32 || token.length > 4096 || /\s/.test(token)) {
      return sendJson(res, 400, { error: "Invalid Firebase Cloud Messaging token." }), true;
    }
    const { error } = await db.from("push_device_tokens").upsert(
      {
        user_id: session.userId,
        token,
        platform,
        device_label: deviceLabel,
        user_agent_hash: sha256Hex(ua),
        is_active: true,
        last_seen_at: (/* @__PURE__ */ new Date()).toISOString()
      },
      { onConflict: "token" }
    );
    if (error) {
      return sendJson(res, 400, { error: "Unable to register device token." }), true;
    }
    return sendJson(res, 200, { ok: true }), true;
  }
  if (subPath === "/devices/unregister" && (req.method === "DELETE" || req.method === "POST")) {
    const body = await readJsonBody(req);
    const token = String(body.token ?? "").trim();
    if (!token) {
      return sendJson(res, 400, { error: "Device token is required." }), true;
    }
    await db.from("push_device_tokens").update({ is_active: false }).eq("user_id", session.userId).eq("token", token);
    return sendJson(res, 200, { ok: true }), true;
  }
  return false;
}

// server/routes/presenceRoutes.ts
import crypto9 from "node:crypto";
function getTodayInKolkataServer2() {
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
function sanitizeTokenForClient(row) {
  const clone = { ...row };
  delete clone.qr_secret_salt;
  return clone;
}
async function authorizeStaffForToken(session, tokenId) {
  const db = getServerDb();
  const { data: qr } = await db.from("qr_attendance_tokens").select(
    "*, subject:subjects(id, code, name, lecture_type), division:divisions(id, name), time_slot:time_slots(id, label)"
  ).eq("id", tokenId).maybeSingle();
  if (!qr) {
    return { ok: false, status: 404, error: "Live attendance session not found." };
  }
  if (session.role === "admin") {
    if (!await isAdminMfaSatisfied(session)) {
      return { ok: false, status: 403, error: "Administrator MFA (AAL2) verification required." };
    }
    return { ok: true, token: qr, teacherId: String(qr.teacher_id) };
  }
  if (session.role !== "teacher") {
    return { ok: false, status: 403, error: "Only assigned teachers or authorized administrators can manage live attendance." };
  }
  const { data: teacherRow } = await db.from("teachers").select("id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
  if (!teacherRow || teacherRow.approval_status !== "approved" || !teacherRow.is_active) {
    return { ok: false, status: 403, error: "Active approved teacher profile required." };
  }
  if (qr.teacher_id !== teacherRow.id) {
    return { ok: false, status: 403, error: "You are not authorized to control another teacher\u2019s live session." };
  }
  return { ok: true, token: qr, teacherId: teacherRow.id };
}
async function resolveActiveStudent(session) {
  const db = getServerDb();
  const { data: st } = await db.from("students").select("id, profile_id, full_name, roll_number, division_id, batch_id, semester_id, academic_year_id, verification_status, is_active").eq("profile_id", session.userId).eq("verification_status", "verified").eq("is_active", true).maybeSingle();
  return st;
}
async function isStudentEligibleForToken(db, student, token) {
  if (token.division_id !== student.division_id) return false;
  if (token.batch_id && token.batch_id !== student.batch_id) return false;
  if (token.academic_year_id && student.academic_year_id && String(token.academic_year_id) !== String(student.academic_year_id)) {
    return false;
  }
  if (token.semester_id && student.semester_id && String(token.semester_id) !== String(student.semester_id)) {
    return false;
  }
  const subjectId = token.subject_id ? String(token.subject_id) : "";
  if (!subjectId) return true;
  const { data: myEnr } = await db.from("student_enrollments").select("status").eq("student_id", student.id).eq("subject_id", subjectId).eq("division_id", student.division_id).maybeSingle();
  if (myEnr) {
    return myEnr.status === "active";
  }
  const { count: explicitCount } = await db.from("student_enrollments").select("id", { count: "exact", head: true }).eq("subject_id", subjectId).eq("division_id", student.division_id).eq("status", "active");
  if (typeof explicitCount === "number" && explicitCount > 0) {
    return false;
  }
  return true;
}
function getSafeStudentPolicy(snapshot) {
  const snap = snapshot ?? {};
  const rawLat = snap.latitude ?? snap.campus_latitude;
  const rawLng = snap.longitude ?? snap.campus_longitude;
  const campusLatitude = typeof rawLat === "number" && Number.isFinite(rawLat) ? rawLat : null;
  const campusLongitude = typeof rawLng === "number" && Number.isFinite(rawLng) ? rawLng : null;
  return {
    enablePresenceGuard: snap.enable_presence_guard !== false,
    campusName: String(snap.campus_name || "Main Campus"),
    geofencingEnabled: Boolean(snap.geofencing_enabled),
    campusLatitude,
    campusLongitude,
    radiusMeters: Number(snap.radius_meters ?? snap.campus_radius_meters ?? 100),
    maxAccuracyMeters: Number(snap.max_accuracy_meters ?? snap.max_location_accuracy_meters ?? 100),
    rotationSeconds: Number(snap.rotation_seconds ?? DEFAULT_QR_ROTATION_SECONDS)
  };
}
async function handlePresenceRoute(subPath, req, res) {
  const cfg = getServerConfig();
  if (!cfg.statusReport.supabaseConfigured) {
    return sendJson(res, 503, { error: "Server database configuration missing." }), true;
  }
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== "active") {
    return sendJson(res, 401, { error: "Active authenticated session required." }), true;
  }
  if (req.method !== "GET" && !verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: "Missing or invalid CSRF security header." }), true;
  }
  const db = getServerDb();
  const ua = getUserAgentLabel(req);
  const ipHash = getIpHash(req);
  const settings = await getInstitutionSettingsWithRedis();
  const guardEnabled = isPresenceGuardFeatureEnabled(settings);
  if (subPath === "/teacher/sessions/active" && req.method === "GET") {
    if (session.role !== "teacher" && session.role !== "admin") {
      return sendJson(res, 403, { error: "Teacher or administrator privileges required." }), true;
    }
    let teacherId = null;
    if (session.role === "teacher") {
      const { data: tRow } = await db.from("teachers").select("id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
      if (!tRow || tRow.approval_status !== "approved" || !tRow.is_active) {
        return sendJson(res, 403, { error: "Active approved teacher profile required." }), true;
      }
      teacherId = tRow.id;
    } else if (!await isAdminMfaSatisfied(session)) {
      return sendJson(res, 403, { error: "Administrator MFA (AAL2) required." }), true;
    }
    let q = db.from("qr_attendance_tokens").select("*, subject:subjects(id, code, name, lecture_type), division:divisions(id, name), time_slot:time_slots(id, label)").eq("session_mode", "presence_guard").is("finalized_session_id", null).order("created_at", { ascending: false }).limit(5);
    if (teacherId) q = q.eq("teacher_id", teacherId);
    const [{ data: rows }, { data: camLocs }] = await Promise.all([
      q,
      db.from("campus_locations").select("id, name, department_id, radius_meters, max_accuracy_meters, is_default, department:departments(id, name)").eq("is_active", true).order("is_default", { ascending: false })
    ]);
    const active = (rows ?? []).map(sanitizeTokenForClient);
    sendJson(res, 200, {
      ok: true,
      presenceGuardEnabled: guardEnabled,
      serverNowMs: Date.now(),
      sessions: active,
      campusLocations: camLocs ?? [],
      campusPolicy: getSafeStudentPolicy(settings)
    });
    return true;
  }
  if (subPath === "/teacher/sessions/start" && req.method === "POST") {
    if (!guardEnabled) {
      return sendJson(res, 503, { error: "PresenceGuard Live Attendance is currently disabled by institution settings." }), true;
    }
    if (session.role !== "teacher" && session.role !== "admin") {
      return sendJson(res, 403, { error: "Only assigned teachers or administrators can start live attendance." }), true;
    }
    if (session.role === "admin" && !await isAdminMfaSatisfied(session)) {
      return sendJson(res, 403, { error: "Administrator MFA (AAL2) verification required." }), true;
    }
    const body = await readJsonBody(req);
    const subjectId = String(body.subjectId ?? "").trim();
    const divisionId = String(body.divisionId ?? "").trim();
    const academicYearId = String(body.academicYearId ?? "").trim();
    const semesterId = String(body.semesterId ?? "").trim();
    const timeSlotId = String(body.timeSlotId ?? "").trim();
    const batchId = body.batchId ? String(body.batchId).trim() : null;
    const lectureType = ["Theory", "Practical", "Tutorial"].includes(String(body.lectureType ?? "")) ? String(body.lectureType) : "Theory";
    const sessionDate = String(body.sessionDate ?? getTodayInKolkataServer2()).trim();
    const durationMinutes = Math.min(
      60,
      Math.max(1, Math.round(Number(body.durationMinutes ?? settings?.live_attendance_session_minutes ?? DEFAULT_LIVE_SESSION_MINUTES)))
    );
    const teacherNotes = body.teacherNotes ? String(body.teacherNotes).trim().slice(0, 240) : null;
    if (!subjectId || !divisionId || !academicYearId || !semesterId || !timeSlotId) {
      return sendJson(res, 400, { error: "Subject, division, academic year, semester, and time slot are required." }), true;
    }
    let teacherId = "";
    if (session.role === "teacher") {
      const { data: tRow } = await db.from("teachers").select("id, approval_status, is_active").eq("profile_id", session.userId).maybeSingle();
      if (!tRow || tRow.approval_status !== "approved" || !tRow.is_active) {
        return sendJson(res, 403, { error: "Only approved active teachers can start live attendance." }), true;
      }
      const { data: assign } = await db.from("teacher_subject_assignments").select("id").eq("teacher_id", tRow.id).eq("subject_id", subjectId).eq("division_id", divisionId).maybeSingle();
      if (!assign) {
        return sendJson(res, 403, { error: "You are not assigned to teach this subject for the selected division." }), true;
      }
      teacherId = tRow.id;
    } else {
      const { data: assign } = await db.from("teacher_subject_assignments").select("teacher_id").eq("subject_id", subjectId).eq("division_id", divisionId).limit(1).maybeSingle();
      if (!assign?.teacher_id) {
        return sendJson(res, 400, { error: "Assign a teacher to this subject and division before opening live attendance." }), true;
      }
      teacherId = assign.teacher_id;
    }
    let resolvedCampusLocId = body.campusLocationId ? String(body.campusLocationId).trim() : null;
    const campusSnapshot = buildCampusSnapshot(settings);
    const { data: allCamLocs } = await db.from("campus_locations").select("id, name, department_id, latitude, longitude, radius_meters, max_accuracy_meters, is_default").eq("is_active", true);
    const activeCamList = allCamLocs ?? [];
    let chosenLoc = resolvedCampusLocId ? activeCamList.find((c) => c.id === resolvedCampusLocId) ?? null : null;
    if (!chosenLoc && activeCamList.length > 0) {
      const { data: semRow } = await db.from("semesters").select("course:courses(department_id)").eq("id", semesterId).maybeSingle();
      const deptId = semRow?.course?.department_id ?? null;
      chosenLoc = (deptId ? activeCamList.find((c) => c.department_id === deptId) : void 0) ?? activeCamList.find((c) => c.is_default) ?? activeCamList[0] ?? null;
    }
    if (chosenLoc) {
      resolvedCampusLocId = chosenLoc.id;
      campusSnapshot.campus_name = chosenLoc.name;
      campusSnapshot.latitude = chosenLoc.latitude;
      campusSnapshot.longitude = chosenLoc.longitude;
      campusSnapshot.radius_meters = chosenLoc.radius_meters;
      campusSnapshot.max_accuracy_meters = chosenLoc.max_accuracy_meters;
    } else {
      resolvedCampusLocId = null;
    }
    if (campusSnapshot.geofencing_enabled && (campusSnapshot.latitude === null || campusSnapshot.longitude === null)) {
      return sendJson(res, 400, {
        error: "Campus geofencing is enabled without coordinates. Configure Campus Latitude & Longitude in Admin Campus Security Settings first."
      }), true;
    }
    let dupCheck = db.from("attendance_sessions").select("id").eq("subject_id", subjectId).eq("division_id", divisionId).eq("session_date", sessionDate).eq("time_slot_id", timeSlotId).limit(1);
    if (batchId) dupCheck = dupCheck.eq("batch_id", batchId);
    const { data: existingSubmitted } = await dupCheck.maybeSingle();
    if (existingSubmitted) {
      return sendJson(res, 409, { error: "Attendance for this subject, division, date, and time slot has already been finalized." }), true;
    }
    const nowMs = Date.now();
    const startedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + durationMinutes * 60 * 1e3).toISOString();
    const qrSecretSalt = crypto9.randomBytes(24).toString("base64url");
    const tokenCode = `pg_${crypto9.randomBytes(12).toString("hex")}`;
    const shortPin = `PG-${crypto9.randomInt(1e5, 999999)}`;
    await db.from("qr_attendance_tokens").update({ is_active: false, ended_at: startedAt }).eq("teacher_id", teacherId).eq("division_id", divisionId).eq("subject_id", subjectId).is("finalized_session_id", null).eq("is_active", true);
    const { data: inserted, error: insErr } = await db.from("qr_attendance_tokens").insert({
      teacher_id: teacherId,
      subject_id: subjectId,
      division_id: divisionId,
      batch_id: batchId,
      academic_year_id: academicYearId,
      semester_id: semesterId,
      session_date: sessionDate,
      time_slot_id: timeSlotId,
      lecture_type: lectureType,
      token_code: tokenCode,
      short_pin: shortPin,
      expires_at: expiresAt,
      started_at: startedAt,
      is_active: true,
      session_mode: "presence_guard",
      rotation_seconds: DEFAULT_QR_ROTATION_SECONDS,
      qr_secret_salt: qrSecretSalt,
      campus_location_id: resolvedCampusLocId,
      campus_snapshot: campusSnapshot,
      teacher_notes: teacherNotes
    }).select("*, subject:subjects(id, code, name, lecture_type), division:divisions(id, name), time_slot:time_slots(id, label)").single();
    if (insErr || !inserted) {
      return sendJson(res, 500, { error: insErr?.message || "Unable to initialize live attendance session." }), true;
    }
    const batch = generateQrSlotBatch({
      sessionId: inserted.id,
      secretSalt: qrSecretSalt,
      rotationSeconds: DEFAULT_QR_ROTATION_SECONDS,
      count: 6,
      nowMs
    });
    await Promise.all([
      invalidateLiveSessionDivisionCache(divisionId),
      broadcastDivisionSessionSignal({ divisionId, event: "started", sessionId: inserted.id }),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "PRESENCE_SESSION_STARTED",
        severity: "info",
        targetResource: inserted.id,
        ipHash,
        userAgent: ua,
        metadata: {
          subjectId,
          divisionId,
          durationMinutes,
          geofencingEnabled: campusSnapshot.geofencing_enabled,
          radiusMeters: campusSnapshot.radius_meters
        }
      })
    ]);
    sendJson(res, 200, {
      ok: true,
      session: sanitizeTokenForClient(inserted),
      ...batch
    });
    return true;
  }
  const teacherSessionMatch = subPath.match(/^\/teacher\/sessions\/([0-9a-f-]{36})\/(qr|live|extend|end|resolve-exception|finalize)$/i);
  if (teacherSessionMatch) {
    const [, tokenId, action] = teacherSessionMatch;
    const authz = await authorizeStaffForToken(session, tokenId);
    if (!authz.ok) {
      return sendJson(res, authz.status, { error: authz.error }), true;
    }
    const token = authz.token;
    const divisionId = String(token.division_id);
    if (action === "qr" && req.method === "GET") {
      const nowMs = Date.now();
      const expiresAtMs = new Date(String(token.expires_at)).getTime();
      const isOpen = Boolean(token.is_active) && !token.finalized_session_id && nowMs <= expiresAtMs;
      if (!isOpen || !token.qr_secret_salt) {
        sendJson(res, 200, {
          ok: true,
          isActive: false,
          expired: nowMs > expiresAtMs,
          finalized: Boolean(token.finalized_session_id),
          serverNowMs: nowMs,
          rotationSeconds: Number(token.rotation_seconds ?? DEFAULT_QR_ROTATION_SECONDS),
          expiresAt: token.expires_at,
          slots: []
        });
        return true;
      }
      const batch = generateQrSlotBatch({
        sessionId: tokenId,
        secretSalt: String(token.qr_secret_salt),
        rotationSeconds: Number(token.rotation_seconds ?? DEFAULT_QR_ROTATION_SECONDS),
        count: 6,
        nowMs
      });
      sendJson(res, 200, {
        ok: true,
        isActive: true,
        expired: false,
        finalized: false,
        expiresAt: token.expires_at,
        ...batch
      });
      return true;
    }
    if (action === "live" && req.method === "GET") {
      const liveCacheKey = `${buildCacheKey("default", "teacher", authz.teacherId, "pg_live")}:${tokenId}`;
      const cachedLive = await redisGetJson(liveCacheKey);
      if (cachedLive) {
        sendJson(res, 200, { ...cachedLive, serverNowMs: Date.now() });
        return true;
      }
      const [enrRes, divStuRes, chkRes, attRes, reqRes] = await Promise.all([
        db.from("student_enrollments").select("student:students(id, full_name, roll_number, prn_number, batch_id, is_active)").eq("division_id", divisionId).eq("subject_id", String(token.subject_id)).eq("status", "active"),
        db.from("students").select("id, profile_id, full_name, roll_number, prn_number, batch_id").eq("division_id", divisionId).eq("verification_status", "verified").eq("is_active", true).order("roll_number", { ascending: true }),
        db.from("qr_checkins").select("*, student:students(id, full_name, roll_number, prn_number)").eq("qr_token_id", tokenId).order("checked_in_at", { ascending: false }),
        db.from("presence_guard_attempts").select("*, student:students(id, full_name, roll_number)").eq("qr_token_id", tokenId).order("created_at", { ascending: false }).limit(60),
        db.from("attendance_device_requests").select("*, student:students!inner(id, full_name, roll_number, division_id)").eq("status", "pending").eq("student.division_id", divisionId).order("created_at", { ascending: false }).limit(20)
      ]);
      let roster = [];
      if (enrRes.data && enrRes.data.length > 0) {
        roster = enrRes.data.map((r) => r.student).filter(
          (s) => Boolean(s && s.is_active !== false)
        );
      } else {
        roster = divStuRes.data ?? [];
      }
      if (token.batch_id) {
        roster = roster.filter((s) => s.batch_id === token.batch_id);
      }
      const checkins = chkRes.data ?? [];
      const verifiedCount = checkins.filter(
        (c) => c.verification_status === "verified" || c.verification_status === "assisted_verified"
      ).length;
      const pendingCount = checkins.filter((c) => c.verification_status === "pending_teacher").length;
      const rejectedCount = checkins.filter((c) => c.verification_status === "rejected").length;
      const payload = {
        ok: true,
        session: sanitizeTokenForClient(token),
        roster,
        totalEnrolled: roster.length,
        verifiedCount,
        pendingCount,
        rejectedCount,
        checkins,
        attempts: attRes.data ?? [],
        deviceRequests: reqRes.data ?? []
      };
      await redisSetJson(liveCacheKey, payload, CACHE_TTL.NOTIFICATION_COUNT > 5 ? 3 : 3);
      sendJson(res, 200, { ...payload, serverNowMs: Date.now() });
      return true;
    }
    if (action === "extend" && req.method === "POST") {
      if (token.finalized_session_id) {
        return sendJson(res, 409, { error: "Cannot extend an already finalized attendance session." }), true;
      }
      const body = await readJsonBody(req);
      const addMinutes = Math.min(15, Math.max(1, Math.round(Number(body.minutes ?? 2))));
      const baseMs = Math.max(Date.now(), new Date(String(token.expires_at)).getTime());
      const newExpiresAt = new Date(baseMs + addMinutes * 60 * 1e3).toISOString();
      await db.from("qr_attendance_tokens").update({ expires_at: newExpiresAt, is_active: true, ended_at: null }).eq("id", tokenId);
      const liveCacheKey = `${buildCacheKey("default", "teacher", authz.teacherId, "pg_live")}:${tokenId}`;
      await Promise.all([
        invalidateLiveSessionDivisionCache(divisionId),
        redisDeleteKeys([liveCacheKey]),
        broadcastDivisionSessionSignal({ divisionId, event: "extended", sessionId: tokenId })
      ]);
      sendJson(res, 200, { ok: true, expiresAt: newExpiresAt, serverNowMs: Date.now() });
      return true;
    }
    if (action === "end" && req.method === "POST") {
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      await db.from("qr_attendance_tokens").update({ is_active: false, ended_at: nowIso }).eq("id", tokenId);
      const liveCacheKey = `${buildCacheKey("default", "teacher", authz.teacherId, "pg_live")}:${tokenId}`;
      await Promise.all([
        invalidateLiveSessionDivisionCache(divisionId),
        redisDeleteKeys([liveCacheKey]),
        broadcastDivisionSessionSignal({ divisionId, event: "ended", sessionId: tokenId })
      ]);
      sendJson(res, 200, { ok: true, endedAt: nowIso });
      return true;
    }
    if (action === "resolve-exception" && req.method === "POST") {
      if (token.finalized_session_id) {
        return sendJson(res, 409, { error: "Session already finalized. Use Attendance Corrections if changes are needed." }), true;
      }
      const body = await readJsonBody(req);
      const studentId = String(body.studentId ?? "").trim();
      const decision = String(body.decision ?? "").trim();
      const reason = String(body.reason ?? "").trim();
      if (!studentId || !["assisted_verified", "rejected"].includes(decision)) {
        return sendJson(res, 400, { error: "Valid studentId and decision (assisted_verified or rejected) are required." }), true;
      }
      if (reason.length < 5) {
        return sendJson(res, 400, { error: "Mandatory verification resolution reason must be at least 5 characters." }), true;
      }
      const { data: st } = await db.from("students").select("id, division_id, batch_id").eq("id", studentId).maybeSingle();
      if (!st || st.division_id !== divisionId || token.batch_id && st.batch_id !== token.batch_id) {
        return sendJson(res, 403, { error: "Student is not enrolled in this lecture class/batch." }), true;
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      await db.from("qr_checkins").upsert(
        {
          qr_token_id: tokenId,
          student_id: studentId,
          verification_status: decision,
          verification_method: "teacher_assisted",
          assisted_by: session.userId,
          assisted_reason: reason.slice(0, 240),
          failure_reason: decision === "rejected" ? reason.slice(0, 240) : null,
          checked_in_at: nowIso,
          updated_at: nowIso
        },
        { onConflict: "qr_token_id,student_id" }
      );
      const liveCacheKey = `${buildCacheKey("default", "teacher", authz.teacherId, "pg_live")}:${tokenId}`;
      await Promise.all([
        recordPresenceAttempt({
          qrTokenId: tokenId,
          studentId,
          outcome: decision,
          deviceVerified: false,
          resolvedBy: session.userId,
          resolutionReason: reason.slice(0, 240)
        }),
        logSecurityEvent({
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          eventType: "PRESENCE_EXCEPTION_RESOLVED",
          severity: decision === "assisted_verified" ? "warning" : "info",
          targetUserId: studentId,
          targetResource: tokenId,
          ipHash,
          userAgent: ua,
          metadata: { decision, reason: reason.slice(0, 240) }
        }),
        redisDeleteKeys([liveCacheKey])
      ]);
      sendJson(res, 200, { ok: true, verificationStatus: decision });
      return true;
    }
    if (action === "finalize" && req.method === "POST") {
      if (token.finalized_session_id) {
        return sendJson(res, 409, { error: "This live session has already been finalized.", sessionId: token.finalized_session_id }), true;
      }
      const [enrRes, divStuRes, chkRes] = await Promise.all([
        db.from("student_enrollments").select("student:students(id, batch_id, is_active)").eq("division_id", divisionId).eq("subject_id", String(token.subject_id)).eq("status", "active"),
        db.from("students").select("id, batch_id").eq("division_id", divisionId).eq("verification_status", "verified").eq("is_active", true),
        db.from("qr_checkins").select("student_id, verification_status").eq("qr_token_id", tokenId)
      ]);
      let rosterIds = [];
      if (enrRes.data && enrRes.data.length > 0) {
        rosterIds = enrRes.data.map((r) => r.student).filter(
          (s) => Boolean(s && s.is_active !== false && (!token.batch_id || s.batch_id === token.batch_id))
        ).map((s) => s.id);
      } else {
        rosterIds = (divStuRes.data ?? []).filter((s) => !token.batch_id || s.batch_id === token.batch_id).map((s) => s.id);
      }
      if (rosterIds.length === 0) {
        return sendJson(res, 400, { error: "No verified active enrolled students found for this class." }), true;
      }
      const verifiedSet = new Set(
        (chkRes.data ?? []).filter((c) => !c.verification_status || c.verification_status === "verified" || c.verification_status === "assisted_verified").map((c) => c.student_id)
      );
      const recordsPayload = rosterIds.map((sid) => ({
        student_id: sid,
        status: verifiedSet.has(sid) ? "present" : "absent"
      }));
      const atomicRes = await executeSubmitAttendanceAtomic({
        session,
        payload: {
          p_subject_id: token.subject_id,
          p_division_id: divisionId,
          p_academic_year_id: token.academic_year_id,
          p_semester_id: token.semester_id,
          p_session_date: token.session_date,
          p_time_slot_id: token.time_slot_id,
          p_lecture_type: token.lecture_type,
          p_topic_covered: token.teacher_notes || "Recorded via Attendify PresenceGuard Live",
          p_batch_id: token.batch_id ?? null,
          p_records: recordsPayload
        }
      });
      if (!atomicRes.ok) {
        return sendJson(res, atomicRes.status, { error: atomicRes.message, code: atomicRes.code }), true;
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      await db.from("qr_attendance_tokens").update({ is_active: false, ended_at: nowIso, finalized_session_id: atomicRes.sessionId }).eq("id", tokenId);
      const liveCacheKey = `${buildCacheKey("default", "teacher", authz.teacherId, "pg_live")}:${tokenId}`;
      await Promise.all([
        invalidateLiveSessionDivisionCache(divisionId),
        redisDeleteKeys([liveCacheKey]),
        broadcastDivisionSessionSignal({ divisionId, event: "finalized", sessionId: tokenId }),
        invalidateAttendanceMutationCaches({
          studentIds: rosterIds,
          teacherId: authz.teacherId,
          sessionDate: String(token.session_date)
        })
      ]);
      sendJson(res, 200, {
        ok: true,
        finalizedSessionId: atomicRes.sessionId,
        presentCount: recordsPayload.filter((r) => r.status === "present").length,
        absentCount: recordsPayload.filter((r) => r.status === "absent").length
      });
      return true;
    }
  }
  if (subPath === "/teacher/device-requests/review" && req.method === "POST") {
    if (session.role !== "teacher" && session.role !== "admin") {
      return sendJson(res, 403, { error: "Authorized teacher or administrator privileges required." }), true;
    }
    if (session.role === "admin" && !await isAdminMfaSatisfied(session)) {
      return sendJson(res, 403, { error: "Administrator MFA (AAL2) required." }), true;
    }
    const body = await readJsonBody(req);
    const requestId = String(body.requestId ?? "").trim();
    const decision = String(body.decision ?? "").trim();
    const notes = String(body.notes ?? "").trim();
    if (!requestId || !["approved", "rejected"].includes(decision)) {
      return sendJson(res, 400, { error: "Valid requestId and decision (approved or rejected) are required." }), true;
    }
    const { data: reqRow } = await db.from("attendance_device_requests").select("*, student:students(id, division_id, profile_id)").eq("id", requestId).eq("status", "pending").maybeSingle();
    if (!reqRow) {
      return sendJson(res, 404, { error: "Pending device approval request not found." }), true;
    }
    if (session.role === "teacher") {
      const { data: tRow } = await db.from("teachers").select("id").eq("profile_id", session.userId).maybeSingle();
      const stuDiv = reqRow.student?.division_id;
      const { data: assign } = tRow && stuDiv ? await db.from("teacher_subject_assignments").select("id").eq("teacher_id", tRow.id).eq("division_id", stuDiv).limit(1).maybeSingle() : { data: null };
      if (!assign) {
        return sendJson(res, 403, { error: "You may only review device requests for students in your assigned divisions." }), true;
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const limit = Math.min(5, Math.max(1, Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT)));
    if (decision === "approved" && reqRow.requested_device_id) {
      const { data: activeApproved } = await db.from("trusted_devices").select("id, token_hash").eq("user_id", reqRow.user_id).eq("is_trusted", true).eq("is_attendance_approved", true).is("revoked_at", null).is("attendance_device_revoked_at", null).neq("id", reqRow.requested_device_id).order("attendance_approved_at", { ascending: true });
      const existing = activeApproved ?? [];
      const excessCount = existing.length + 1 - limit;
      if (excessCount > 0) {
        const toRevoke = existing.slice(0, excessCount);
        const revokeIds = toRevoke.map((d) => d.id);
        await db.from("trusted_devices").update({
          is_attendance_approved: false,
          attendance_device_revoked_at: nowIso,
          attendance_device_revoked_reason: "Replaced after authorized device request approval"
        }).in("id", revokeIds);
        const delKeys = toRevoke.filter((d) => d.token_hash).map((d) => trustedDeviceCacheKey(reqRow.user_id, d.token_hash));
        if (delKeys.length > 0) await redisDeleteKeys(delKeys);
      }
      const { data: targetDev } = await db.from("trusted_devices").update({
        is_attendance_approved: true,
        attendance_approved_at: nowIso,
        attendance_approved_by: session.userId,
        attendance_device_revoked_at: null,
        attendance_device_revoked_reason: null
      }).eq("id", reqRow.requested_device_id).eq("user_id", reqRow.user_id).select("token_hash").maybeSingle();
      if (targetDev?.token_hash) {
        await redisDeleteKeys([trustedDeviceCacheKey(reqRow.user_id, targetDev.token_hash)]);
      }
    }
    await Promise.all([
      db.from("attendance_device_requests").update({
        status: decision,
        reviewed_by: session.userId,
        reviewed_at: nowIso,
        reviewer_notes: notes.slice(0, 240) || null
      }).eq("id", requestId),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "ATTENDANCE_DEVICE_REQUEST_REVIEWED",
        severity: "info",
        targetUserId: reqRow.user_id,
        targetResource: requestId,
        ipHash,
        userAgent: ua,
        metadata: { decision, deviceId: reqRow.requested_device_id }
      })
    ]);
    sendJson(res, 200, { ok: true, status: decision });
    return true;
  }
  if (session.role !== "student") {
    return sendJson(res, 403, { error: "Verified active student privileges required." }), true;
  }
  const student = await resolveActiveStudent(session);
  if (!student) {
    return sendJson(res, 403, { error: "Active verified student profile required." }), true;
  }
  if (subPath === "/student/active" && req.method === "GET") {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    const forceSync = reqUrl.searchParams.get("sync") === "1";
    if (forceSync) {
      const rlSync = await consumeRateLimit(`pg_sync:${session.userId}`, 25, 30, 5);
      if (!rlSync.allowed) {
        return sendJson(res, 429, { error: "Too many manual sync taps. Wait a few seconds and retry." }), true;
      }
    }
    let divisionTokens = [];
    let cacheHit = false;
    try {
      const cached = await getCachedActiveLiveSessionsByDivision(
        student.division_id,
        async () => {
          const nowIso = (/* @__PURE__ */ new Date()).toISOString();
          const { data, error } = await db.from("qr_attendance_tokens").select(
            "id, teacher_id, subject_id, division_id, batch_id, academic_year_id, semester_id, session_date, time_slot_id, lecture_type, expires_at, started_at, ended_at, is_active, session_mode, rotation_seconds, campus_snapshot, finalized_session_id, teacher:teachers(id, profile:profiles!teachers_profile_id_fkey(full_name)), subject:subjects(id, code, name), time_slot:time_slots(id, label)"
          ).eq("division_id", student.division_id).eq("session_mode", "presence_guard").eq("is_active", true).is("finalized_session_id", null).gt("expires_at", nowIso).order("created_at", { ascending: false }).limit(5);
          if (error) {
            throw new Error(error.message || "Unable to query active classroom sessions.");
          }
          return data ?? [];
        },
        { forceRefresh: forceSync }
      );
      divisionTokens = cached.data;
      cacheHit = cached.cacheHit;
    } catch (err) {
      return sendJson(res, 503, {
        error: err instanceof Error ? err.message : "Unable to synchronize active sessions right now."
      }), true;
    }
    const nowMs = Date.now();
    const liveCandidates = divisionTokens.filter(
      (t) => Boolean(t.is_active) && !t.finalized_session_id && !t.ended_at && new Date(String(t.expires_at)).getTime() > nowMs
    );
    const eligibleTokens = [];
    for (const tok of liveCandidates) {
      if (await isStudentEligibleForToken(db, student, tok)) {
        eligibleTokens.push(tok);
      }
    }
    const activeSession = eligibleTokens[0] ? sanitizeTokenForClient(eligibleTokens[0]) : null;
    let recentlyEndedSession = null;
    if (!activeSession) {
      const recentCutoffIso = new Date(nowMs - 3 * 6e4).toISOString();
      const { data: endedRows } = await db.from("qr_attendance_tokens").select("id, expires_at, ended_at, is_active, finalized_session_id, batch_id, subject:subjects(code, name)").eq("division_id", student.division_id).eq("session_mode", "presence_guard").gte("expires_at", recentCutoffIso).order("created_at", { ascending: false }).limit(1);
      const ended = endedRows?.[0];
      if (ended && (!ended.batch_id || ended.batch_id === student.batch_id)) {
        recentlyEndedSession = {
          id: ended.id,
          subjectCode: ended.subject?.code ?? null,
          subjectName: ended.subject?.name ?? null,
          expiresAt: ended.expires_at,
          closedByTeacher: Boolean(ended.ended_at || ended.finalized_session_id || ended.is_active === false)
        };
      }
    }
    const isNativeChannel = session.authChannel === "native_bearer";
    const keystoreKeyId = reqUrl.searchParams.get("keystoreKeyId");
    const limit = Math.min(5, Math.max(1, Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT)));
    const [deviceCheck, nativeCheck, myCheckinRes] = await Promise.all([
      isNativeChannel ? Promise.resolve(null) : verifyStudentTrustedDevice({ req, userId: session.userId, ua }),
      isNativeChannel ? inspectNativeKeystoreDeviceStatus({ userId: session.userId, keystoreKeyId, maxApprovedDevices: limit }) : Promise.resolve(null),
      activeSession ? db.from("qr_checkins").select("id, verification_status, verification_method, distance_meters, failure_reason, checked_in_at, assisted_reason").eq("qr_token_id", String(activeSession.id)).eq("student_id", student.id).maybeSingle() : Promise.resolve({ data: null })
    ]);
    let deviceState = "untrusted_login_required";
    let resolvedDeviceId = null;
    if (isNativeChannel && nativeCheck) {
      deviceState = nativeCheck.state === "key_required" ? "unregistered_eligible" : nativeCheck.state;
      resolvedDeviceId = nativeCheck.deviceId;
    } else if (deviceCheck?.trusted) {
      resolvedDeviceId = deviceCheck.deviceId;
      if (deviceCheck.isAttendanceApproved) {
        deviceState = "approved";
      } else {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const { count } = await db.from("trusted_devices").select("id", { count: "exact", head: true }).eq("user_id", session.userId).eq("is_trusted", true).eq("is_attendance_approved", true).is("revoked_at", null).is("attendance_device_revoked_at", null).gt("expires_at", nowIso);
        deviceState = (count ?? 0) < limit ? "unregistered_eligible" : "limit_reached_needs_approval";
      }
    }
    sendJson(res, 200, {
      ok: true,
      presenceGuardEnabled: guardEnabled,
      serverNowMs: Date.now(),
      cacheHit,
      divisionId: student.division_id,
      activeSession: activeSession ? {
        ...activeSession,
        campusPolicy: getSafeStudentPolicy(
          activeSession.campus_snapshot ?? settings
        )
      } : null,
      recentlyEndedSession,
      myCheckin: myCheckinRes.data ?? null,
      deviceStatus: {
        state: deviceState,
        deviceId: resolvedDeviceId,
        mode: isNativeChannel ? "android_keystore" : "web_cookie",
        deviceBindChallenge: isNativeChannel ? issueDeviceBindChallenge(session.userId) : void 0
      },
      campusPolicy: getSafeStudentPolicy(
        activeSession?.campus_snapshot ?? settings
      )
    });
    return true;
  }
  if (subPath === "/student/devices" && req.method === "GET") {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    const isNativeChannel = session.authChannel === "native_bearer";
    const keystoreKeyId = reqUrl.searchParams.get("keystoreKeyId");
    const [devices, reqsRes, devCheck, nativeDevCheck] = await Promise.all([
      listTrustedDevicesForUser(req, session.userId),
      db.from("attendance_device_requests").select("id, requested_device_label, reason, status, reviewer_notes, created_at, reviewed_at").eq("user_id", session.userId).order("created_at", { ascending: false }).limit(10),
      isNativeChannel ? Promise.resolve(null) : verifyApprovedAttendanceDevice({ req, userId: session.userId, ua }),
      isNativeChannel ? verifyNativeKeystoreAttendanceDevice({ userId: session.userId, keystoreKeyId, requireSignature: false }) : Promise.resolve(null)
    ]);
    const currentApproved = isNativeChannel ? Boolean(nativeDevCheck?.approved) : Boolean(devCheck?.approved);
    const currentErrCode = isNativeChannel ? nativeDevCheck?.approved ? null : nativeDevCheck?.code ?? "ATTENDANCE_NOT_APPROVED" : devCheck?.approved ? null : devCheck?.code ?? "DEVICE_NOT_TRUSTED";
    sendJson(res, 200, {
      ok: true,
      devices,
      requests: reqsRes.data ?? [],
      approvedDevicesLimit: Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT),
      currentDeviceApproved: currentApproved,
      currentDeviceErrorCode: currentErrCode,
      deviceBindChallenge: isNativeChannel ? issueDeviceBindChallenge(session.userId) : void 0
    });
    return true;
  }
  if (subPath === "/student/devices/register-initial" && req.method === "POST") {
    const body = await readJsonBody(req);
    const limit = Math.min(5, Math.max(1, Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT)));
    let reg;
    if (session.authChannel === "native_bearer") {
      const challengeToken = String(body.deviceBindChallenge ?? "").trim();
      const challengeCheck = verifyDeviceBindChallenge(session.userId, challengeToken);
      if (!challengeCheck.ok) {
        return sendJson(res, 400, { error: challengeCheck.error, code: "INVALID_KEY_PROOF" }), true;
      }
      reg = await registerOrInspectNativeKeystoreDevice({
        userId: session.userId,
        ua,
        keystoreKeyId: String(body.keystoreKeyId ?? "").trim(),
        publicKeySpkiBase64: String(body.publicKeySpkiBase64 ?? "").trim(),
        proofChallenge: challengeToken,
        signatureBase64: String(body.signatureBase64 ?? "").trim(),
        hardwareBacked: Boolean(body.hardwareBacked),
        securityLevel: typeof body.securityLevel === "string" ? body.securityLevel : void 0,
        deviceLabel: typeof body.deviceLabel === "string" ? body.deviceLabel : void 0,
        maxApprovedDevices: limit
      });
    } else {
      reg = await inspectAndRegisterAttendanceDevice({
        req,
        userId: session.userId,
        ua,
        deviceFingerprint: typeof body.deviceFingerprint === "string" ? body.deviceFingerprint : void 0,
        maxApprovedDevices: limit
      });
    }
    if (!reg.ok) {
      return sendJson(
        res,
        reg.code === "BOUND_TO_OTHER_STUDENT" || reg.code === "APPROVAL_REQUIRED" ? 409 : 403,
        { error: reg.error, code: reg.code, deviceId: reg.deviceId ?? null }
      ), true;
    }
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: session.authChannel === "native_bearer" ? "ANDROID_KEYSTORE_DEVICE_REGISTERED" : "ATTENDANCE_DEVICE_REGISTERED",
      severity: "info",
      targetUserId: session.userId,
      targetResource: reg.deviceId ?? null,
      ipHash,
      userAgent: ua,
      metadata: {
        platform: session.authChannel === "native_bearer" ? "android_native" : "web",
        hardwareBacked: Boolean(body.hardwareBacked)
      }
    });
    sendJson(res, 200, { ok: true, code: reg.code, deviceId: reg.deviceId });
    return true;
  }
  if (subPath === "/student/devices/request-replacement" && req.method === "POST") {
    const body = await readJsonBody(req);
    const reason = String(body.reason ?? "").trim();
    if (reason.length < 6) {
      return sendJson(res, 400, { error: "Please explain why you need an approved attendance device replacement (min 6 chars)." }), true;
    }
    let requestedDeviceId = null;
    if (session.authChannel === "native_bearer") {
      const cleanKeyId = String(body.keystoreKeyId ?? "").trim();
      if (!cleanKeyId) {
        return sendJson(res, 400, { error: "Register your Android device key first before submitting a replacement request." }), true;
      }
      const { data: natRow } = await db.from("trusted_devices").select("id").eq("user_id", session.userId).eq("keystore_key_id", cleanKeyId).maybeSingle();
      if (!natRow) {
        return sendJson(res, 403, { error: "Bind this Android device key first before requesting teacher/admin approval." }), true;
      }
      requestedDeviceId = natRow.id;
    } else {
      const trusted = await verifyStudentTrustedDevice({ req, userId: session.userId, ua });
      if (!trusted.trusted) {
        return sendJson(res, 403, { error: "Verify this browser via Email OTP login before requesting device approval." }), true;
      }
      requestedDeviceId = trusted.deviceId;
    }
    const { data: pendingExist } = await db.from("attendance_device_requests").select("id").eq("user_id", session.userId).eq("requested_device_id", requestedDeviceId).eq("status", "pending").maybeSingle();
    if (pendingExist) {
      return sendJson(res, 409, { error: "A pending approval request for this device is already awaiting review." }), true;
    }
    const { data: insReq, error: reqErr } = await db.from("attendance_device_requests").insert({
      student_id: student.id,
      user_id: session.userId,
      requested_device_id: requestedDeviceId,
      requested_device_label: (typeof body.deviceLabel === "string" && body.deviceLabel.trim() ? body.deviceLabel.trim() : ua).slice(0, 120),
      requested_ua_summary: ua.slice(0, 180),
      reason: reason.slice(0, 300),
      status: "pending"
    }).select("id, status, created_at").single();
    if (reqErr || !insReq) {
      return sendJson(res, 500, { error: "Unable to submit device replacement request." }), true;
    }
    sendJson(res, 200, { ok: true, request: insReq });
    return true;
  }
  if (subPath === "/student/prepare" && req.method === "POST") {
    if (!guardEnabled) {
      return sendJson(res, 503, { error: "PresenceGuard Live Attendance is currently disabled." }), true;
    }
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId ?? "").trim();
    if (!sessionId) {
      return sendJson(res, 400, { error: "Live session ID is required." }), true;
    }
    const devCheck = session.authChannel === "native_bearer" ? await verifyNativeKeystoreAttendanceDevice({
      userId: session.userId,
      keystoreKeyId: typeof body.keystoreKeyId === "string" ? body.keystoreKeyId : null,
      requireSignature: false
    }) : await verifyApprovedAttendanceDevice({ req, userId: session.userId, ua });
    if (!devCheck.approved) {
      return sendJson(res, 403, { error: devCheck.error, code: devCheck.code }), true;
    }
    const nowMs = Date.now();
    const { data: qr } = await db.from("qr_attendance_tokens").select("id, subject_id, division_id, batch_id, academic_year_id, semester_id, is_active, expires_at, finalized_session_id, session_mode, campus_snapshot").eq("id", sessionId).maybeSingle();
    if (!qr || qr.session_mode !== "presence_guard") {
      return sendJson(res, 404, { error: "Live lecture session not found." }), true;
    }
    if (!await isStudentEligibleForToken(db, student, qr)) {
      return sendJson(res, 403, { error: "You are not enrolled in this class/subject/batch session." }), true;
    }
    if (!qr.is_active || qr.finalized_session_id || nowMs > new Date(String(qr.expires_at)).getTime()) {
      return sendJson(res, 410, { error: "This live attendance session has already closed or expired." }), true;
    }
    const attemptChallenge = issueAttemptChallenge({
      userId: session.userId,
      studentId: student.id,
      sessionId,
      deviceId: devCheck.deviceId,
      nowMs
    });
    sendJson(res, 200, {
      ok: true,
      serverNowMs: nowMs,
      expiresAt: qr.expires_at,
      attemptChallenge,
      campusPolicy: getSafeStudentPolicy(qr.campus_snapshot),
      deviceId: devCheck.deviceId
    });
    return true;
  }
  if (subPath === "/student/checkin" && req.method === "POST") {
    if (!guardEnabled) {
      return sendJson(res, 503, { error: "PresenceGuard Live Attendance is disabled." }), true;
    }
    const rl = await consumeRateLimit(`pg_chk:${session.userId}`, 30, 60, 30);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: "Too many check-in attempts. Wait a few seconds before scanning again." }), true;
    }
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId ?? "").trim();
    const rawQrToken = String(body.qrToken ?? "").trim();
    const attemptChallenge = String(body.attemptChallenge ?? "").trim();
    const accuracyRaw = body.accuracyMeters;
    const accuracyMeters = typeof accuracyRaw === "number" ? accuracyRaw : Number(accuracyRaw);
    if (!sessionId || !rawQrToken) {
      return sendJson(res, 400, { error: "Live session ID and scanned QR challenge are required." }), true;
    }
    const devCheck = session.authChannel === "native_bearer" ? await verifyNativeKeystoreAttendanceDevice({
      userId: session.userId,
      keystoreKeyId: typeof body.keystoreKeyId === "string" ? body.keystoreKeyId : null,
      challenge: attemptChallenge,
      signatureBase64: typeof body.deviceSignature === "string" ? body.deviceSignature : "",
      requireSignature: true
    }) : await verifyApprovedAttendanceDevice({ req, userId: session.userId, ua });
    if (!devCheck.approved) {
      return sendJson(res, 403, { error: devCheck.error, code: devCheck.code }), true;
    }
    const attCheck = verifyAttemptChallenge({
      token: attemptChallenge,
      userId: session.userId,
      studentId: student.id,
      sessionId,
      deviceId: devCheck.deviceId
    });
    if (!attCheck.ok) {
      return sendJson(res, 403, { error: attCheck.error, code: "ATTEMPT_CHALLENGE_INVALID" }), true;
    }
    const nowMs = Date.now();
    const { data: qr } = await db.from("qr_attendance_tokens").select("*, subject:subjects(code, name)").eq("id", sessionId).maybeSingle();
    if (!qr || qr.session_mode !== "presence_guard") {
      return sendJson(res, 404, { error: "Live attendance session not found." }), true;
    }
    if (!await isStudentEligibleForToken(db, student, qr)) {
      return sendJson(res, 403, { error: "You are not enrolled in this subject, division, or practical batch." }), true;
    }
    if (!qr.is_active || qr.finalized_session_id || nowMs > new Date(String(qr.expires_at)).getTime()) {
      return sendJson(res, 410, { error: "Live attendance session has ended or expired.", code: "SESSION_EXPIRED" }), true;
    }
    const { data: existingCheckin } = await db.from("qr_checkins").select("id, verification_status").eq("qr_token_id", sessionId).eq("student_id", student.id).maybeSingle();
    if (existingCheckin && (existingCheckin.verification_status === "verified" || existingCheckin.verification_status === "assisted_verified")) {
      return sendJson(res, 409, {
        error: "Attendance has already been verified for this lecture session.",
        code: "DUPLICATE_CHECKIN"
      }), true;
    }
    const snapshot = qr.campus_snapshot ?? {};
    let distanceMeters = null;
    let withinGeofence = null;
    if (snapshot.geofencing_enabled) {
      if (body.isMockLocation === true) {
        const msg = "Mock or simulated GPS provider detected on this Android device. Disable mock location apps and ask your teacher to assist if needed.";
        await recordPresenceAttempt({
          qrTokenId: sessionId,
          studentId: student.id,
          trustedDeviceId: devCheck.deviceId,
          outcome: "rejected",
          failureCode: "MOCK_LOCATION_SUSPECTED",
          failureReason: msg,
          reportedAccuracyMeters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
          withinGeofence: false,
          deviceVerified: true
        });
        return sendJson(res, 403, { error: msg, code: "MOCK_LOCATION_SUSPECTED" }), true;
      }
      if (typeof snapshot.latitude !== "number" || typeof snapshot.longitude !== "number") {
        return sendJson(res, 503, { error: "Campus geofencing coordinates missing for this session.", code: "CAMPUS_NOT_CONFIGURED" }), true;
      }
      const coordVal = validateCoordinates(body.latitude, body.longitude);
      if (!coordVal.ok) {
        await recordPresenceAttempt({
          qrTokenId: sessionId,
          studentId: student.id,
          trustedDeviceId: devCheck.deviceId,
          outcome: "rejected",
          failureCode: "LOCATION_MISSING",
          failureReason: coordVal.error,
          deviceVerified: true
        });
        return sendJson(res, 400, { error: coordVal.error, code: "LOCATION_MISSING" }), true;
      }
      const maxAcc = Number(snapshot.max_accuracy_meters ?? 100);
      if (!Number.isFinite(accuracyMeters) || accuracyMeters <= 0 || accuracyMeters > maxAcc) {
        const msg = `Location accuracy (${Number.isFinite(accuracyMeters) ? `${Math.round(accuracyMeters)}m` : "unknown"}) exceeds campus threshold (${maxAcc}m). Move near a window or request Teacher-Assisted Verification.`;
        await recordPresenceAttempt({
          qrTokenId: sessionId,
          studentId: student.id,
          trustedDeviceId: devCheck.deviceId,
          outcome: "rejected",
          failureCode: "LOW_ACCURACY",
          failureReason: msg,
          reportedAccuracyMeters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
          withinGeofence: false,
          deviceVerified: true
        });
        return sendJson(res, 403, { error: msg, code: "LOW_ACCURACY", maxAccuracyMeters: maxAcc }), true;
      }
      distanceMeters = computeHaversineMeters(coordVal.lat, coordVal.lng, snapshot.latitude, snapshot.longitude);
      const maxRadius = Number(snapshot.radius_meters ?? 100);
      withinGeofence = distanceMeters <= maxRadius;
      if (!withinGeofence) {
        const msg = `Outside campus attendance boundary (${distanceMeters}m from ${snapshot.campus_name || "campus"}, allowed radius ${maxRadius}m).`;
        await recordPresenceAttempt({
          qrTokenId: sessionId,
          studentId: student.id,
          trustedDeviceId: devCheck.deviceId,
          outcome: "rejected",
          failureCode: "OUTSIDE_CAMPUS",
          failureReason: msg,
          distanceMeters,
          reportedAccuracyMeters: Math.round(accuracyMeters),
          withinGeofence: false,
          deviceVerified: true
        });
        await db.from("qr_checkins").upsert(
          {
            qr_token_id: sessionId,
            student_id: student.id,
            verification_status: "rejected",
            verification_method: "automatic",
            failure_reason: msg,
            distance_meters: distanceMeters,
            accuracy_meters: Math.round(accuracyMeters),
            device_id: devCheck.deviceId,
            checked_in_at: new Date(nowMs).toISOString(),
            updated_at: new Date(nowMs).toISOString()
          },
          { onConflict: "qr_token_id,student_id" }
        );
        return sendJson(res, 403, { error: msg, code: "OUTSIDE_CAMPUS", distanceMeters, radiusMeters: maxRadius }), true;
      }
    }
    const qrVerify = verifyQrSlotToken({
      rawToken: rawQrToken,
      expectedSessionId: sessionId,
      secretSalt: String(qr.qr_secret_salt ?? ""),
      rotationSeconds: Number(qr.rotation_seconds ?? DEFAULT_QR_ROTATION_SECONDS),
      nowMs
    });
    if (!qrVerify.ok) {
      await recordPresenceAttempt({
        qrTokenId: sessionId,
        studentId: student.id,
        trustedDeviceId: devCheck.deviceId,
        outcome: "rejected",
        failureCode: qrVerify.code,
        failureReason: qrVerify.error,
        distanceMeters,
        reportedAccuracyMeters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
        withinGeofence,
        deviceVerified: true,
        qrWindowSlot: qrVerify.slot
      });
      return sendJson(res, qrVerify.code === "QR_EXPIRED" ? 410 : 403, {
        error: qrVerify.error,
        code: qrVerify.code
      }), true;
    }
    const checkedAtIso = new Date(nowMs).toISOString();
    const recordValues = {
      verification_status: "verified",
      verification_method: "automatic",
      failure_reason: null,
      distance_meters: distanceMeters,
      accuracy_meters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
      device_id: devCheck.deviceId,
      checked_in_at: checkedAtIso,
      updated_at: checkedAtIso
    };
    if (!existingCheckin) {
      const { error: insErr } = await db.from("qr_checkins").insert({
        qr_token_id: sessionId,
        student_id: student.id,
        ...recordValues
      });
      if (insErr) {
        return sendJson(res, insErr.code === "23505" ? 409 : 500, {
          error: insErr.code === "23505" ? "Attendance has already been verified for this lecture session." : "Unable to record attendance check-in.",
          ...insErr.code === "23505" ? { code: "DUPLICATE_CHECKIN" } : {}
        }), true;
      }
    } else {
      const { data: transitioned, error: updErr } = await db.from("qr_checkins").update(recordValues).eq("id", existingCheckin.id).in("verification_status", ["rejected", "pending_teacher"]).select("id").maybeSingle();
      if (updErr) {
        return sendJson(res, 500, { error: "Unable to record attendance check-in." }), true;
      }
      if (!transitioned) {
        return sendJson(res, 409, {
          error: "Attendance has already been verified for this lecture session.",
          code: "DUPLICATE_CHECKIN"
        }), true;
      }
    }
    const liveCacheKey = `${buildCacheKey("default", "teacher", String(qr.teacher_id), "pg_live")}:${sessionId}`;
    await Promise.all([
      recordPresenceAttempt({
        qrTokenId: sessionId,
        studentId: student.id,
        trustedDeviceId: devCheck.deviceId,
        outcome: "verified",
        distanceMeters,
        reportedAccuracyMeters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
        withinGeofence,
        deviceVerified: true,
        qrWindowSlot: qrVerify.slot
      }),
      redisDeleteKeys([
        buildCacheKey("default", "student", student.id, "overview"),
        liveCacheKey
      ])
    ]);
    const sub = qr.subject;
    sendJson(res, 200, {
      ok: true,
      verificationStatus: "verified",
      checkedInAt: checkedAtIso,
      subjectCode: sub?.code ?? null,
      subjectName: sub?.name ?? null,
      sessionDate: qr.session_date,
      distanceMeters
    });
    return true;
  }
  if (subPath === "/student/assist-request" && req.method === "POST") {
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId ?? "").trim();
    const issueType = String(body.issueType ?? "location_unavailable").trim();
    const reason = String(body.reason ?? "").trim();
    if (!sessionId || reason.length < 5) {
      return sendJson(res, 400, { error: "Live session ID and a clear explanation (min 5 characters) are required." }), true;
    }
    const { data: qr } = await db.from("qr_attendance_tokens").select("id, teacher_id, division_id, batch_id, is_active, expires_at, finalized_session_id").eq("id", sessionId).maybeSingle();
    if (!qr || qr.division_id !== student.division_id || qr.batch_id && qr.batch_id !== student.batch_id) {
      return sendJson(res, 404, { error: "Active class session not found for your enrollment." }), true;
    }
    if (qr.finalized_session_id) {
      return sendJson(res, 409, { error: "Session already finalized. Submit an Attendance Correction request instead." }), true;
    }
    const { data: existing } = await db.from("qr_checkins").select("verification_status").eq("qr_token_id", sessionId).eq("student_id", student.id).maybeSingle();
    if (existing && (existing.verification_status === "verified" || existing.verification_status === "assisted_verified")) {
      return sendJson(res, 409, { error: "Your attendance for this session is already verified." }), true;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const fullReason = `[${issueType}] ${reason}`.slice(0, 240);
    await db.from("qr_checkins").upsert(
      {
        qr_token_id: sessionId,
        student_id: student.id,
        verification_status: "pending_teacher",
        verification_method: "teacher_assisted",
        failure_reason: fullReason,
        checked_in_at: nowIso,
        updated_at: nowIso
      },
      { onConflict: "qr_token_id,student_id" }
    );
    const liveCacheKey = `${buildCacheKey("default", "teacher", String(qr.teacher_id), "pg_live")}:${sessionId}`;
    await Promise.all([
      recordPresenceAttempt({
        qrTokenId: sessionId,
        studentId: student.id,
        outcome: "pending_teacher",
        failureCode: issueType.toUpperCase(),
        failureReason: fullReason,
        deviceVerified: false
      }),
      redisDeleteKeys([liveCacheKey])
    ]);
    sendJson(res, 200, { ok: true, verificationStatus: "pending_teacher" });
    return true;
  }
  return false;
}

// src/config/androidRelease.json
var androidRelease_default = {
  appName: "Attendify",
  packageId: "com.attendify.app",
  versionName: "1.0.0",
  versionCode: 1,
  minSupportedVersionCode: 1,
  minAndroidVersion: "Android 7.0 (API 24)",
  targetAndroidVersion: "Android 16 (API 36)",
  fileName: "Attendify-v1.0.0.apk",
  downloadUrl: "https://github.com/ppdamravati/attendify/releases/download/v1.0.0/Attendify-v1.0.0.apk",
  releasePageUrl: "https://github.com/ppdamravati/attendify/releases/tag/v1.0.0",
  checksumsUrl: "https://github.com/ppdamravati/attendify/releases/download/v1.0.0/SHA256SUMS.txt",
  sizeBytes: 28807392,
  sizeLabel: "27.47 MB",
  sha256: "BBAC982615C94502B35DAE277340AB3812EAB7F9036956B81F1060F52C0414C9",
  signingCertSha256: "86228ff8e2f4f17c7c95cb9e7b382129bb964a156a47e5a0fdb81ffdc0f18556",
  publishedAt: "2026-12-17",
  mandatory: false,
  releaseNotes: [
    "Secure browser authentication with PKCE S256 and hardware-backed Android Keystore binding.",
    "PresenceGuard Live native ML Kit 5-second rotating QR scanning and high-accuracy GPS geofencing.",
    "Native Firebase Cloud Messaging push alerts with dedicated attendance notification channels.",
    "Edge-to-edge layout, hardware back navigation, light/dark themes, and offline-safe shell."
  ]
};

// server/services/androidRelease.ts
var EXPECTED_RELEASE_CERT_SHA256 = "86228ff8e2f4f17c7c95cb9e7b382129bb964a156a47e5a0fdb81ffdc0f18556";
var ALLOWED_DOWNLOAD_PREFIXES = [
  "https://github.com/ppdamravati/attendify/releases/",
  "https://attendify-olive-eta.vercel.app/"
];
function isAllowedAndroidReleaseUrl(url) {
  const trimmed = url.trim();
  return ALLOWED_DOWNLOAD_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}
function buildAndroidReleaseManifest(env = process.env) {
  const base = androidRelease_default;
  const versionName = env.ANDROID_RELEASE_VERSION_NAME?.trim() || base.versionName;
  const parsedCode = Number.parseInt(env.ANDROID_RELEASE_VERSION_CODE?.trim() || "", 10);
  const versionCode = Number.isFinite(parsedCode) && parsedCode >= base.versionCode ? parsedCode : base.versionCode;
  const parsedMinCode = Number.parseInt(env.ANDROID_RELEASE_MIN_SUPPORTED_CODE?.trim() || "", 10);
  const minSupportedVersionCode = Number.isFinite(parsedMinCode) && parsedMinCode >= 1 ? parsedMinCode : base.minSupportedVersionCode;
  const envDownloadUrl = env.ANDROID_RELEASE_DOWNLOAD_URL?.trim() || "";
  const downloadUrl = envDownloadUrl && isAllowedAndroidReleaseUrl(envDownloadUrl) ? envDownloadUrl : base.downloadUrl;
  const envReleasePageUrl = env.ANDROID_RELEASE_RELEASE_PAGE_URL?.trim() || "";
  const releasePageUrl = envReleasePageUrl && isAllowedAndroidReleaseUrl(envReleasePageUrl) ? envReleasePageUrl : base.releasePageUrl;
  const envChecksumsUrl = env.ANDROID_RELEASE_CHECKSUMS_URL?.trim() || "";
  const checksumsUrl = envChecksumsUrl && isAllowedAndroidReleaseUrl(envChecksumsUrl) ? envChecksumsUrl : base.checksumsUrl;
  const parsedSizeBytes = Number.parseInt(env.ANDROID_RELEASE_SIZE_BYTES?.trim() || "", 10);
  const sizeBytes = Number.isFinite(parsedSizeBytes) && parsedSizeBytes > 0 ? parsedSizeBytes : base.sizeBytes;
  const sizeLabel = env.ANDROID_RELEASE_SIZE_LABEL?.trim() || base.sizeLabel;
  const envSha = env.ANDROID_RELEASE_SHA256?.trim().toUpperCase() || "";
  const sha256 = /^[A-F0-9]{64}$/.test(envSha) ? envSha : base.sha256;
  let releaseNotes = base.releaseNotes;
  if (env.ANDROID_RELEASE_NOTES_JSON?.trim()) {
    try {
      const parsed = JSON.parse(env.ANDROID_RELEASE_NOTES_JSON);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        releaseNotes = parsed;
      }
    } catch {
    }
  }
  return {
    appName: base.appName,
    packageId: base.packageId,
    versionName,
    versionCode,
    minSupportedVersionCode,
    minAndroidVersion: base.minAndroidVersion,
    targetAndroidVersion: base.targetAndroidVersion,
    fileName: env.ANDROID_RELEASE_FILE_NAME?.trim() || `Attendify-v${versionName}.apk`,
    downloadUrl,
    releasePageUrl,
    checksumsUrl,
    sizeBytes,
    sizeLabel,
    sha256,
    signingCertSha256: EXPECTED_RELEASE_CERT_SHA256,
    publishedAt: env.ANDROID_RELEASE_PUBLISHED_AT?.trim() || base.publishedAt,
    mandatory: env.ANDROID_RELEASE_MANDATORY === "true" ? true : base.mandatory,
    releaseNotes
  };
}

// server/services/otaSigning.ts
import crypto10 from "node:crypto";
var PINNED_OTA_PUBLIC_KEY_SPKI_B64 = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAER+rW+b2rDPYBAETAeFR8FQVJYdXLfV512dLHG21Q0yVo/K/kdtkfPxYk5fElTRayyj6VAhZ3EnkLuSUPy7/8NA==";
var ALLOWED_OTA_URL_PREFIXES = [
  "https://attendify.amplify.app/",
  "https://github.com/ppdamravati/attendify/releases/",
  "https://attendify-olive-eta.vercel.app/"
];
var ALLOWED_STAGING_OTA_URL_PREFIXES = [
  ...ALLOWED_OTA_URL_PREFIXES,
  "https://attendify-staging-ppdamravati-8475.vercel.app/"
];
function buildOtaCanonicalSigningMessage(input) {
  const normalizedPlugins = [...new Set(input.requiredPlugins.map((p) => p.trim()).filter(Boolean))].sort();
  return [
    "attendify-ota-v1",
    input.channel,
    String(input.bundleVersionCode),
    input.bundleVersion.trim(),
    String(input.minNativeVersionCode),
    String(input.maxNativeVersionCode ?? 0),
    normalizedPlugins.join(","),
    input.sha256.trim().toLowerCase()
  ].join("|");
}
function verifyOtaBundleSignature(input, signatureBase64, publicKeySpkiBase64 = PINNED_OTA_PUBLIC_KEY_SPKI_B64) {
  try {
    if (!/^[a-fA-F0-9]{64}$/.test(input.sha256.trim())) {
      return false;
    }
    const der = Buffer.from(publicKeySpkiBase64.trim(), "base64");
    const pubKey = crypto10.createPublicKey({ key: der, format: "der", type: "spki" });
    const message = Buffer.from(buildOtaCanonicalSigningMessage(input), "utf8");
    const signature = Buffer.from(signatureBase64.trim(), "base64");
    return crypto10.verify("sha256", message, pubKey, signature);
  } catch {
    return false;
  }
}
function isAllowedOtaBundleUrl(url, channel = "production") {
  const trimmed = url.trim();
  const prefixes = channel === "staging" ? ALLOWED_STAGING_OTA_URL_PREFIXES : ALLOWED_OTA_URL_PREFIXES;
  return prefixes.some((prefix) => trimmed.startsWith(prefix));
}
function computeRolloutBucket(deviceId, releaseId) {
  const hex = crypto10.createHash("sha256").update(`${deviceId}:${releaseId}`).digest("hex");
  return Number.parseInt(hex.slice(0, 8), 16) % 100;
}

// server/routes/otaRoutes.ts
var EXPECTED_RELEASE_CERT_SHA2562 = "86228ff8e2f4f17c7c95cb9e7b382129bb964a156a47e5a0fdb81ffdc0f18556";
async function requireVerifiedAdminForRelease(req, res, requireCsrf) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "admin" || session.profileStatus !== "active") {
    sendJson(res, 403, { error: "Administrator privileges required." });
    return null;
  }
  if (requireCsrf && !verifyCsrfHeader(req, session)) {
    sendJson(res, 403, { error: "Missing or invalid CSRF token." });
    return null;
  }
  if (!await isAdminMfaSatisfied(session)) {
    sendJson(res, 403, {
      error: "Administrator TOTP MFA (AAL2) verification is required for release management."
    });
    return null;
  }
  return session;
}
async function getEffectiveApkRelease() {
  const fallback = buildAndroidReleaseManifest();
  try {
    const db = getServerDb();
    const { data, error } = await db.from("android_apk_releases").select("*").eq("is_active", true).order("version_code", { ascending: false }).limit(1).maybeSingle();
    if (error || !data) {
      return fallback;
    }
    const row = data;
    if (!isAllowedAndroidReleaseUrl(row.download_url) || row.signing_cert_sha256.toLowerCase() !== EXPECTED_RELEASE_CERT_SHA2562) {
      return fallback;
    }
    return {
      ...fallback,
      versionName: row.version_name,
      versionCode: Number(row.version_code),
      minSupportedVersionCode: Number(row.min_supported_version_code),
      fileName: row.file_name,
      downloadUrl: row.download_url,
      releasePageUrl: row.release_page_url,
      checksumsUrl: row.checksums_url,
      sha256: row.sha256.toUpperCase(),
      signingCertSha256: row.signing_cert_sha256.toLowerCase(),
      sizeBytes: Number(row.size_bytes),
      sizeLabel: row.size_label,
      mandatory: Boolean(row.is_mandatory),
      publishedAt: row.published_at.slice(0, 10),
      releaseNotes: Array.isArray(row.release_notes) ? row.release_notes : fallback.releaseNotes
    };
  } catch {
    return fallback;
  }
}
async function invalidateOtaCheckCaches() {
  await withRedisGuard(async (client) => {
    const keys = await client.keys("attendify:ota:check:*");
    if (keys.length > 0) {
      await client.del(...keys);
    }
    return keys.length;
  }, 2);
}
async function handleAppReleaseRoute(subPath, req, res) {
  const urlObj = new URL(req.url || "/", "http://localhost");
  const db = getServerDb();
  if (subPath === "/android-release" && req.method === "GET") {
    if (!res.headersSent) {
      res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300");
    }
    const manifest = await getEffectiveApkRelease();
    sendJson(res, 200, { ...manifest });
    return true;
  }
  if (subPath === "/ota/check" && req.method === "GET") {
    const rawChannel = (urlObj.searchParams.get("channel") ?? "production").trim().toLowerCase();
    if (rawChannel !== "staging" && rawChannel !== "production") {
      sendJson(res, 400, { error: "Invalid OTA channel. Allowed values: staging, production." });
      return true;
    }
    const channel = rawChannel;
    const appVersionCode = Math.max(
      1,
      Number.parseInt(urlObj.searchParams.get("appVersionCode") ?? "1", 10) || 1
    );
    const currentOtaCode = Math.max(
      0,
      Number.parseInt(urlObj.searchParams.get("otaVersionCode") ?? "0", 10) || 0
    );
    const deviceId = (urlObj.searchParams.get("deviceId") ?? "").trim().slice(0, 120);
    const cacheKey = `attendify:ota:check:${channel}:app:${appVersionCode}`;
    const cachedRes = await withRedisGuard(async (client) => {
      return await client.get(cacheKey);
    }, 1);
    let resolvedPayload = cachedRes.ok ? cachedRes.value : null;
    if (!resolvedPayload) {
      const [otaRes, disabledRes, apkRelease] = await Promise.all([
        db.from("android_ota_releases").select("*").eq("channel", channel).eq("status", "published").lte("min_native_version_code", appVersionCode).order("bundle_version_code", { ascending: false }).limit(10),
        db.from("android_ota_releases").select("bundle_version_code").eq("channel", channel).in("status", ["disabled", "rolled_back"]),
        getEffectiveApkRelease()
      ]);
      const rows = otaRes.data ?? [];
      const compatibleLatest = rows.find((r) => {
        const withinMax = r.max_native_version_code === null || Number(r.max_native_version_code) >= appVersionCode;
        return withinMax && isAllowedOtaBundleUrl(r.bundle_url, r.channel) && verifyOtaBundleSignature(
          {
            channel: r.channel,
            bundleVersionCode: Number(r.bundle_version_code),
            bundleVersion: r.bundle_version,
            minNativeVersionCode: Number(r.min_native_version_code),
            maxNativeVersionCode: r.max_native_version_code === null ? null : Number(r.max_native_version_code),
            requiredPlugins: Array.isArray(r.required_plugins) ? r.required_plugins : [],
            sha256: r.sha256
          },
          r.ecdsa_signature
        );
      });
      const disabledBundleCodes = (disabledRes.data ?? []).map((r) => Number(r.bundle_version_code)).filter((n) => Number.isFinite(n) && n >= 1);
      resolvedPayload = {
        otaUpdate: compatibleLatest ? {
          id: compatibleLatest.id,
          channel: compatibleLatest.channel,
          bundleVersion: compatibleLatest.bundle_version,
          bundleVersionCode: Number(compatibleLatest.bundle_version_code),
          minNativeVersionCode: Number(compatibleLatest.min_native_version_code),
          maxNativeVersionCode: compatibleLatest.max_native_version_code === null ? null : Number(compatibleLatest.max_native_version_code),
          requiredPlugins: Array.isArray(compatibleLatest.required_plugins) ? compatibleLatest.required_plugins : [],
          bundleUrl: compatibleLatest.bundle_url,
          sha256: compatibleLatest.sha256.toLowerCase(),
          ecdsaSignature: compatibleLatest.ecdsa_signature,
          sizeBytes: Number(compatibleLatest.size_bytes),
          releaseNotes: compatibleLatest.release_notes,
          isMandatory: Boolean(compatibleLatest.is_mandatory),
          rolloutPercent: Number(compatibleLatest.rollout_percent ?? 100),
          publishedAt: compatibleLatest.published_at ?? compatibleLatest.created_at
        } : null,
        disabledBundleCodes,
        apkRelease
      };
      await withRedisGuard(async (client) => {
        await client.set(cacheKey, resolvedPayload, { ex: 30 });
        return true;
      }, 1);
    }
    const latestOtaCode = Number(
      resolvedPayload.otaUpdate?.bundleVersionCode ?? 0
    );
    const latestOtaId = String(resolvedPayload.otaUpdate?.id ?? "");
    const latestRolloutPct = Number(
      resolvedPayload.otaUpdate?.rolloutPercent ?? 100
    );
    const inRolloutCohort = latestRolloutPct >= 100 || !deviceId || computeRolloutBucket(deviceId, latestOtaId) < latestRolloutPct;
    const shouldOfferOta = resolvedPayload.otaUpdate !== null && latestOtaCode > currentOtaCode && inRolloutCohort && !resolvedPayload.disabledBundleCodes.includes(latestOtaCode);
    if (!res.headersSent) {
      res.setHeader("Cache-Control", "no-store, max-age=0");
    }
    sendJson(res, 200, {
      channel,
      checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
      signingPublicKeySpki: PINNED_OTA_PUBLIC_KEY_SPKI_B64,
      otaUpdate: shouldOfferOta ? resolvedPayload.otaUpdate : null,
      currentOtaDisabled: currentOtaCode > 0 && resolvedPayload.disabledBundleCodes.includes(currentOtaCode),
      disabledBundleCodes: resolvedPayload.disabledBundleCodes,
      apkRelease: resolvedPayload.apkRelease,
      apkUpdateAvailable: resolvedPayload.apkRelease.versionCode > appVersionCode,
      apkUpdateMandatory: appVersionCode < resolvedPayload.apkRelease.minSupportedVersionCode
    });
    return true;
  }
  if (subPath === "/ota/telemetry" && req.method === "POST") {
    const ipHash = getIpHash(req);
    const rl = await consumeRateLimit(`ota_telemetry:${ipHash}`, 60, 60, 60);
    if (!rl.allowed) {
      sendJson(res, 429, { error: "Rate limit exceeded for OTA telemetry." });
      return true;
    }
    const body = await readJsonBody(req);
    const allowedEvents = /* @__PURE__ */ new Set([
      "checked",
      "downloaded",
      "verified",
      "staged",
      "activated",
      "confirmed",
      "rolled_back",
      "rejected"
    ]);
    const channel = body.channel === "staging" ? "staging" : body.channel === "production" ? "production" : null;
    if (!channel || typeof body.eventType !== "string" || !allowedEvents.has(body.eventType)) {
      sendJson(res, 400, { error: "Invalid OTA telemetry payload." });
      return true;
    }
    const session = await getSessionFromRequest(req);
    const { error } = await db.from("android_ota_device_events").insert({
      profile_id: session?.userId ?? null,
      device_id: String(body.deviceId ?? "unknown-device").slice(0, 120),
      channel,
      app_version_code: Math.max(1, Number(body.appVersionCode) || 1),
      from_bundle_code: Math.max(0, Number(body.fromBundleCode) || 0),
      target_bundle_version: String(body.targetBundleVersion ?? "bundled").slice(0, 64),
      target_bundle_code: Math.max(0, Number(body.targetBundleCode) || 0),
      event_type: body.eventType,
      details: body.details ? String(body.details).slice(0, 320) : null
    });
    if (error) {
      sendJson(res, 500, { error: "Unable to store OTA telemetry event." });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (subPath === "/admin/releases" && req.method === "GET") {
    const session = await requireVerifiedAdminForRelease(req, res, false);
    if (!session) return true;
    const [otaRes, apkRes, eventsRes, effectiveApk] = await Promise.all([
      db.from("android_ota_releases").select("*").order("created_at", { ascending: false }).limit(50),
      db.from("android_apk_releases").select("*").order("version_code", { ascending: false }).limit(20),
      db.from("android_ota_device_events").select("*").order("created_at", { ascending: false }).limit(80),
      getEffectiveApkRelease()
    ]);
    const events = eventsRes.data ?? [];
    const summary = {
      confirmed: events.filter((e) => e.event_type === "confirmed").length,
      rolledBack: events.filter((e) => e.event_type === "rolled_back").length,
      rejected: events.filter((e) => e.event_type === "rejected").length,
      staged: events.filter((e) => e.event_type === "staged").length
    };
    sendJson(res, 200, {
      otaReleases: otaRes.data ?? [],
      apkReleases: apkRes.data ?? [],
      effectiveApk,
      deviceEvents: eventsRes.data ?? [],
      summary,
      signingPublicKeySpki: PINNED_OTA_PUBLIC_KEY_SPKI_B64
    });
    return true;
  }
  if (subPath === "/admin/ota-releases" && req.method === "POST") {
    const session = await requireVerifiedAdminForRelease(req, res, true);
    if (!session) return true;
    const body = await readJsonBody(req);
    const channel = body.channel === "staging" || body.channel === "production" ? body.channel : null;
    const bundleVersion = String(body.bundleVersion ?? "").trim();
    const bundleVersionCode = Number(body.bundleVersionCode);
    const minNativeVersionCode = Number(body.minNativeVersionCode ?? 1);
    const maxNativeVersionCode = body.maxNativeVersionCode === null || body.maxNativeVersionCode === void 0 || body.maxNativeVersionCode === 0 ? null : Number(body.maxNativeVersionCode);
    const requiredPlugins = Array.isArray(body.requiredPlugins) ? body.requiredPlugins.map((p) => String(p).trim()).filter(Boolean) : [];
    const bundleUrl = String(body.bundleUrl ?? "").trim();
    const sha256 = String(body.sha256 ?? "").trim().toLowerCase();
    const ecdsaSignature = String(body.ecdsaSignature ?? "").trim();
    const sizeBytes = Number(body.sizeBytes);
    const rawRollout = Number(body.rolloutPercent ?? 100);
    const rolloutPercent = Number.isFinite(rawRollout) ? Math.min(100, Math.max(1, Math.round(rawRollout))) : 100;
    if (!channel || !bundleVersion || !Number.isInteger(bundleVersionCode) || bundleVersionCode < 1 || !Number.isInteger(minNativeVersionCode) || minNativeVersionCode < 1 || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      sendJson(res, 400, { error: "Invalid OTA bundle version, native compatibility, or size fields." });
      return true;
    }
    if (!isAllowedOtaBundleUrl(bundleUrl, channel)) {
      sendJson(res, 400, {
        error: "OTA bundle URL must start with an allowed Attendify HTTPS release origin for this channel."
      });
      return true;
    }
    if (!/^[a-f0-9]{64}$/.test(sha256) || !ecdsaSignature) {
      sendJson(res, 400, { error: "Valid 64-char SHA-256 checksum and ECDSA P-256 signature are required." });
      return true;
    }
    const sigValid = verifyOtaBundleSignature(
      {
        channel,
        bundleVersionCode,
        bundleVersion,
        minNativeVersionCode,
        maxNativeVersionCode,
        requiredPlugins,
        sha256
      },
      ecdsaSignature
    );
    if (!sigValid) {
      await logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: "ota_signature_rejected",
        severity: "high",
        targetResource: `android_ota_releases:${channel}:v${bundleVersionCode}`,
        ipHash: getIpHash(req),
        userAgent: getUserAgentLabel(req),
        aalLevel: session.aalLevel,
        metadata: { channel, bundleVersion, bundleVersionCode }
      });
      sendJson(res, 400, {
        error: "ECDSA signature verification failed against Attendify OTA public key. Ensure the bundle was signed for this exact channel, version code, plugins, and SHA-256."
      });
      return true;
    }
    const { data: highestRow } = await db.from("android_ota_releases").select("bundle_version_code").eq("channel", channel).order("bundle_version_code", { ascending: false }).limit(1).maybeSingle();
    if (highestRow && Number(highestRow.bundle_version_code) >= bundleVersionCode) {
      sendJson(res, 409, {
        error: `Anti-downgrade policy: ${channel} already has bundle_version_code ${highestRow.bundle_version_code}. Increment bundleVersionCode above ${highestRow.bundle_version_code}.`
      });
      return true;
    }
    const status = body.publishImmediately ? "published" : "draft";
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const { data: inserted, error } = await db.from("android_ota_releases").insert({
      channel,
      bundle_version: bundleVersion,
      bundle_version_code: bundleVersionCode,
      min_native_version_code: minNativeVersionCode,
      max_native_version_code: maxNativeVersionCode,
      required_plugins: requiredPlugins,
      bundle_url: bundleUrl,
      sha256,
      ecdsa_signature: ecdsaSignature,
      size_bytes: sizeBytes,
      release_notes: String(body.releaseNotes ?? "").trim(),
      is_mandatory: Boolean(body.isMandatory),
      rollout_percent: rolloutPercent,
      status,
      published_by: session.userId,
      published_at: status === "published" ? nowIso : null
    }).select("*").single();
    if (error) {
      sendJson(res, 400, { error: error.message });
      return true;
    }
    await invalidateOtaCheckCaches();
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: "ota_release_registered",
      severity: "info",
      targetResource: inserted.id,
      ipHash: getIpHash(req),
      userAgent: getUserAgentLabel(req),
      aalLevel: session.aalLevel,
      metadata: { channel, bundleVersion, bundleVersionCode, status }
    });
    sendJson(res, 201, { release: inserted });
    return true;
  }
  const statusMatch = /^\/admin\/ota-releases\/([0-9a-f-]{36})\/status$/i.exec(subPath);
  if (statusMatch && req.method === "POST") {
    const session = await requireVerifiedAdminForRelease(req, res, true);
    if (!session) return true;
    const releaseId = statusMatch[1];
    const body = await readJsonBody(req);
    const action = body.action;
    if (action !== "publish" && action !== "disable" && action !== "rollback" && action !== "rollout") {
      sendJson(res, 400, { error: "Action must be publish, disable, rollback, or rollout." });
      return true;
    }
    const { data: existing } = await db.from("android_ota_releases").select("*").eq("id", releaseId).maybeSingle();
    if (!existing) {
      sendJson(res, 404, { error: "OTA release not found." });
      return true;
    }
    const row = existing;
    if (action === "publish" || action === "rollout") {
      const sigOk = verifyOtaBundleSignature(
        {
          channel: row.channel,
          bundleVersionCode: Number(row.bundle_version_code),
          bundleVersion: row.bundle_version,
          minNativeVersionCode: Number(row.min_native_version_code),
          maxNativeVersionCode: row.max_native_version_code === null ? null : Number(row.max_native_version_code),
          requiredPlugins: Array.isArray(row.required_plugins) ? row.required_plugins : [],
          sha256: row.sha256
        },
        row.ecdsa_signature
      );
      if (!sigOk) {
        sendJson(res, 400, { error: "Cannot activate release with invalid ECDSA signature." });
        return true;
      }
    }
    const nextStatus = action === "rollout" ? row.status : action === "publish" ? "published" : action === "disable" ? "disabled" : "rolled_back";
    const nextRollout = action === "rollout" && typeof body.rolloutPercent === "number" ? Math.min(100, Math.max(1, Math.round(body.rolloutPercent))) : typeof body.rolloutPercent === "number" && action === "publish" ? Math.min(100, Math.max(1, Math.round(body.rolloutPercent))) : Number(row.rollout_percent ?? 100);
    const reason = action === "publish" || action === "rollout" ? null : String(body.reason ?? "").trim() || `Administrator ${action} at ${(/* @__PURE__ */ new Date()).toISOString()}`;
    const { data: updated, error } = await db.from("android_ota_releases").update({
      status: nextStatus,
      rollout_percent: nextRollout,
      rollback_reason: reason,
      published_at: action === "publish" ? (/* @__PURE__ */ new Date()).toISOString() : row.published_at,
      published_by: session.userId,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", releaseId).select("*").single();
    if (error) {
      sendJson(res, 400, { error: error.message });
      return true;
    }
    await invalidateOtaCheckCaches();
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: `ota_release_${nextStatus}`,
      severity: action === "rollback" ? "warning" : "info",
      targetResource: releaseId,
      ipHash: getIpHash(req),
      userAgent: getUserAgentLabel(req),
      aalLevel: session.aalLevel,
      metadata: {
        channel: row.channel,
        bundleVersion: row.bundle_version,
        bundleVersionCode: row.bundle_version_code,
        reason
      }
    });
    sendJson(res, 200, { release: updated });
    return true;
  }
  if (subPath === "/admin/apk-releases" && req.method === "POST") {
    const session = await requireVerifiedAdminForRelease(req, res, true);
    if (!session) return true;
    const body = await readJsonBody(req);
    const versionName = String(body.versionName ?? "").trim();
    const versionCode = Number(body.versionCode);
    const minSupportedVersionCode = Number(body.minSupportedVersionCode ?? 1);
    const downloadUrl = String(body.downloadUrl ?? "").trim();
    const releasePageUrl = String(body.releasePageUrl ?? downloadUrl).trim();
    const checksumsUrl = String(body.checksumsUrl ?? downloadUrl).trim();
    const sha256 = String(body.sha256 ?? "").trim().toUpperCase();
    const cert = String(body.signingCertSha256 ?? EXPECTED_RELEASE_CERT_SHA2562).trim().toLowerCase();
    const sizeBytes = Number(body.sizeBytes);
    const sizeLabel = String(body.sizeLabel ?? "").trim();
    if (!versionName || !Number.isInteger(versionCode) || versionCode < 1 || !isAllowedAndroidReleaseUrl(downloadUrl) || !/^[A-F0-9]{64}$/.test(sha256) || cert !== EXPECTED_RELEASE_CERT_SHA2562 || !Number.isFinite(sizeBytes) || sizeBytes <= 0 || !sizeLabel) {
      sendJson(res, 400, {
        error: "Invalid APK release fields or signing certificate fingerprint mismatch. Official signing identity must match."
      });
      return true;
    }
    const { data: inserted, error } = await db.from("android_apk_releases").upsert(
      {
        version_name: versionName,
        version_code: versionCode,
        min_supported_version_code: Math.max(1, minSupportedVersionCode),
        file_name: String(body.fileName ?? `Attendify-v${versionName}.apk`).trim(),
        download_url: downloadUrl,
        release_page_url: isAllowedAndroidReleaseUrl(releasePageUrl) ? releasePageUrl : downloadUrl,
        checksums_url: isAllowedAndroidReleaseUrl(checksumsUrl) ? checksumsUrl : downloadUrl,
        sha256,
        signing_cert_sha256: cert,
        size_bytes: sizeBytes,
        size_label: sizeLabel,
        release_notes: Array.isArray(body.releaseNotes) ? body.releaseNotes : [],
        is_mandatory: Boolean(body.isMandatory),
        is_active: true,
        published_by: session.userId,
        published_at: (/* @__PURE__ */ new Date()).toISOString()
      },
      { onConflict: "version_code" }
    ).select("*").single();
    if (error) {
      sendJson(res, 400, { error: error.message });
      return true;
    }
    await invalidateOtaCheckCaches();
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: "apk_release_published",
      severity: "info",
      targetResource: inserted.id,
      ipHash: getIpHash(req),
      userAgent: getUserAgentLabel(req),
      aalLevel: session.aalLevel,
      metadata: { versionName, versionCode, sha256 }
    });
    sendJson(res, 201, { apkRelease: inserted });
    return true;
  }
  return false;
}

// server/router.ts
async function dispatchApiRequest(rawUrl, req, res) {
  const urlObj = new URL(rawUrl || "/", "http://localhost");
  const pathOnly = urlObj.pathname.replace(/^\/api/, "") || "/";
  const startedAt = performance.now();
  const corsAllowed = applyCorsHeaders(req, res);
  if (req.method === "OPTIONS") {
    res.statusCode = corsAllowed ? 204 : 403;
    res.end();
    return;
  }
  const correlationId = typeof req.headers["x-request-id"] === "string" && req.headers["x-request-id"].trim() ? req.headers["x-request-id"].trim().slice(0, 64) : crypto11.randomUUID();
  const originalEnd = res.end.bind(res);
  res.end = ((...args) => {
    const durationMs = Number((performance.now() - startedAt).toFixed(1));
    if (!res.headersSent) {
      res.setHeader("Server-Timing", `app;dur=${durationMs}`);
      res.setHeader("X-Response-Time-Ms", String(durationMs));
      res.setHeader("X-Request-Id", correlationId);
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
    if (!res.headersSent) {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    }
    if (!cfg.statusReport.supabaseConfigured) {
      sendJson(res, 503, {
        ok: false,
        service: "attendify-server",
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      return;
    }
    if (urlObj.searchParams.get("probe") === "1") {
      const session = await getSessionFromRequest(req);
      if (!session || session.role !== "admin" || session.profileStatus !== "active" || !await isAdminMfaSatisfied(session)) {
        sendJson(res, 403, {
          ok: false,
          error: "Administrator authentication with verified MFA is required for dependency probes."
        });
        return;
      }
      const db = getServerDb();
      const [dbCheck, redisCheck] = await Promise.all([
        db.from("institution_settings").select("id").limit(1).maybeSingle(),
        pingRedisHealth()
      ]);
      const healthy = !dbCheck.error;
      sendJson(res, healthy ? 200 : 503, {
        ok: healthy,
        service: "attendify-server",
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        databaseOk: !dbCheck.error,
        redisConnected: redisCheck.connected,
        config: cfg.statusReport
      });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      service: "attendify-server",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    return;
  }
  try {
    if (pathOnly.startsWith("/app/")) {
      const handled = await handleAppReleaseRoute(pathOnly.slice("/app".length), req, res);
      if (handled) return;
    }
    if (pathOnly === "/jobs/qstash") {
      const handled = await handleQstashCallback(req, res);
      if (handled) return;
    }
    if (pathOnly.startsWith("/presence/")) {
      const handled = await handlePresenceRoute(pathOnly.slice("/presence".length), req, res);
      if (handled) return;
    }
    if (pathOnly.startsWith("/notifications/")) {
      const handled = await handleNotificationRoute(pathOnly.slice("/notifications".length), req, res);
      if (handled) return;
    }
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
    if (pathOnly === "/documents" && getServerConfig().usesAmplify) {
      await handleDocuments(req, res);
      return;
    }
    if (pathOnly === "/db/rest") {
      const handled = await handleRestGateway(req, res);
      if (handled) return;
    }
    if (pathOnly.startsWith("/db/")) {
      const handled = await handleDataRoute(pathOnly.slice("/db".length), req, res);
      if (handled) return;
    }
    if (pathOnly === "/perf" && req.method === "GET") {
      sendJson(res, 200, { ok: true, api: getApiPerformanceSummary() });
      return;
    }
    sendJson(res, 404, { error: "API endpoint not found." });
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.status >= 500) {
        captureServerException(err, { route: pathOnly, method: req.method, status: err.status, correlationId });
      }
      sendJson(res, err.status, { error: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : "Internal server error";
    const errName = err instanceof Error ? err.name : "";
    console.error("[attendify-api-error]", correlationId, pathOnly, msg);
    captureServerException(err, { route: pathOnly, method: req.method, status: 500, correlationId });
    if (msg.includes("Server database credentials are not configured")) {
      const cfg = getServerConfig();
      sendJson(res, 503, {
        error: `Server environment configuration incomplete (SUPABASE_URL=${cfg.statusReport.hasSupabaseUrl ? "set" : "MISSING"}, SUPABASE_SECRET_KEY=${cfg.statusReport.hasSupabaseSecretKey ? "set" : "MISSING"}). If you just added them in Vercel, click Deployments -> Redeploy so Vercel injects the new variables.`
      });
      return;
    }
    if (errName === "AbortError" || errName === "TimeoutError" || /timed out|timeout/i.test(msg)) {
      sendJson(res, 504, { error: "Upstream database request timed out. Please retry.", correlationId });
      return;
    }
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(msg)) {
      sendJson(res, 503, { error: "Database connection temporarily unavailable. Please retry shortly.", correlationId });
      return;
    }
    sendJson(res, 500, { error: msg.includes("JSON") ? "Invalid request payload." : "Unexpected server error.", correlationId });
  }
}

// server/vercelEntry.ts
var config = {
  api: {
    bodyParser: false
  }
};
async function handler(req, res) {
  const qPath = Array.isArray(req.query?.__path) ? req.query.__path[0] : req.query?.__path;
  const incomingUrl = new URL(req.url || "/api", "http://localhost");
  if (typeof qPath === "string" && qPath.startsWith("/api")) {
    incomingUrl.pathname = qPath;
    incomingUrl.searchParams.delete("__path");
  }
  const normalizedUrl = `${incomingUrl.pathname}${incomingUrl.search}`;
  await runWithRequestScope(async () => {
    await dispatchApiRequest(normalizedUrl, req, res);
    const vercelCtxSym = Symbol.for("@vercel/request-context");
    const ctxStore = globalThis[vercelCtxSym];
    const hasWaitUntil = typeof ctxStore?.get?.()?.waitUntil === "function";
    if (!hasWaitUntil) {
      await flushBackgroundTasks({ timeoutMs: 2500 });
    }
  });
}
export {
  config,
  handler as default
};
