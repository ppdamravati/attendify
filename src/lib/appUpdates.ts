import defaultReleaseMetadata from '../config/androidRelease.json';
import { isNativeAndroid, resolveApiUrl } from './native';

export const EXPECTED_RELEASE_SIGNING_CERT_SHA256 =
  '86228ff8e2f4f17c7c95cb9e7b382129bb964a156a47e5a0fdb81ffdc0f18556';

const ALLOWED_RELEASE_URL_PREFIXES = [
  'https://github.com/ppdamravati/attendify/releases/',
  'https://attendify.amplify.app/',
  'https://attendify-olive-eta.vercel.app/',
];

export interface AndroidReleaseInfo {
  appName: string;
  packageId: string;
  versionName: string;
  versionCode: number;
  minSupportedVersionCode: number;
  minAndroidVersion: string;
  targetAndroidVersion: string;
  fileName: string;
  downloadUrl: string;
  releasePageUrl: string;
  checksumsUrl: string;
  sizeBytes: number;
  sizeLabel: string;
  sha256: string;
  signingCertSha256: string;
  publishedAt: string;
  mandatory: boolean;
  releaseNotes: string[];
}

export interface InstalledAndroidAppInfo {
  versionName: string;
  versionCode: number;
  packageId: string;
}

export function getFallbackAndroidRelease(): AndroidReleaseInfo {
  return defaultReleaseMetadata as AndroidReleaseInfo;
}

export function isTrustedReleaseUrl(url: string): boolean {
  const normalized = url.trim();
  return ALLOWED_RELEASE_URL_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function isAndroidUpdateAvailable(
  installed: InstalledAndroidAppInfo,
  latest: AndroidReleaseInfo
): boolean {
  if (!isTrustedReleaseUrl(latest.downloadUrl)) {
    return false;
  }
  if (
    latest.signingCertSha256.toLowerCase() !== EXPECTED_RELEASE_SIGNING_CERT_SHA256
  ) {
    return false;
  }
  if (latest.versionCode > installed.versionCode) {
    return true;
  }
  if (latest.versionCode === installed.versionCode) {
    return compareVersions(latest.versionName, installed.versionName) > 0;
  }
  return false;
}

export async function fetchLatestAndroidRelease(): Promise<AndroidReleaseInfo> {
  const fallback = getFallbackAndroidRelease();
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3000) : undefined;
    const res = await fetch(resolveApiUrl('/api/app/android-release'), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (timer) clearTimeout(timer);
    if (!res.ok) {
      return fallback;
    }
    const payload = (await res.json()) as Partial<AndroidReleaseInfo>;
    if (
      !payload ||
      typeof payload.versionName !== 'string' ||
      typeof payload.versionCode !== 'number' ||
      typeof payload.downloadUrl !== 'string' ||
      !isTrustedReleaseUrl(payload.downloadUrl) ||
      typeof payload.signingCertSha256 !== 'string' ||
      payload.signingCertSha256.toLowerCase() !== EXPECTED_RELEASE_SIGNING_CERT_SHA256
    ) {
      return fallback;
    }
    return {
      ...fallback,
      ...payload,
      releaseNotes: Array.isArray(payload.releaseNotes) ? payload.releaseNotes : fallback.releaseNotes,
    };
  } catch {
    return fallback;
  }
}

export async function getInstalledAndroidAppInfo(): Promise<InstalledAndroidAppInfo> {
  const fallback = getFallbackAndroidRelease();
  if (!isNativeAndroid()) {
    return {
      versionName: fallback.versionName,
      versionCode: fallback.versionCode,
      packageId: fallback.packageId,
    };
  }
  try {
    const { App } = await import('@capacitor/app');
    const info = await App.getInfo();
    return {
      versionName: info.version || fallback.versionName,
      versionCode: Number.parseInt(info.build, 10) || fallback.versionCode,
      packageId: info.id || fallback.packageId,
    };
  } catch {
    return {
      versionName: fallback.versionName,
      versionCode: fallback.versionCode,
      packageId: fallback.packageId,
    };
  }
}

export async function openVerifiedApkDownload(release: AndroidReleaseInfo): Promise<boolean> {
  if (!isTrustedReleaseUrl(release.downloadUrl)) {
    return false;
  }
  if (release.signingCertSha256.toLowerCase() !== EXPECTED_RELEASE_SIGNING_CERT_SHA256) {
    return false;
  }
  if (isNativeAndroid()) {
    try {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url: release.downloadUrl });
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof window !== 'undefined') {
    window.open(release.downloadUrl, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}
