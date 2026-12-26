import crypto from 'node:crypto';

export const PINNED_OTA_PUBLIC_KEY_SPKI_B64 =
  'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAER+rW+b2rDPYBAETAeFR8FQVJYdXLfV512dLHG21Q0yVo/K/kdtkfPxYk5fElTRayyj6VAhZ3EnkLuSUPy7/8NA==';

export const COMPILED_CAPACITOR_PLUGINS = [
  'App',
  'Browser',
  'Geolocation',
  'Haptics',
  'Network',
  'PushNotifications',
  'SplashScreen',
  'StatusBar',
  'BarcodeScanner',
  'AttendifySecurity',
  'AttendifyLocation',
  'AttendifyOta',
] as const;

export const ALLOWED_OTA_URL_PREFIXES = [
  'https://attendify.amplify.app/',
  'https://github.com/ppdamravati/attendify/releases/',
  'https://attendify-olive-eta.vercel.app/',
];

export const ALLOWED_STAGING_OTA_URL_PREFIXES = [
  ...ALLOWED_OTA_URL_PREFIXES,
  'https://attendify-staging-ppdamravati-8475.vercel.app/',
];

export type OtaChannel = 'staging' | 'production';

export interface OtaCanonicalPayloadInput {
  channel: OtaChannel;
  bundleVersionCode: number;
  bundleVersion: string;
  minNativeVersionCode: number;
  maxNativeVersionCode: number | null;
  requiredPlugins: string[];
  sha256: string;
}

export function buildOtaCanonicalSigningMessage(input: OtaCanonicalPayloadInput): string {
  const normalizedPlugins = [...new Set(input.requiredPlugins.map((p) => p.trim()).filter(Boolean))].sort();
  return [
    'attendify-ota-v1',
    input.channel,
    String(input.bundleVersionCode),
    input.bundleVersion.trim(),
    String(input.minNativeVersionCode),
    String(input.maxNativeVersionCode ?? 0),
    normalizedPlugins.join(','),
    input.sha256.trim().toLowerCase(),
  ].join('|');
}

export function verifyOtaBundleSignature(
  input: OtaCanonicalPayloadInput,
  signatureBase64: string,
  publicKeySpkiBase64: string = PINNED_OTA_PUBLIC_KEY_SPKI_B64
): boolean {
  try {
    if (!/^[a-fA-F0-9]{64}$/.test(input.sha256.trim())) {
      return false;
    }
    const der = Buffer.from(publicKeySpkiBase64.trim(), 'base64');
    const pubKey = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    const message = Buffer.from(buildOtaCanonicalSigningMessage(input), 'utf8');
    const signature = Buffer.from(signatureBase64.trim(), 'base64');
    return crypto.verify('sha256', message, pubKey, signature);
  } catch {
    return false;
  }
}

export function signOtaCanonicalPayload(
  input: OtaCanonicalPayloadInput,
  privateKeyPem: string
): string {
  const message = Buffer.from(buildOtaCanonicalSigningMessage(input), 'utf8');
  return crypto.sign('sha256', message, privateKeyPem).toString('base64');
}

export function isAllowedOtaBundleUrl(url: string, channel: OtaChannel = 'production'): boolean {
  const trimmed = url.trim();
  const prefixes = channel === 'staging' ? ALLOWED_STAGING_OTA_URL_PREFIXES : ALLOWED_OTA_URL_PREFIXES;
  return prefixes.some((prefix) => trimmed.startsWith(prefix));
}

export function computeRolloutBucket(deviceId: string, releaseId: string): number {
  const hex = crypto.createHash('sha256').update(`${deviceId}:${releaseId}`).digest('hex');
  return Number.parseInt(hex.slice(0, 8), 16) % 100;
}
