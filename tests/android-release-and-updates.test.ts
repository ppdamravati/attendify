import { describe, expect, it } from 'vitest';
import { buildAndroidReleaseManifest, isAllowedAndroidReleaseUrl } from '../server/services/androidRelease';
import {
  EXPECTED_RELEASE_SIGNING_CERT_SHA256,
  getFallbackAndroidRelease,
  isAndroidUpdateAvailable,
} from '../src/lib/appUpdates';

describe('Attendify Android Release Distribution & Secure Self-Updater', () => {
  it('returns valid default Android release metadata pinned to official GitHub Releases and signing cert', () => {
    const manifest = buildAndroidReleaseManifest({});
    expect(manifest.packageId).toBe('com.attendify.app');
    expect(manifest.versionName).toBe('1.0.0');
    expect(manifest.versionCode).toBe(1);
    expect(manifest.signingCertSha256).toBe(EXPECTED_RELEASE_SIGNING_CERT_SHA256);
    expect(isAllowedAndroidReleaseUrl(manifest.downloadUrl)).toBe(true);
    expect(manifest.downloadUrl).toMatch(/^https:\/\/github\.com\/ppdamravati\/attendify\/releases\//);
  });

  it('rejects untrusted third-party download URL overrides on backend manifest builder', () => {
    const manifest = buildAndroidReleaseManifest({
      ANDROID_RELEASE_VERSION_NAME: '1.0.1',
      ANDROID_RELEASE_VERSION_CODE: '2',
      ANDROID_RELEASE_DOWNLOAD_URL: 'https://evil.example.com/malicious.apk',
    });
    expect(manifest.versionName).toBe('1.0.1');
    expect(manifest.versionCode).toBe(2);
    expect(manifest.downloadUrl).toBe(getFallbackAndroidRelease().downloadUrl);
  });

  it('detects legitimate newer versions only when URL and signing cert identity match', () => {
    const installed = { versionName: '1.0.0', versionCode: 1, packageId: 'com.attendify.app' };
    const latestSame = getFallbackAndroidRelease();
    expect(isAndroidUpdateAvailable(installed, latestSame)).toBe(false);

    const validUpdate = {
      ...latestSame,
      versionName: '1.0.1',
      versionCode: 2,
      downloadUrl: 'https://github.com/ppdamravati/attendify/releases/download/v1.0.1/Attendify-v1.0.1.apk',
    };
    expect(isAndroidUpdateAvailable(installed, validUpdate)).toBe(true);

    const spoofedCert = { ...validUpdate, signingCertSha256: '00'.repeat(32) };
    expect(isAndroidUpdateAvailable(installed, spoofedCert)).toBe(false);

    const spoofedHost = { ...validUpdate, downloadUrl: 'http://github.com/ppdamravati/attendify/releases/evil.apk' };
    expect(isAndroidUpdateAvailable(installed, spoofedHost)).toBe(false);
  });
});
