import type { IncomingMessage } from 'node:http';
import crypto from 'node:crypto';
import { getServerDb } from '../lib/env';
import {
  computeOtpHmac,
  constantTimeEqualHex,
  generateNumericOtp,
  generateOpaqueToken,
  hashOpaqueSecret,
  sha256Hex,
} from '../lib/crypto';
import { consumeRateLimit, getIpHash } from '../lib/http';

export type OtpPurpose =
  | 'registration'
  | 'login'
  | 'password_recovery'
  | 'email_change'
  | 'sensitive_action';

export const OTP_VALIDITY_SECONDS = 300; // 5 minutes
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;

export async function createOtpChallenge(params: {
  purpose: OtpPurpose;
  email: string;
  userId?: string | null;
  metadata?: Record<string, unknown>;
  req?: IncomingMessage;
}): Promise<{
  ok: boolean;
  challengeId?: string;
  otp?: string;
  expiresAt?: string;
  retryAfterSeconds?: number;
  error?: string;
}> {
  const email = params.email.trim().toLowerCase();
  const emailHash = sha256Hex(email);
  const ipHash = params.req ? getIpHash(params.req) : 'internal';

  // 60-second resend cooldown per account+purpose
  const cooldown = await consumeRateLimit(
    `otp_cd:${params.purpose}:${emailHash}`,
    1,
    OTP_RESEND_COOLDOWN_SECONDS,
    OTP_RESEND_COOLDOWN_SECONDS
  );
  if (!cooldown.allowed) {
    return {
      ok: false,
      retryAfterSeconds: cooldown.retryAfterSeconds,
      error: `Please wait ${cooldown.retryAfterSeconds} seconds before requesting another verification code.`,
    };
  }

  // Daily per-account OTP limit (12/day) + IP hourly limit (30/hr)
  const dailyAccountCap = await consumeRateLimit(`otp_day:${params.purpose}:${emailHash}`, 12, 86_400, 3_600);
  const ipCap = await consumeRateLimit(`otp_ip:${params.purpose}:${ipHash}`, 30, 3_600, 900);
  if (!dailyAccountCap.allowed || !ipCap.allowed) {
    return {
      ok: false,
      retryAfterSeconds: Math.max(dailyAccountCap.retryAfterSeconds, ipCap.retryAfterSeconds),
      error: 'Verification request limit reached. Please try again later.',
    };
  }

  const db = getServerDb();

  // Invalidate any previous active/unconsumed challenges for this email + purpose
  await db
    .from('otp_challenges')
    .update({ invalidated_at: new Date().toISOString() })
    .eq('email', email)
    .eq('purpose', params.purpose)
    .is('consumed_at', null)
    .is('invalidated_at', null);

  const challengeId = crypto.randomUUID();
  const otp = generateNumericOtp();
  const otpHmac = computeOtpHmac(params.purpose, email, challengeId, otp);
  const expiresAt = new Date(Date.now() + OTP_VALIDITY_SECONDS * 1000).toISOString();

  const { error } = await db.from('otp_challenges').insert({
    id: challengeId,
    purpose: params.purpose,
    user_id: params.userId ?? null,
    email,
    otp_hmac: otpHmac,
    attempts: 0,
    max_attempts: OTP_MAX_ATTEMPTS,
    expires_at: expiresAt,
    ip_hash: ipHash,
    metadata: params.metadata ?? {},
  });

  if (error) {
    return { ok: false, error: 'Unable to initialize verification challenge.' };
  }

  return { ok: true, challengeId, otp, expiresAt };
}

export async function verifyOtpChallenge(params: {
  challengeId: string;
  purpose: OtpPurpose;
  email: string;
  otp: string;
  issueAuthorization?: boolean;
}): Promise<{
  ok: boolean;
  challenge?: Record<string, unknown>;
  authorizationToken?: string;
  code?: 'INVALID_FORMAT' | 'NOT_FOUND' | 'CONSUMED' | 'INVALIDATED' | 'EXPIRED' | 'MAX_ATTEMPTS' | 'INCORRECT';
  attemptsRemaining?: number;
  error?: string;
}> {
  const codeClean = params.otp.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(codeClean)) {
    return { ok: false, code: 'INVALID_FORMAT', error: 'Enter the 6-digit numeric verification code.' };
  }

  const email = params.email.trim().toLowerCase();
  const db = getServerDb();

  const { data: challenge, error } = await db
    .from('otp_challenges')
    .select('*')
    .eq('id', params.challengeId)
    .eq('purpose', params.purpose)
    .eq('email', email)
    .maybeSingle();

  if (error || !challenge) {
    return { ok: false, code: 'NOT_FOUND', error: 'Verification challenge not found. Request a new code.' };
  }
  if (challenge.consumed_at) {
    return { ok: false, code: 'CONSUMED', error: 'This verification code has already been used.' };
  }
  if (challenge.invalidated_at) {
    return { ok: false, code: 'INVALIDATED', error: 'A newer verification code replaced this challenge.' };
  }
  if (new Date(challenge.expires_at) <= new Date()) {
    return { ok: false, code: 'EXPIRED', error: 'This verification code has expired. Request a fresh code.' };
  }
  if (challenge.attempts >= challenge.max_attempts) {
    return { ok: false, code: 'MAX_ATTEMPTS', error: 'Too many incorrect attempts. Please request a new code.' };
  }

  const expectedHmac = computeOtpHmac(params.purpose, email, params.challengeId, codeClean);
  const matches = constantTimeEqualHex(expectedHmac, challenge.otp_hmac);

  if (!matches) {
    const nextAttempts = Number(challenge.attempts) + 1;
    await db
      .from('otp_challenges')
      .update({ attempts: nextAttempts })
      .eq('id', params.challengeId)
      .is('consumed_at', null);

    const remaining = Math.max(0, Number(challenge.max_attempts) - nextAttempts);
    return {
      ok: false,
      code: remaining === 0 ? 'MAX_ATTEMPTS' : 'INCORRECT',
      attemptsRemaining: remaining,
      error:
        remaining === 0
          ? 'Maximum failed attempts reached for this code. Request a new code.'
          : `Incorrect verification code. ${remaining} attempt(s) remaining.`,
    };
  }

  // Atomic single-use consumption (concurrency protection)
  let rawAuthToken: string | undefined;
  let authTokenHash: string | null = null;
  let authExpires: string | null = null;

  if (params.issueAuthorization) {
    rawAuthToken = generateOpaqueToken(32);
    authTokenHash = hashOpaqueSecret(rawAuthToken);
    authExpires = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  }

  const { data: updated, error: updateErr } = await db
    .from('otp_challenges')
    .update({
      consumed_at: new Date().toISOString(),
      authorization_token_hash: authTokenHash,
      authorization_expires_at: authExpires,
    })
    .eq('id', params.challengeId)
    .is('consumed_at', null)
    .is('invalidated_at', null)
    .select('*')
    .maybeSingle();

  if (updateErr || !updated) {
    return { ok: false, code: 'CONSUMED', error: 'Verification code was already consumed.' };
  }

  return {
    ok: true,
    challenge: updated as Record<string, unknown>,
    authorizationToken: rawAuthToken,
  };
}

export async function consumeChallengeAuthorizationToken(params: {
  authorizationToken: string;
  purpose: OtpPurpose;
  email: string;
}): Promise<{ ok: boolean; challenge?: Record<string, unknown>; error?: string }> {
  const token = params.authorizationToken.trim();
  if (!token) {
    return { ok: false, error: 'Missing verification authorization token.' };
  }
  const db = getServerDb();
  const tokenHash = hashOpaqueSecret(token);

  const { data: challenge } = await db
    .from('otp_challenges')
    .select('*')
    .eq('authorization_token_hash', tokenHash)
    .eq('purpose', params.purpose)
    .eq('email', params.email.trim().toLowerCase())
    .maybeSingle();

  if (!challenge || !challenge.consumed_at) {
    return { ok: false, error: 'Invalid or unverified email authorization.' };
  }
  if (challenge.authorization_consumed_at) {
    return { ok: false, error: 'Authorization token has already been used.' };
  }
  if (!challenge.authorization_expires_at || new Date(challenge.authorization_expires_at) <= new Date()) {
    return { ok: false, error: 'Verification authorization expired. Verify your email again.' };
  }

  const { data: locked } = await db
    .from('otp_challenges')
    .update({ authorization_consumed_at: new Date().toISOString() })
    .eq('id', challenge.id)
    .is('authorization_consumed_at', null)
    .select('*')
    .maybeSingle();

  if (!locked) {
    return { ok: false, error: 'Authorization token already consumed.' };
  }
  return { ok: true, challenge: locked as Record<string, unknown> };
}
