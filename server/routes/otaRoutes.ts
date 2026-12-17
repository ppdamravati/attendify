import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerDb } from '../lib/env';
import {
  consumeRateLimit,
  getIpHash,
  getUserAgentLabel,
  logSecurityEvent,
  readJsonBody,
  sendJson,
} from '../lib/http';
import { withRedisGuard } from '../lib/redis';
import {
  buildAndroidReleaseManifest,
  isAllowedAndroidReleaseUrl,
  type AndroidReleaseManifest,
} from '../services/androidRelease';
import {
  computeRolloutBucket,
  isAllowedOtaBundleUrl,
  PINNED_OTA_PUBLIC_KEY_SPKI_B64,
  verifyOtaBundleSignature,
  type OtaChannel,
} from '../services/otaSigning';
import {
  getSessionFromRequest,
  isAdminMfaSatisfied,
  verifyCsrfHeader,
  type ActiveSessionContext,
} from '../services/sessions';

const EXPECTED_RELEASE_CERT_SHA256 =
  '86228ff8e2f4f17c7c95cb9e7b382129bb964a156a47e5a0fdb81ffdc0f18556';

interface OtaReleaseRow {
  id: string;
  channel: OtaChannel;
  bundle_version: string;
  bundle_version_code: number;
  min_native_version_code: number;
  max_native_version_code: number | null;
  required_plugins: string[];
  bundle_url: string;
  sha256: string;
  ecdsa_signature: string;
  size_bytes: number;
  release_notes: string;
  is_mandatory: boolean;
  rollout_percent: number;
  status: 'draft' | 'published' | 'disabled' | 'rolled_back';
  rollback_reason: string | null;
  published_at: string | null;
  created_at: string;
}

interface ApkReleaseRow {
  id: string;
  version_name: string;
  version_code: number;
  min_supported_version_code: number;
  file_name: string;
  download_url: string;
  release_page_url: string;
  checksums_url: string;
  sha256: string;
  signing_cert_sha256: string;
  size_bytes: number;
  size_label: string;
  release_notes: string[];
  is_mandatory: boolean;
  is_active: boolean;
  published_at: string;
}

async function requireVerifiedAdminForRelease(
  req: IncomingMessage,
  res: ServerResponse,
  requireCsrf: boolean
): Promise<ActiveSessionContext | null> {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== 'admin' || session.profileStatus !== 'active') {
    sendJson(res, 403, { error: 'Administrator privileges required.' });
    return null;
  }
  if (requireCsrf && !verifyCsrfHeader(req, session)) {
    sendJson(res, 403, { error: 'Missing or invalid CSRF token.' });
    return null;
  }
  if (!(await isAdminMfaSatisfied(session))) {
    sendJson(res, 403, {
      error: 'Administrator TOTP MFA (AAL2) verification is required for release management.',
    });
    return null;
  }
  return session;
}

async function getEffectiveApkRelease(): Promise<AndroidReleaseManifest> {
  const fallback = buildAndroidReleaseManifest();
  try {
    const db = getServerDb();
    const { data, error } = await db
      .from('android_apk_releases')
      .select('*')
      .eq('is_active', true)
      .order('version_code', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      return fallback;
    }

    const row = data as ApkReleaseRow;
    if (
      !isAllowedAndroidReleaseUrl(row.download_url) ||
      row.signing_cert_sha256.toLowerCase() !== EXPECTED_RELEASE_CERT_SHA256
    ) {
      return fallback;
    }

    return {
      ...fallback,
      versionName: row.version_name,
      versionCode: Number(row.version_code),
      minSupportedVersionCode: Number(row.min_supported_version_code),
      fileName: row.file_name,
      downloadUrl: row.download_url,
      releasePageUrl: row.release_page_url,
      checksumsUrl: row.checksums_url,
      sha256: row.sha256.toUpperCase(),
      signingCertSha256: row.signing_cert_sha256.toLowerCase(),
      sizeBytes: Number(row.size_bytes),
      sizeLabel: row.size_label,
      mandatory: Boolean(row.is_mandatory),
      publishedAt: row.published_at.slice(0, 10),
      releaseNotes: Array.isArray(row.release_notes) ? row.release_notes : fallback.releaseNotes,
    };
  } catch {
    return fallback;
  }
}

async function invalidateOtaCheckCaches(): Promise<void> {
  await withRedisGuard(async (client) => {
    const keys = await client.keys('attendify:ota:check:*');
    if (keys.length > 0) {
      await client.del(...keys);
    }
    return keys.length;
  }, 2);
}

export async function handleAppReleaseRoute(
  subPath: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  const db = getServerDb();

  // 1. GET /api/app/android-release (public download card + APK update check)
  if (subPath === '/android-release' && req.method === 'GET') {
    if (!res.headersSent) {
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    }
    const manifest = await getEffectiveApkRelease();
    sendJson(res, 200, { ...manifest });
    return true;
  }

  // 2. GET /api/app/ota/check?channel=staging|production&appVersionCode=1&otaVersionCode=0
  if (subPath === '/ota/check' && req.method === 'GET') {
    const rawChannel = (urlObj.searchParams.get('channel') ?? 'production').trim().toLowerCase();
    if (rawChannel !== 'staging' && rawChannel !== 'production') {
      sendJson(res, 400, { error: 'Invalid OTA channel. Allowed values: staging, production.' });
      return true;
    }
    const channel: OtaChannel = rawChannel;
    const appVersionCode = Math.max(
      1,
      Number.parseInt(urlObj.searchParams.get('appVersionCode') ?? '1', 10) || 1
    );
    const currentOtaCode = Math.max(
      0,
      Number.parseInt(urlObj.searchParams.get('otaVersionCode') ?? '0', 10) || 0
    );
    const deviceId = (urlObj.searchParams.get('deviceId') ?? '').trim().slice(0, 120);

    const cacheKey = `attendify:ota:check:${channel}:app:${appVersionCode}`;
    const cachedRes = await withRedisGuard(async (client) => {
      return await client.get<{
        otaUpdate: Record<string, unknown> | null;
        disabledBundleCodes: number[];
        apkRelease: AndroidReleaseManifest;
      }>(cacheKey);
    }, 1);

    let resolvedPayload = cachedRes.ok ? cachedRes.value : null;

    if (!resolvedPayload) {
      const [otaRes, disabledRes, apkRelease] = await Promise.all([
        db
          .from('android_ota_releases')
          .select('*')
          .eq('channel', channel)
          .eq('status', 'published')
          .lte('min_native_version_code', appVersionCode)
          .order('bundle_version_code', { ascending: false })
          .limit(10),
        db
          .from('android_ota_releases')
          .select('bundle_version_code')
          .eq('channel', channel)
          .in('status', ['disabled', 'rolled_back']),
        getEffectiveApkRelease(),
      ]);

      const rows = (otaRes.data ?? []) as OtaReleaseRow[];
      const compatibleLatest = rows.find((r) => {
        const withinMax =
          r.max_native_version_code === null || Number(r.max_native_version_code) >= appVersionCode;
        return (
          withinMax &&
          isAllowedOtaBundleUrl(r.bundle_url, r.channel) &&
          verifyOtaBundleSignature(
            {
              channel: r.channel,
              bundleVersionCode: Number(r.bundle_version_code),
              bundleVersion: r.bundle_version,
              minNativeVersionCode: Number(r.min_native_version_code),
              maxNativeVersionCode:
                r.max_native_version_code === null ? null : Number(r.max_native_version_code),
              requiredPlugins: Array.isArray(r.required_plugins) ? r.required_plugins : [],
              sha256: r.sha256,
            },
            r.ecdsa_signature
          )
        );
      });

      const disabledBundleCodes = (disabledRes.data ?? [])
        .map((r: { bundle_version_code: number }) => Number(r.bundle_version_code))
        .filter((n: number) => Number.isFinite(n) && n >= 1);

      resolvedPayload = {
        otaUpdate: compatibleLatest
          ? {
              id: compatibleLatest.id,
              channel: compatibleLatest.channel,
              bundleVersion: compatibleLatest.bundle_version,
              bundleVersionCode: Number(compatibleLatest.bundle_version_code),
              minNativeVersionCode: Number(compatibleLatest.min_native_version_code),
              maxNativeVersionCode:
                compatibleLatest.max_native_version_code === null
                  ? null
                  : Number(compatibleLatest.max_native_version_code),
              requiredPlugins: Array.isArray(compatibleLatest.required_plugins)
                ? compatibleLatest.required_plugins
                : [],
              bundleUrl: compatibleLatest.bundle_url,
              sha256: compatibleLatest.sha256.toLowerCase(),
              ecdsaSignature: compatibleLatest.ecdsa_signature,
              sizeBytes: Number(compatibleLatest.size_bytes),
              releaseNotes: compatibleLatest.release_notes,
              isMandatory: Boolean(compatibleLatest.is_mandatory),
              rolloutPercent: Number(compatibleLatest.rollout_percent ?? 100),
              publishedAt: compatibleLatest.published_at ?? compatibleLatest.created_at,
            }
          : null,
        disabledBundleCodes,
        apkRelease,
      };

      await withRedisGuard(async (client) => {
        await client.set(cacheKey, resolvedPayload, { ex: 30 });
        return true;
      }, 1);
    }

    const latestOtaCode = Number(
      (resolvedPayload.otaUpdate as { bundleVersionCode?: number } | null)?.bundleVersionCode ?? 0
    );
    const latestOtaId = String((resolvedPayload.otaUpdate as { id?: string } | null)?.id ?? '');
    const latestRolloutPct = Number(
      (resolvedPayload.otaUpdate as { rolloutPercent?: number } | null)?.rolloutPercent ?? 100
    );
    const inRolloutCohort =
      latestRolloutPct >= 100 ||
      !deviceId ||
      computeRolloutBucket(deviceId, latestOtaId) < latestRolloutPct;

    const shouldOfferOta =
      resolvedPayload.otaUpdate !== null &&
      latestOtaCode > currentOtaCode &&
      inRolloutCohort &&
      !resolvedPayload.disabledBundleCodes.includes(latestOtaCode);

    if (!res.headersSent) {
      res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=30');
    }
    sendJson(res, 200, {
      channel,
      checkedAt: new Date().toISOString(),
      signingPublicKeySpki: PINNED_OTA_PUBLIC_KEY_SPKI_B64,
      otaUpdate: shouldOfferOta ? resolvedPayload.otaUpdate : null,
      currentOtaDisabled:
        currentOtaCode > 0 && resolvedPayload.disabledBundleCodes.includes(currentOtaCode),
      disabledBundleCodes: resolvedPayload.disabledBundleCodes,
      apkRelease: resolvedPayload.apkRelease,
      apkUpdateAvailable: resolvedPayload.apkRelease.versionCode > appVersionCode,
      apkUpdateMandatory: appVersionCode < resolvedPayload.apkRelease.minSupportedVersionCode,
    });
    return true;
  }

  // 3. POST /api/app/ota/telemetry (device status audit trail)
  if (subPath === '/ota/telemetry' && req.method === 'POST') {
    const ipHash = getIpHash(req);
    const rl = await consumeRateLimit(`ota_telemetry:${ipHash}`, 60, 60, 60);
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Rate limit exceeded for OTA telemetry.' });
      return true;
    }

    const body = (await readJsonBody(req)) as {
      deviceId?: string;
      channel?: string;
      appVersionCode?: number;
      fromBundleCode?: number;
      targetBundleVersion?: string;
      targetBundleCode?: number;
      eventType?: string;
      details?: string;
    };

    const allowedEvents = new Set([
      'checked',
      'downloaded',
      'verified',
      'staged',
      'activated',
      'confirmed',
      'rolled_back',
      'rejected',
    ]);
    const channel = body.channel === 'staging' ? 'staging' : body.channel === 'production' ? 'production' : null;
    if (!channel || typeof body.eventType !== 'string' || !allowedEvents.has(body.eventType)) {
      sendJson(res, 400, { error: 'Invalid OTA telemetry payload.' });
      return true;
    }

    const session = await getSessionFromRequest(req);
    const { error } = await db.from('android_ota_device_events').insert({
      profile_id: session?.userId ?? null,
      device_id: String(body.deviceId ?? 'unknown-device').slice(0, 120),
      channel,
      app_version_code: Math.max(1, Number(body.appVersionCode) || 1),
      from_bundle_code: Math.max(0, Number(body.fromBundleCode) || 0),
      target_bundle_version: String(body.targetBundleVersion ?? 'bundled').slice(0, 64),
      target_bundle_code: Math.max(0, Number(body.targetBundleCode) || 0),
      event_type: body.eventType,
      details: body.details ? String(body.details).slice(0, 320) : null,
    });

    if (error) {
      sendJson(res, 500, { error: 'Unable to store OTA telemetry event.' });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  // 4. GET /api/app/admin/releases (Admin MFA release center & update history)
  if (subPath === '/admin/releases' && req.method === 'GET') {
    const session = await requireVerifiedAdminForRelease(req, res, false);
    if (!session) return true;

    const [otaRes, apkRes, eventsRes, effectiveApk] = await Promise.all([
      db
        .from('android_ota_releases')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50),
      db
        .from('android_apk_releases')
        .select('*')
        .order('version_code', { ascending: false })
        .limit(20),
      db
        .from('android_ota_device_events')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(80),
      getEffectiveApkRelease(),
    ]);

    const events = (eventsRes.data ?? []) as Array<{ event_type: string; channel: string }>;
    const summary = {
      confirmed: events.filter((e) => e.event_type === 'confirmed').length,
      rolledBack: events.filter((e) => e.event_type === 'rolled_back').length,
      rejected: events.filter((e) => e.event_type === 'rejected').length,
      staged: events.filter((e) => e.event_type === 'staged').length,
    };

    sendJson(res, 200, {
      otaReleases: otaRes.data ?? [],
      apkReleases: apkRes.data ?? [],
      effectiveApk,
      deviceEvents: eventsRes.data ?? [],
      summary,
      signingPublicKeySpki: PINNED_OTA_PUBLIC_KEY_SPKI_B64,
    });
    return true;
  }

  // 5. POST /api/app/admin/ota-releases (Register ECDSA-signed OTA bundle)
  if (subPath === '/admin/ota-releases' && req.method === 'POST') {
    const session = await requireVerifiedAdminForRelease(req, res, true);
    if (!session) return true;

    const body = (await readJsonBody(req)) as {
      channel?: OtaChannel;
      bundleVersion?: string;
      bundleVersionCode?: number;
      minNativeVersionCode?: number;
      maxNativeVersionCode?: number | null;
      requiredPlugins?: string[];
      bundleUrl?: string;
      sha256?: string;
      ecdsaSignature?: string;
      sizeBytes?: number;
      releaseNotes?: string;
      isMandatory?: boolean;
      rolloutPercent?: number;
      publishImmediately?: boolean;
    };

    const channel = body.channel === 'staging' || body.channel === 'production' ? body.channel : null;
    const bundleVersion = String(body.bundleVersion ?? '').trim();
    const bundleVersionCode = Number(body.bundleVersionCode);
    const minNativeVersionCode = Number(body.minNativeVersionCode ?? 1);
    const maxNativeVersionCode =
      body.maxNativeVersionCode === null || body.maxNativeVersionCode === undefined || body.maxNativeVersionCode === 0
        ? null
        : Number(body.maxNativeVersionCode);
    const requiredPlugins = Array.isArray(body.requiredPlugins)
      ? body.requiredPlugins.map((p) => String(p).trim()).filter(Boolean)
      : [];
    const bundleUrl = String(body.bundleUrl ?? '').trim();
    const sha256 = String(body.sha256 ?? '').trim().toLowerCase();
    const ecdsaSignature = String(body.ecdsaSignature ?? '').trim();
    const sizeBytes = Number(body.sizeBytes);
    const rawRollout = Number(body.rolloutPercent ?? 100);
    const rolloutPercent = Number.isFinite(rawRollout) ? Math.min(100, Math.max(1, Math.round(rawRollout))) : 100;

    if (
      !channel ||
      !bundleVersion ||
      !Number.isInteger(bundleVersionCode) ||
      bundleVersionCode < 1 ||
      !Number.isInteger(minNativeVersionCode) ||
      minNativeVersionCode < 1 ||
      !Number.isFinite(sizeBytes) ||
      sizeBytes <= 0
    ) {
      sendJson(res, 400, { error: 'Invalid OTA bundle version, native compatibility, or size fields.' });
      return true;
    }

    if (!isAllowedOtaBundleUrl(bundleUrl, channel)) {
      sendJson(res, 400, {
        error: 'OTA bundle URL must start with an allowed Attendify HTTPS release origin for this channel.',
      });
      return true;
    }

    if (!/^[a-f0-9]{64}$/.test(sha256) || !ecdsaSignature) {
      sendJson(res, 400, { error: 'Valid 64-char SHA-256 checksum and ECDSA P-256 signature are required.' });
      return true;
    }

    const sigValid = verifyOtaBundleSignature(
      {
        channel,
        bundleVersionCode,
        bundleVersion,
        minNativeVersionCode,
        maxNativeVersionCode,
        requiredPlugins,
        sha256,
      },
      ecdsaSignature
    );
    if (!sigValid) {
      await logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'ota_signature_rejected',
        severity: 'high',
        targetResource: `android_ota_releases:${channel}:v${bundleVersionCode}`,
        ipHash: getIpHash(req),
        userAgent: getUserAgentLabel(req),
        aalLevel: session.aalLevel,
        metadata: { channel, bundleVersion, bundleVersionCode },
      });
      sendJson(res, 400, {
        error: 'ECDSA signature verification failed against Attendify OTA public key. Ensure the bundle was signed for this exact channel, version code, plugins, and SHA-256.',
      });
      return true;
    }

    // Prevent accidental downgrade release registration on the same channel
    const { data: highestRow } = await db
      .from('android_ota_releases')
      .select('bundle_version_code')
      .eq('channel', channel)
      .order('bundle_version_code', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (highestRow && Number(highestRow.bundle_version_code) >= bundleVersionCode) {
      sendJson(res, 409, {
        error: `Anti-downgrade policy: ${channel} already has bundle_version_code ${highestRow.bundle_version_code}. Increment bundleVersionCode above ${highestRow.bundle_version_code}.`,
      });
      return true;
    }

    const status = body.publishImmediately ? 'published' : 'draft';
    const nowIso = new Date().toISOString();
    const { data: inserted, error } = await db
      .from('android_ota_releases')
      .insert({
        channel,
        bundle_version: bundleVersion,
        bundle_version_code: bundleVersionCode,
        min_native_version_code: minNativeVersionCode,
        max_native_version_code: maxNativeVersionCode,
        required_plugins: requiredPlugins,
        bundle_url: bundleUrl,
        sha256,
        ecdsa_signature: ecdsaSignature,
        size_bytes: sizeBytes,
        release_notes: String(body.releaseNotes ?? '').trim(),
        is_mandatory: Boolean(body.isMandatory),
        rollout_percent: rolloutPercent,
        status,
        published_by: session.userId,
        published_at: status === 'published' ? nowIso : null,
      })
      .select('*')
      .single();

    if (error) {
      sendJson(res, 400, { error: error.message });
      return true;
    }

    await invalidateOtaCheckCaches();
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: 'ota_release_registered',
      severity: 'info',
      targetResource: inserted.id,
      ipHash: getIpHash(req),
      userAgent: getUserAgentLabel(req),
      aalLevel: session.aalLevel,
      metadata: { channel, bundleVersion, bundleVersionCode, status },
    });

    sendJson(res, 201, { release: inserted });
    return true;
  }

  // 6. POST /api/app/admin/ota-releases/:id/status (publish / disable / rollback)
  const statusMatch = /^\/admin\/ota-releases\/([0-9a-f-]{36})\/status$/i.exec(subPath);
  if (statusMatch && req.method === 'POST') {
    const session = await requireVerifiedAdminForRelease(req, res, true);
    if (!session) return true;

    const releaseId = statusMatch[1];
    const body = (await readJsonBody(req)) as {
      action?: 'publish' | 'disable' | 'rollback' | 'rollout';
      reason?: string;
      rolloutPercent?: number;
    };

    const action = body.action;
    if (action !== 'publish' && action !== 'disable' && action !== 'rollback' && action !== 'rollout') {
      sendJson(res, 400, { error: 'Action must be publish, disable, rollback, or rollout.' });
      return true;
    }

    const { data: existing } = await db
      .from('android_ota_releases')
      .select('*')
      .eq('id', releaseId)
      .maybeSingle();

    if (!existing) {
      sendJson(res, 404, { error: 'OTA release not found.' });
      return true;
    }

    const row = existing as OtaReleaseRow;
    if (action === 'publish' || action === 'rollout') {
      const sigOk = verifyOtaBundleSignature(
        {
          channel: row.channel,
          bundleVersionCode: Number(row.bundle_version_code),
          bundleVersion: row.bundle_version,
          minNativeVersionCode: Number(row.min_native_version_code),
          maxNativeVersionCode:
            row.max_native_version_code === null ? null : Number(row.max_native_version_code),
          requiredPlugins: Array.isArray(row.required_plugins) ? row.required_plugins : [],
          sha256: row.sha256,
        },
        row.ecdsa_signature
      );
      if (!sigOk) {
        sendJson(res, 400, { error: 'Cannot activate release with invalid ECDSA signature.' });
        return true;
      }
    }

    const nextStatus =
      action === 'rollout'
        ? row.status
        : action === 'publish'
        ? 'published'
        : action === 'disable'
        ? 'disabled'
        : 'rolled_back';
    const nextRollout =
      action === 'rollout' && typeof body.rolloutPercent === 'number'
        ? Math.min(100, Math.max(1, Math.round(body.rolloutPercent)))
        : typeof body.rolloutPercent === 'number' && action === 'publish'
        ? Math.min(100, Math.max(1, Math.round(body.rolloutPercent)))
        : Number(row.rollout_percent ?? 100);
    const reason =
      action === 'publish' || action === 'rollout'
        ? null
        : String(body.reason ?? '').trim() || `Administrator ${action} at ${new Date().toISOString()}`;

    const { data: updated, error } = await db
      .from('android_ota_releases')
      .update({
        status: nextStatus,
        rollout_percent: nextRollout,
        rollback_reason: reason,
        published_at: action === 'publish' ? new Date().toISOString() : row.published_at,
        published_by: session.userId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', releaseId)
      .select('*')
      .single();

    if (error) {
      sendJson(res, 400, { error: error.message });
      return true;
    }

    await invalidateOtaCheckCaches();
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: `ota_release_${nextStatus}`,
      severity: action === 'rollback' ? 'warning' : 'info',
      targetResource: releaseId,
      ipHash: getIpHash(req),
      userAgent: getUserAgentLabel(req),
      aalLevel: session.aalLevel,
      metadata: {
        channel: row.channel,
        bundleVersion: row.bundle_version,
        bundleVersionCode: row.bundle_version_code,
        reason,
      },
    });

    sendJson(res, 200, { release: updated });
    return true;
  }

  // 7. POST /api/app/admin/apk-releases (Register new native APK release preserving signing identity)
  if (subPath === '/admin/apk-releases' && req.method === 'POST') {
    const session = await requireVerifiedAdminForRelease(req, res, true);
    if (!session) return true;

    const body = (await readJsonBody(req)) as {
      versionName?: string;
      versionCode?: number;
      minSupportedVersionCode?: number;
      fileName?: string;
      downloadUrl?: string;
      releasePageUrl?: string;
      checksumsUrl?: string;
      sha256?: string;
      signingCertSha256?: string;
      sizeBytes?: number;
      sizeLabel?: string;
      releaseNotes?: string[];
      isMandatory?: boolean;
    };

    const versionName = String(body.versionName ?? '').trim();
    const versionCode = Number(body.versionCode);
    const minSupportedVersionCode = Number(body.minSupportedVersionCode ?? 1);
    const downloadUrl = String(body.downloadUrl ?? '').trim();
    const releasePageUrl = String(body.releasePageUrl ?? downloadUrl).trim();
    const checksumsUrl = String(body.checksumsUrl ?? downloadUrl).trim();
    const sha256 = String(body.sha256 ?? '').trim().toUpperCase();
    const cert = String(body.signingCertSha256 ?? EXPECTED_RELEASE_CERT_SHA256).trim().toLowerCase();
    const sizeBytes = Number(body.sizeBytes);
    const sizeLabel = String(body.sizeLabel ?? '').trim();

    if (
      !versionName ||
      !Number.isInteger(versionCode) ||
      versionCode < 1 ||
      !isAllowedAndroidReleaseUrl(downloadUrl) ||
      !/^[A-F0-9]{64}$/.test(sha256) ||
      cert !== EXPECTED_RELEASE_CERT_SHA256 ||
      !Number.isFinite(sizeBytes) ||
      sizeBytes <= 0 ||
      !sizeLabel
    ) {
      sendJson(res, 400, {
        error: 'Invalid APK release fields or signing certificate fingerprint mismatch. Official signing identity must match.',
      });
      return true;
    }

    const { data: inserted, error } = await db
      .from('android_apk_releases')
      .upsert(
        {
          version_name: versionName,
          version_code: versionCode,
          min_supported_version_code: Math.max(1, minSupportedVersionCode),
          file_name: String(body.fileName ?? `Attendify-v${versionName}.apk`).trim(),
          download_url: downloadUrl,
          release_page_url: isAllowedAndroidReleaseUrl(releasePageUrl) ? releasePageUrl : downloadUrl,
          checksums_url: isAllowedAndroidReleaseUrl(checksumsUrl) ? checksumsUrl : downloadUrl,
          sha256,
          signing_cert_sha256: cert,
          size_bytes: sizeBytes,
          size_label: sizeLabel,
          release_notes: Array.isArray(body.releaseNotes) ? body.releaseNotes : [],
          is_mandatory: Boolean(body.isMandatory),
          is_active: true,
          published_by: session.userId,
          published_at: new Date().toISOString(),
        },
        { onConflict: 'version_code' }
      )
      .select('*')
      .single();

    if (error) {
      sendJson(res, 400, { error: error.message });
      return true;
    }

    await invalidateOtaCheckCaches();
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: 'apk_release_published',
      severity: 'info',
      targetResource: inserted.id,
      ipHash: getIpHash(req),
      userAgent: getUserAgentLabel(req),
      aalLevel: session.aalLevel,
      metadata: { versionName, versionCode, sha256 },
    });

    sendJson(res, 201, { apkRelease: inserted });
    return true;
  }

  return false;
}
