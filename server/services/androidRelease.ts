import defaultRelease from '../../src/config/androidRelease.json';

const EXPECTED_RELEASE_CERT_SHA256 =
  '86228ff8e2f4f17c7c95cb9e7b382129bb964a156a47e5a0fdb81ffdc0f18556';

const ALLOWED_DOWNLOAD_PREFIXES = [
  'https://github.com/ppdamravati/attendify/releases/',
  'https://attendify-olive-eta.vercel.app/',
];

export type AndroidReleaseManifest = {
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
};

export function isAllowedAndroidReleaseUrl(url: string): boolean {
  const trimmed = url.trim();
  return ALLOWED_DOWNLOAD_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export function buildAndroidReleaseManifest(
  env: Record<string, string | undefined> = process.env
): AndroidReleaseManifest {
  const base = defaultRelease as AndroidReleaseManifest;

  const versionName = env.ANDROID_RELEASE_VERSION_NAME?.trim() || base.versionName;
  const parsedCode = Number.parseInt(env.ANDROID_RELEASE_VERSION_CODE?.trim() || '', 10);
  const versionCode = Number.isFinite(parsedCode) && parsedCode >= base.versionCode ? parsedCode : base.versionCode;

  const parsedMinCode = Number.parseInt(env.ANDROID_RELEASE_MIN_SUPPORTED_CODE?.trim() || '', 10);
  const minSupportedVersionCode =
    Number.isFinite(parsedMinCode) && parsedMinCode >= 1 ? parsedMinCode : base.minSupportedVersionCode;

  const envDownloadUrl = env.ANDROID_RELEASE_DOWNLOAD_URL?.trim() || '';
  const downloadUrl =
    envDownloadUrl && isAllowedAndroidReleaseUrl(envDownloadUrl) ? envDownloadUrl : base.downloadUrl;

  const envReleasePageUrl = env.ANDROID_RELEASE_RELEASE_PAGE_URL?.trim() || '';
  const releasePageUrl =
    envReleasePageUrl && isAllowedAndroidReleaseUrl(envReleasePageUrl)
      ? envReleasePageUrl
      : base.releasePageUrl;

  const envChecksumsUrl = env.ANDROID_RELEASE_CHECKSUMS_URL?.trim() || '';
  const checksumsUrl =
    envChecksumsUrl && isAllowedAndroidReleaseUrl(envChecksumsUrl)
      ? envChecksumsUrl
      : base.checksumsUrl;

  const parsedSizeBytes = Number.parseInt(env.ANDROID_RELEASE_SIZE_BYTES?.trim() || '', 10);
  const sizeBytes =
    Number.isFinite(parsedSizeBytes) && parsedSizeBytes > 0 ? parsedSizeBytes : base.sizeBytes;
  const sizeLabel = env.ANDROID_RELEASE_SIZE_LABEL?.trim() || base.sizeLabel;

  const envSha = env.ANDROID_RELEASE_SHA256?.trim().toUpperCase() || '';
  const sha256 = /^[A-F0-9]{64}$/.test(envSha) ? envSha : base.sha256;

  let releaseNotes = base.releaseNotes;
  if (env.ANDROID_RELEASE_NOTES_JSON?.trim()) {
    try {
      const parsed = JSON.parse(env.ANDROID_RELEASE_NOTES_JSON);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
        releaseNotes = parsed;
      }
    } catch {
      // Preserve bundled notes if JSON override is invalid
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
    mandatory: env.ANDROID_RELEASE_MANDATORY === 'true' ? true : base.mandatory,
    releaseNotes,
  };
}
