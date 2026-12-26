import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let envLoaded = false;
let amplifyTransport: { url: string; client: SupabaseClient; request: typeof fetch } | undefined;

// Installed only by the AWS server entry, before the first request.
export function useAmplifyDatabase(url: string, client: SupabaseClient, request: typeof fetch) {
  if (cachedServerConfig) throw new Error('Database configured after server startup');
  amplifyTransport = { url, client, request };
}

export function requestDatabase(url: string, options: RequestInit) {
  if (!amplifyTransport) return fetch(url, options);
  const target = new URL(url);
  if (target.origin !== amplifyTransport.url || !target.pathname.startsWith('/rest/v1/')) {
    throw new Error('Invalid database destination');
  }
  target.pathname = target.pathname.replace(/^\/rest\/v1\//, '/rest/');
  const headers = new Headers(options.headers);
  headers.delete('apikey');
  return amplifyTransport.request(target.href, { ...options, headers, redirect: 'error' });
}
let cachedServerConfig: ReturnType<typeof computeServerConfig> | null = null;

export function ensureServerEnvLoaded(): void {
  if (envLoaded) return;
  envLoaded = true;
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, quiet: true } as dotenv.DotenvConfigOptions & { quiet?: boolean });
  }
}

function hkdfFallback(domain: string): Buffer {
  const rootKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    'dev-ephemeral-attendify-key-not-for-production';
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(rootKey), Buffer.from('attendify-5.0'), Buffer.from(domain), 32));
}

function computeServerConfig() {
  ensureServerEnvLoaded();
  const supabaseUrl = amplifyTransport?.url ?? (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();
  const supabaseSecretKey = amplifyTransport ? 'aws-iam' : (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ''
  ).trim();
  const supabaseAnonKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  const brevoApiKey = (process.env.BREVO_API_KEY || '').trim();
  const brevoSenderEmail = (process.env.BREVO_SENDER_EMAIL || '').trim();
  const brevoSenderName = (process.env.BREVO_SENDER_NAME || 'Attendify').trim();
  const fallbackVercelUrl = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL.replace(/^https?:\/\//i, '')}`
    : '';
  const appUrl = (process.env.APP_URL || process.env.APP_PUBLIC_URL || fallbackVercelUrl || 'http://localhost:5173')
    .trim()
    .replace(/\/$/, '');
  const turnstileSecretKey = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  const upstashRedisUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const upstashRedisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  const qstashUrl = (process.env.QSTASH_URL || 'https://qstash.upstash.io').trim().replace(/\/$/, '');
  const qstashToken = (process.env.QSTASH_TOKEN || '').trim();
  const qstashCurrentSigningKey = (process.env.QSTASH_CURRENT_SIGNING_KEY || '').trim();
  const qstashNextSigningKey = (process.env.QSTASH_NEXT_SIGNING_KEY || '').trim();
  const firebaseProjectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const firebaseClientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const rawFbKey = (process.env.FIREBASE_PRIVATE_KEY || '').trim();
  const firebasePrivateKey = rawFbKey.replace(/^["']|["']$/g, '').replace(/\\n/g, '\n');
  const sentryDsn = (process.env.SENTRY_DSN || '').trim();
  const betterstackHeartbeatUrl = (process.env.BETTERSTACK_HEARTBEAT_URL || '').trim();

  const otpHmacSecret = process.env.OTP_HMAC_SECRET?.trim()
    ? Buffer.from(process.env.OTP_HMAC_SECRET.trim(), 'utf8')
    : hkdfFallback('otp-hmac-v1');
  const sessionSecret = process.env.SESSION_SECRET?.trim()
    ? Buffer.from(process.env.SESSION_SECRET.trim(), 'utf8')
    : hkdfFallback('session-hmac-v1');
  const qrSigningSecret = process.env.QR_SIGNING_SECRET?.trim()
    ? Buffer.from(process.env.QR_SIGNING_SECRET.trim(), 'utf8')
    : hkdfFallback('presence-guard-qr-v1');
  const disablePresenceGuard = process.env.DISABLE_PRESENCE_GUARD === 'true';
  const mfaEncryptionKey = process.env.MFA_ENCRYPTION_KEY?.trim()
    ? crypto.createHash('sha256').update(process.env.MFA_ENCRYPTION_KEY.trim()).digest()
    : hkdfFallback('mfa-aes256-v1');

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
      fcmConfigured: Boolean(firebaseProjectId && firebaseClientEmail && (firebasePrivateKey.includes('BEGIN PRIVATE KEY') || (amplifyTransport && process.env.FCM_WRAP_KEY))),
      sentryConfigured: Boolean(sentryDsn),
      betterstackConfigured: Boolean(betterstackHeartbeatUrl),
      explicitOtpSecret: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
      explicitSessionSecret: Boolean(process.env.SESSION_SECRET?.trim()),
      explicitQrSecret: Boolean(process.env.QR_SIGNING_SECRET?.trim()),
      explicitMfaKey: Boolean(process.env.MFA_ENCRYPTION_KEY?.trim()),
      presenceGuardEnabled: !disablePresenceGuard,
    },
  };
}

export function getServerConfig() {
  if (!cachedServerConfig) {
    cachedServerConfig = computeServerConfig();
  }
  return cachedServerConfig;
}

let cachedAdminDb: SupabaseClient | null = null;
let cachedSettingsRow: { data: Record<string, unknown> | null; fetchedAt: number } | null = null;
const SETTINGS_CACHE_TTL_MS = 30_000;

export function getServerDb(): SupabaseClient {
  if (amplifyTransport) return amplifyTransport.client;
  const cfg = getServerConfig();
  if (!cfg.supabaseUrl || !cfg.supabaseSecretKey) {
    throw new Error('Server database credentials are not configured');
  }
  if (!cachedAdminDb) {
    cachedAdminDb = createClient(cfg.supabaseUrl, cfg.supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedAdminDb;
}

export async function getCachedInstitutionSettings(): Promise<Record<string, unknown> | null> {
  const now = Date.now();
  if (cachedSettingsRow && now - cachedSettingsRow.fetchedAt < SETTINGS_CACHE_TTL_MS) {
    return cachedSettingsRow.data;
  }
  const db = getServerDb();
  const { data } = await db.from('institution_settings').select('*').limit(1).maybeSingle();
  cachedSettingsRow = { data: (data as Record<string, unknown> | null) ?? null, fetchedAt: now };
  return cachedSettingsRow.data;
}

export function invalidateInstitutionSettingsCache(): void {
  cachedSettingsRow = null;
}
