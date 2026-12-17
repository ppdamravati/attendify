import { registerPlugin } from '@capacitor/core';
import { DEFAULT_PRODUCTION_API_ORIGIN, getApiBaseOrigin, isNativeAndroid, resolveApiUrl } from './native';
import type { AndroidReleaseInfo } from './appUpdates';

export type OtaChannel = 'staging' | 'production';

export interface NativeOtaStatus {
  appVersionCode: number;
  appVersionName: string;
  activeBundleCode: number;
  activeBundleVersion: string;
  pendingBundleCode: number;
  pendingBundleVersion: string;
  lastKnownGoodCode: number;
  highestAcceptedBundleCode: number;
  bootAttemptCode: number;
  bootConfirmed: boolean;
  isUsingOtaBundle: boolean;
  deviceId: string;
  compiledPlugins: string[];
  pendingRollbackReport?: {
    fromCode: number;
    fromVersion: string;
    toCode: number;
    toVersion: string;
    reason: string;
  };
}

export interface OtaUpdateDescriptor {
  id: string;
  channel: OtaChannel;
  bundleVersion: string;
  bundleVersionCode: number;
  minNativeVersionCode: number;
  maxNativeVersionCode: number | null;
  requiredPlugins: string[];
  bundleUrl: string;
  sha256: string;
  ecdsaSignature: string;
  sizeBytes: number;
  releaseNotes: string;
  isMandatory: boolean;
  rolloutPercent: number;
  publishedAt: string;
}

export interface OtaCheckResponse {
  channel: OtaChannel;
  checkedAt: string;
  signingPublicKeySpki: string;
  otaUpdate: OtaUpdateDescriptor | null;
  currentOtaDisabled: boolean;
  disabledBundleCodes: number[];
  apkRelease: AndroidReleaseInfo;
  apkUpdateAvailable: boolean;
  apkUpdateMandatory: boolean;
}

interface AttendifyOtaPluginInterface {
  getStatus(): Promise<NativeOtaStatus>;
  downloadAndStageUpdate(options: {
    channel: OtaChannel;
    bundleVersion: string;
    bundleVersionCode: number;
    minNativeVersionCode: number;
    maxNativeVersionCode: number;
    requiredPlugins: string[];
    bundleUrl: string;
    sha256: string;
    ecdsaSignature: string;
  }): Promise<{
    staged: boolean;
    alreadyStaged: boolean;
    bundleVersion: string;
    bundleVersionCode: number;
    sha256?: string;
  }>;
  confirmBootHealthy(): Promise<{
    confirmed: boolean;
    newlyConfirmed: boolean;
    activeBundleCode: number;
    activeBundleVersion: string;
  }>;
  clearRollbackReport(): Promise<void>;
  applyPendingAndReload(): Promise<void>;
  rollbackBundle(options: {
    toBundled?: boolean;
    reload?: boolean;
    reason?: string;
  }): Promise<{ rolledBack: boolean }>;
}

const AttendifyOta = registerPlugin<AttendifyOtaPluginInterface>('AttendifyOta');

export function getOtaChannel(): OtaChannel {
  const origin = getApiBaseOrigin();
  if (!origin || origin === DEFAULT_PRODUCTION_API_ORIGIN) {
    return 'production';
  }
  return 'staging';
}

export function isAttendanceSessionBusy(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname;
  if (
    p.startsWith('/student/qr-checkin') ||
    p.startsWith('/teacher/qr-attendance') ||
    p.startsWith('/teacher/take-attendance')
  ) {
    return true;
  }
  if (typeof document !== 'undefined') {
    if (document.querySelector('[role="dialog"][data-scanner-active="true"]')) {
      return true;
    }
  }
  return false;
}

export function shouldDelayAutoOtaReload(): boolean {
  if (isAttendanceSessionBusy()) return true;
  if (typeof document === 'undefined') return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  const tag = active.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return Boolean(active.isContentEditable);
}

export function checkNativePluginCompatibility(
  status: Pick<NativeOtaStatus, 'appVersionCode' | 'compiledPlugins'>,
  update: Pick<OtaUpdateDescriptor, 'minNativeVersionCode' | 'maxNativeVersionCode' | 'requiredPlugins'>
): { compatible: boolean; reason?: string } {
  if (status.appVersionCode < update.minNativeVersionCode) {
    return {
      compatible: false,
      reason: `Requires native APK build >= ${update.minNativeVersionCode} (installed: ${status.appVersionCode}).`,
    };
  }
  if (update.maxNativeVersionCode && status.appVersionCode > update.maxNativeVersionCode) {
    return {
      compatible: false,
      reason: `Targeted for native APK build <= ${update.maxNativeVersionCode}.`,
    };
  }
  const available = new Set(status.compiledPlugins ?? []);
  for (const plugin of update.requiredPlugins ?? []) {
    if (!available.has(plugin)) {
      return {
        compatible: false,
        reason: `Missing native plugin "${plugin}". Please install the latest APK.`,
      };
    }
  }
  return { compatible: true };
}

export async function getNativeOtaStatus(): Promise<NativeOtaStatus | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await AttendifyOta.getStatus();
  } catch {
    return null;
  }
}

export async function confirmNativeBootHealthy(): Promise<{
  confirmed: boolean;
  newlyConfirmed: boolean;
  activeBundleCode: number;
  activeBundleVersion: string;
} | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await AttendifyOta.confirmBootHealthy();
  } catch {
    return null;
  }
}

export async function rollbackUnconfirmedOtaOnCrash(reason: string): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const status = await AttendifyOta.getStatus();
    if (!status.isUsingOtaBundle || status.bootConfirmed) {
      return false;
    }
    await AttendifyOta.rollbackBundle({
      toBundled: false,
      reload: true,
      reason: reason.slice(0, 200),
    });
    return true;
  } catch {
    return false;
  }
}

async function reportOtaTelemetry(payload: {
  deviceId: string;
  channel: OtaChannel;
  appVersionCode: number;
  fromBundleCode: number;
  targetBundleVersion: string;
  targetBundleCode: number;
  eventType: 'checked' | 'downloaded' | 'verified' | 'staged' | 'activated' | 'confirmed' | 'rolled_back' | 'rejected';
  details?: string;
}): Promise<void> {
  try {
    await fetch(resolveApiUrl('/api/app/ota/telemetry'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-fatal telemetry when offline
  }
}

export async function syncNativeOtaLifecycle(options?: {
  onStaged?: (info: { bundleVersion: string; bundleVersionCode: number; alreadyStaged?: boolean }) => void;
  onAutoRolledBack?: (report: { fromVersion: string; toVersion: string }) => void;
  onApkUpdateAvailable?: (info: {
    installed: { versionName: string; versionCode: number; packageId: string };
    latest: AndroidReleaseInfo;
  }) => void;
}): Promise<OtaCheckResponse | null> {
  if (!isNativeAndroid()) return null;
  const status = await getNativeOtaStatus();
  if (!status) return null;
  const channel = getOtaChannel();

  if (status.pendingRollbackReport) {
    options?.onAutoRolledBack?.({
      fromVersion: status.pendingRollbackReport.fromVersion,
      toVersion: status.pendingRollbackReport.toVersion,
    });
    void reportOtaTelemetry({
      deviceId: status.deviceId,
      channel,
      appVersionCode: status.appVersionCode,
      fromBundleCode: status.pendingRollbackReport.fromCode,
      targetBundleVersion: status.pendingRollbackReport.toVersion,
      targetBundleCode: status.pendingRollbackReport.toCode,
      eventType: 'rolled_back',
      details: status.pendingRollbackReport.reason,
    }).finally(() => {
      void AttendifyOta.clearRollbackReport().catch(() => undefined);
    });
  }

  // Never trigger network update checks while offline
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }

  try {
    const query = new URLSearchParams({
      channel,
      appVersionCode: String(status.appVersionCode),
      otaVersionCode: String(status.activeBundleCode),
      deviceId: status.deviceId,
    });
    const res = await fetch(resolveApiUrl(`/api/app/ota/check?${query.toString()}`), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as OtaCheckResponse;

    if (data.currentOtaDisabled && status.isUsingOtaBundle) {
      await AttendifyOta.rollbackBundle({
        toBundled: true,
        reload: !isAttendanceSessionBusy(),
        reason: 'Active OTA bundle disabled by administrator.',
      });
      return data;
    }

    if (data.apkUpdateAvailable && data.apkRelease) {
      options?.onApkUpdateAvailable?.({
        installed: {
          versionName: status.appVersionName,
          versionCode: status.appVersionCode,
          packageId: 'com.attendify.app',
        },
        latest: data.apkRelease,
      });
    }

    if (data.otaUpdate) {
      const compat = checkNativePluginCompatibility(status, data.otaUpdate);
      if (!compat.compatible) {
        void reportOtaTelemetry({
          deviceId: status.deviceId,
          channel,
          appVersionCode: status.appVersionCode,
          fromBundleCode: status.activeBundleCode,
          targetBundleVersion: data.otaUpdate.bundleVersion,
          targetBundleCode: data.otaUpdate.bundleVersionCode,
          eventType: 'rejected',
          details: compat.reason,
        });
        return data;
      }

      if (status.pendingBundleCode === data.otaUpdate.bundleVersionCode) {
        options?.onStaged?.({
          bundleVersion: status.pendingBundleVersion || data.otaUpdate.bundleVersion,
          bundleVersionCode: status.pendingBundleCode,
          alreadyStaged: true,
        });
        return data;
      }

      const stageRes = await AttendifyOta.downloadAndStageUpdate({
        channel: data.otaUpdate.channel,
        bundleVersion: data.otaUpdate.bundleVersion,
        bundleVersionCode: data.otaUpdate.bundleVersionCode,
        minNativeVersionCode: data.otaUpdate.minNativeVersionCode,
        maxNativeVersionCode: data.otaUpdate.maxNativeVersionCode ?? 0,
        requiredPlugins: data.otaUpdate.requiredPlugins,
        bundleUrl: data.otaUpdate.bundleUrl,
        sha256: data.otaUpdate.sha256,
        ecdsaSignature: data.otaUpdate.ecdsaSignature,
      });

      if (stageRes.staged) {
        if (!stageRes.alreadyStaged) {
          void reportOtaTelemetry({
            deviceId: status.deviceId,
            channel,
            appVersionCode: status.appVersionCode,
            fromBundleCode: status.activeBundleCode,
            targetBundleVersion: stageRes.bundleVersion,
            targetBundleCode: stageRes.bundleVersionCode,
            eventType: 'staged',
            details: 'Cryptographically verified and ready for automatic activation.',
          });
        }
        options?.onStaged?.({
          bundleVersion: stageRes.bundleVersion,
          bundleVersionCode: stageRes.bundleVersionCode,
          alreadyStaged: stageRes.alreadyStaged,
        });
      }
    }

    return data;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (status.deviceId) {
      void reportOtaTelemetry({
        deviceId: status.deviceId,
        channel,
        appVersionCode: status.appVersionCode,
        fromBundleCode: status.activeBundleCode,
        targetBundleVersion: 'unknown',
        targetBundleCode: 0,
        eventType: 'rejected',
        details: msg.slice(0, 200),
      });
    }
    return null;
  }
}

export async function reportOtaConfirmed(
  status: NativeOtaStatus,
  bundleVersion: string,
  bundleCode: number
): Promise<void> {
  await reportOtaTelemetry({
    deviceId: status.deviceId,
    channel: getOtaChannel(),
    appVersionCode: status.appVersionCode,
    fromBundleCode: status.lastKnownGoodCode,
    targetBundleVersion: bundleVersion,
    targetBundleCode: bundleCode,
    eventType: 'confirmed',
    details: 'Boot health heartbeat verified after render.',
  });
}

export async function applyPendingOtaIfSafe(): Promise<boolean> {
  if (!isNativeAndroid() || isAttendanceSessionBusy()) {
    return false;
  }
  try {
    await AttendifyOta.applyPendingAndReload();
    return true;
  } catch {
    return false;
  }
}
