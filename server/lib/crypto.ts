import crypto from 'node:crypto';
import { argon2idAsync } from '@noble/hashes/argon2.js';
import * as OTPAuth from 'otpauth';
import { getServerConfig } from './env';

// Concurrency semaphore protecting server RAM/CPU against Argon2id flooding
const MAX_CONCURRENT_ARGON2 = 4;
let activeHashes = 0;
const waitQueue: Array<() => void> = [];

async function withArgon2Slot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeHashes >= MAX_CONCURRENT_ARGON2) {
    if (waitQueue.length > 24) {
      throw new Error('Password hashing capacity busy; please retry in a moment.');
    }
    await new Promise<void>((resolve) => waitQueue.push(resolve));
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

export const ARGON2ID_PARAMS = {
  m: 19456, // 19 MiB
  t: 2,     // 2 iterations
  p: 1,     // 1 lane
  dkLen: 32,
};

export async function hashPasswordArgon2id(password: string): Promise<string> {
  if (password.length < 12 || password.length > 128) {
    throw new Error('Password must be between 12 and 128 characters.');
  }

  return withArgon2Slot(async () => {
    const saltBuf = crypto.randomBytes(16);
    const salt = new Uint8Array(saltBuf.buffer, saltBuf.byteOffset, saltBuf.byteLength);
    // Pass UTF-8 string directly + genuine Uint8Array copy to avoid cross-realm Buffer checks
    const safeSalt = Uint8Array.from(salt);
    const safePwd = new TextEncoder().encode(password);
    const derived = await argon2idAsync(safePwd, safeSalt, ARGON2ID_PARAMS);
    const saltB64 = saltBuf.toString('base64').replace(/=+$/, '');
    const hashB64 = Buffer.from(derived).toString('base64').replace(/=+$/, '');
    return `$argon2id$v=19$m=${ARGON2ID_PARAMS.m},t=${ARGON2ID_PARAMS.t},p=${ARGON2ID_PARAMS.p}$${saltB64}$${hashB64}`;
  });
}

export async function verifyPasswordArgon2id(password: string, phcHash: string): Promise<boolean> {
  if (!password || !phcHash.startsWith('$argon2id$')) return false;
  const parts = phcHash.split('$');
  // ['', 'argon2id', 'v=19', 'm=...,t=...,p=...', saltB64, hashB64]
  if (parts.length !== 6) return false;

  const paramMap = Object.fromEntries(
    parts[3].split(',').map((kv) => {
      const [k, v] = kv.split('=');
      return [k, Number(v)];
    })
  );

  const m = Number(paramMap.m);
  const t = Number(paramMap.t);
  const p = Number(paramMap.p);
  if (!Number.isFinite(m) || !Number.isFinite(t) || !Number.isFinite(p)) return false;

  const salt = Uint8Array.from(Buffer.from(parts[4], 'base64'));
  const expected = Buffer.from(parts[5], 'base64');

  return withArgon2Slot(async () => {
    const actual = Buffer.from(
      await argon2idAsync(new TextEncoder().encode(password), salt, { m, t, p, dkLen: expected.length })
    );
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  });
}

export function generateNumericOtp(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function computeOtpHmac(
  purpose: string,
  email: string,
  challengeId: string,
  otp: string
): string {
  const { otpHmacSecret } = getServerConfig();
  return crypto
    .createHmac('sha256', otpHmacSecret)
    .update(`${purpose}:${email.trim().toLowerCase()}:${challengeId}:${otp.trim()}`)
    .digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(rawToken: string): string {
  const { sessionSecret } = getServerConfig();
  return crypto.createHmac('sha256', sessionSecret).update(rawToken).digest('hex');
}

export function hashOpaqueSecret(rawSecret: string): string {
  const { otpHmacSecret } = getServerConfig();
  return crypto.createHmac('sha256', otpHmacSecret).update(rawSecret).digest('hex');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export function maskEmail(email: string): string {
  const parts = email.trim().split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0] ?? '*'}***@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(6, local.length - 2))}@${domain}`;
}

export function encryptMfaSecret(base32Secret: string): {
  encryptedSecret: string;
  iv: string;
  authTag: string;
} {
  const { mfaEncryptionKey } = getServerConfig();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', mfaEncryptionKey, iv);
  const enc = Buffer.concat([cipher.update(base32Secret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encryptedSecret: enc.toString('base64'),
    iv: iv.toString('base64'),
    authTag: tag.toString('base64'),
  };
}

export function decryptMfaSecret(encryptedSecret: string, iv: string, authTag: string): string {
  const { mfaEncryptionKey } = getServerConfig();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    mfaEncryptionKey,
    Buffer.from(iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(authTag, 'base64'));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(encryptedSecret, 'base64')),
    decipher.final(),
  ]);
  return dec.toString('utf8');
}

export function createTotpSetup(email: string): {
  secretBase32: string;
  otpauthUri: string;
} {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: 'Attendify',
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret,
  });
  return {
    secretBase32: secret.base32,
    otpauthUri: totp.toString(),
  };
}

export function verifyTotpCode(
  secretBase32: string,
  code: string,
  lastUsedTimestep: number | null
): { valid: boolean; timestep: number | null; replayed?: boolean } {
  const cleanCode = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) {
    return { valid: false, timestep: null };
  }

  const totp = new OTPAuth.TOTP({
    issuer: 'Attendify',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });

  const delta = totp.validate({ token: cleanCode, window: 1 });
  if (delta === null) {
    return { valid: false, timestep: null };
  }

  const currentTimestep = Math.floor(Date.now() / 1000 / 30) + delta;
  if (lastUsedTimestep !== null && currentTimestep <= lastUsedTimestep) {
    return { valid: false, timestep: currentTimestep, replayed: true };
  }

  return { valid: true, timestep: currentTimestep };
}

export function generateRecoveryCodes(count = 8): string[] {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    let raw = '';
    for (let j = 0; j < 8; j += 1) {
      raw += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}
