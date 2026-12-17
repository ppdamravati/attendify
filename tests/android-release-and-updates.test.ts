import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildAndroidReleaseManifest, isAllowedAndroidReleaseUrl } from '../server/services/androidRelease';
import {
  computeRolloutBucket,
  isAllowedOtaBundleUrl,
  PINNED_OTA_PUBLIC_KEY_SPKI_B64,
  signOtaCanonicalPayload,
  verifyOtaBundleSignature,
} from '../server/services/otaSigning';
import {
  EXPECTED_RELEASE_SIGNING_CERT_SHA256,
  getFallbackAndroidRelease,
  isAndroidUpdateAvailable,
} from '../src/lib/appUpdates';
import { checkNativePluginCompatibility, shouldDelayAutoOtaReload } from '../src/lib/otaUpdater';

describe('Attendify Android Release Distribution, OTA Signing & Updater', () => {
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

  it('verifies ECDSA P-256 OTA bundle signatures and blocks channel replay, tampering, and untrusted URLs', () => {
    expect(PINNED_OTA_PUBLIC_KEY_SPKI_B64.length).toBeGreaterThan(80);
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const pubB64 = Buffer.from(publicKey).toString('base64');

    const payload = {
      channel: 'staging' as const,
      bundleVersionCode: 2,
      bundleVersion: '1.0.0-ota.1',
      minNativeVersionCode: 1,
      maxNativeVersionCode: null,
      requiredPlugins: ['App', 'BarcodeScanner', 'AttendifySecurity', 'AttendifyOta'],
      sha256: 'a'.repeat(64),
    };
    const sig = signOtaCanonicalPayload(payload, privateKey);
    expect(verifyOtaBundleSignature(payload, sig, pubB64)).toBe(true);

    // Tampered SHA-256 rejected
    expect(verifyOtaBundleSignature({ ...payload, sha256: 'b'.repeat(64) }, sig, pubB64)).toBe(false);
    // Staging signature replayed onto production channel rejected
    expect(verifyOtaBundleSignature({ ...payload, channel: 'production' }, sig, pubB64)).toBe(false);
    // Downgrade bundleVersionCode alteration rejected
    expect(verifyOtaBundleSignature({ ...payload, bundleVersionCode: 1 }, sig, pubB64)).toBe(false);

    // Channel URL isolation
    expect(
      isAllowedOtaBundleUrl(
        'https://attendify-staging-ppdamravati-8475.vercel.app/ota.zip',
        'staging'
      )
    ).toBe(true);
    expect(
      isAllowedOtaBundleUrl(
        'https://attendify-staging-ppdamravati-8475.vercel.app/ota.zip',
        'production'
      )
    ).toBe(false);
  });

  it('enforces native plugin compatibility and deterministic rollout buckets', () => {
    const status = {
      appVersionCode: 1,
      compiledPlugins: ['App', 'Browser', 'BarcodeScanner', 'AttendifySecurity', 'AttendifyLocation', 'AttendifyOta'],
    };

    expect(
      checkNativePluginCompatibility(status, {
        minNativeVersionCode: 1,
        maxNativeVersionCode: null,
        requiredPlugins: ['BarcodeScanner', 'AttendifySecurity'],
      }).compatible
    ).toBe(true);

    const missingNative = checkNativePluginCompatibility(status, {
      minNativeVersionCode: 1,
      maxNativeVersionCode: null,
      requiredPlugins: ['AttendifyNfcReader'],
    });
    expect(missingNative.compatible).toBe(false);

    const oldApk = checkNativePluginCompatibility(status, {
      minNativeVersionCode: 2,
      maxNativeVersionCode: null,
      requiredPlugins: ['App'],
    });
    expect(oldApk.compatible).toBe(false);

    const bucketA = computeRolloutBucket('device-123', 'rel-1');
    expect(bucketA).toBe(computeRolloutBucket('device-123', 'rel-1'));
    expect(bucketA).toBeGreaterThanOrEqual(0);
    expect(bucketA).toBeLessThan(100);
  });

  it('delays automatic OTA reloads during live attendance routes or focused inputs', () => {
    window.history.pushState({}, '', '/student/dashboard');
    expect(shouldDelayAutoOtaReload()).toBe(false);

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    expect(shouldDelayAutoOtaReload()).toBe(true);
    input.remove();

    window.history.pushState({}, '', '/student/qr-checkin');
    expect(shouldDelayAutoOtaReload()).toBe(true);
    window.history.pushState({}, '', '/student/dashboard');
  });
});
