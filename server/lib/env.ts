import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let envLoaded = false;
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
  const supabaseUrl = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();
  const supabaseSecretKey = (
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
  const appUrl = (process.env.APP_URL || process.env.APP_PUBLIC_URL || 'http://localhost:5173').trim().replace(/\/$/, '');
  const turnstileSecretKey = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  const upstashRedisUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const upstashRedisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();

  const otpHmacSecret = process.env.OTP_HMAC_SECRET?.trim()
    ? Buffer.from(process.env.OTP_HMAC_SECRET.trim(), 'utf8')
    : hkdfFallback('otp-hmac-v1');
  const sessionSecret = process.env.SESSION_SECRET?.trim()
    ? Buffer.from(process.env.SESSION_SECRET.trim(), 'utf8')
    : hkdfFallback('session-hmac-v1');
  const mfaEncryptionKey = process.env.MFA_ENCRYPTION_KEY?.trim()
    ? crypto.createHash('sha256').update(process.env.MFA_ENCRYPTION_KEY.trim()).digest()
    : hkdfFallback('mfa-aes256-v1');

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
      explicitMfaKey: Boolean(process.env.MFA_ENCRYPTION_KEY?.trim()),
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
