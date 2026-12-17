import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  History,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { useToast } from '../../contexts/ToastContext';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { Modal } from '../../components/ui/Modal';
import type { AndroidReleaseInfo } from '../../lib/appUpdates';

interface OtaReleaseRecord {
  id: string;
  channel: 'staging' | 'production';
  bundle_version: string;
  bundle_version_code: number;
  min_native_version_code: number;
  max_native_version_code: number | null;
  required_plugins: string[];
  bundle_url: string;
  sha256: string;
  size_bytes: number;
  release_notes: string;
  is_mandatory: boolean;
  rollout_percent: number;
  status: 'draft' | 'published' | 'disabled' | 'rolled_back';
  rollback_reason: string | null;
  published_at: string | null;
  created_at: string;
}

interface DeviceOtaEventRecord {
  id: string;
  device_id: string;
  channel: 'staging' | 'production';
  app_version_code: number;
  from_bundle_code: number;
  target_bundle_version: string;
  target_bundle_code: number;
  event_type: string;
  details: string | null;
  created_at: string;
}

interface AdminReleasesResponse {
  otaReleases: OtaReleaseRecord[];
  apkReleases: Array<{
    id: string;
    version_name: string;
    version_code: number;
    min_supported_version_code: number;
    size_label: string;
    sha256: string;
    is_active: boolean;
    published_at: string;
  }>;
  effectiveApk: AndroidReleaseInfo;
  deviceEvents: DeviceOtaEventRecord[];
  summary: {
    confirmed: number;
    rolledBack: number;
    rejected: number;
    staged: number;
  };
  signingPublicKeySpki: string;
}

const DEFAULT_REQUIRED_PLUGINS =
  'App, Browser, Geolocation, PushNotifications, BarcodeScanner, AttendifySecurity, AttendifyLocation, AttendifyOta';

export function AdminAndroidReleasesPage() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [channel, setChannel] = useState<'staging' | 'production'>('staging');
  const [bundleVersion, setBundleVersion] = useState('1.0.0-ota.1');
  const [bundleVersionCode, setBundleVersionCode] = useState('2');
  const [minNativeVersionCode, setMinNativeVersionCode] = useState('1');
  const [requiredPlugins, setRequiredPlugins] = useState(DEFAULT_REQUIRED_PLUGINS);
  const [bundleUrl, setBundleUrl] = useState('');
  const [sha256, setSha256] = useState('');
  const [ecdsaSignature, setEcdsaSignature] = useState('');
  const [sizeBytes, setSizeBytes] = useState('');
  const [rolloutPercent, setRolloutPercent] = useState('100');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [isMandatory, setIsMandatory] = useState(false);
  const [publishImmediately, setPublishImmediately] = useState(true);
  const [submittingOta, setSubmittingOta] = useState(false);

  const [rollbackTarget, setRollbackTarget] = useState<OtaReleaseRecord | null>(null);
  const [rollbackReason, setRollbackReason] = useState('');
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['admin-android-releases'],
    queryFn: async () => {
      const res = await apiRequest<AdminReleasesResponse>('/api/app/admin/releases', { method: 'GET' });
      if (!res.ok || !res.data) {
        throw new Error(res.error ?? 'Failed to load Android releases.');
      }
      return res.data;
    },
  });

  const otaReleases = data?.otaReleases ?? [];
  const activeStaging = otaReleases.find((r) => r.channel === 'staging' && r.status === 'published') ?? null;
  const activeProd = otaReleases.find((r) => r.channel === 'production' && r.status === 'published') ?? null;

  const handleRegisterOta = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingOta(true);
    const res = await apiRequest('/api/app/admin/ota-releases', {
      method: 'POST',
      body: {
        channel,
        bundleVersion: bundleVersion.trim(),
        bundleVersionCode: Number.parseInt(bundleVersionCode, 10),
        minNativeVersionCode: Number.parseInt(minNativeVersionCode, 10) || 1,
        requiredPlugins: requiredPlugins
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        bundleUrl: bundleUrl.trim(),
        sha256: sha256.trim().toLowerCase(),
        ecdsaSignature: ecdsaSignature.trim(),
        sizeBytes: Number.parseInt(sizeBytes, 10),
        rolloutPercent: Number.parseInt(rolloutPercent, 10) || 100,
        releaseNotes: releaseNotes.trim(),
        isMandatory,
        publishImmediately,
      },
    });
    setSubmittingOta(false);
    if (!res.ok) {
      showToast('Failed to register signed OTA bundle', {
        message: res.error ?? 'Verify ECDSA signature and MFA session.',
        variant: 'error',
      });
      return;
    }
    showToast(`OTA bundle v${bundleVersion.trim()} saved (${channel})`, { variant: 'success' });
    setBundleUrl('');
    setSha256('');
    setEcdsaSignature('');
    setSizeBytes('');
    await queryClient.invalidateQueries({ queryKey: ['admin-android-releases'] });
  };

  const handleStatusChange = async (
    release: OtaReleaseRecord,
    action: 'publish' | 'disable' | 'rollback' | 'rollout',
    options?: { reason?: string; rolloutPercent?: number }
  ) => {
    setMutatingId(release.id);
    const res = await apiRequest(`/api/app/admin/ota-releases/${release.id}/status`, {
      method: 'POST',
      body: {
        action,
        reason: options?.reason,
        rolloutPercent: options?.rolloutPercent,
      },
    });
    setMutatingId(null);
    if (!res.ok) {
      showToast('Release update action failed', { message: res.error ?? 'Error updating release status.', variant: 'error' });
      return;
    }
    showToast(`Updated ${release.channel} v${release.bundle_version}`, { variant: 'success' });
    setRollbackTarget(null);
    setRollbackReason('');
    await queryClient.invalidateQueries({ queryKey: ['admin-android-releases'] });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <Smartphone className="w-6 h-6 text-[#4F46E5]" />
            Android Releases &amp; OTA Live Updates
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Manage signed Capacitor web OTA bundles, controlled staged rollouts, emergency rollbacks, and native APK versions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="btn-secondary text-xs"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh Releases
        </button>
      </div>

      {isLoading ? (
        <TableSkeleton rows={5} />
      ) : (
        <>
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="card-surface p-5 space-y-1.5">
              <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA] uppercase">Active Native APK</p>
              <p className="text-2xl font-extrabold text-[#0F172A] dark:text-[#FAFAFA]">
                v{data?.effectiveApk.versionName ?? '1.0.0'}
              </p>
              <p className="text-xs text-[#64748B]">
                Build {data?.effectiveApk.versionCode ?? 1} &middot; {data?.effectiveApk.sizeLabel ?? '27.46 MB'}
              </p>
            </div>

            <div className="card-surface p-5 space-y-1.5">
              <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA] uppercase">Production OTA Head</p>
              <p className="text-2xl font-extrabold text-[#059669]">
                {activeProd ? `v${activeProd.bundle_version}` : 'Bundled v1.0.0'}
              </p>
              <p className="text-xs text-[#64748B]">
                {activeProd
                  ? `Code #${activeProd.bundle_version_code} · ${activeProd.rollout_percent}% rollout`
                  : 'Devices run APK bundled web assets'}
              </p>
            </div>

            <div className="card-surface p-5 space-y-1.5">
              <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA] uppercase">Staging OTA Head</p>
              <p className="text-2xl font-extrabold text-[#4F46E5] dark:text-[#818CF8]">
                {activeStaging ? `v${activeStaging.bundle_version}` : 'None active'}
              </p>
              <p className="text-xs text-[#64748B]">
                {activeStaging
                  ? `Code #${activeStaging.bundle_version_code} · ${activeStaging.rollout_percent}% rollout`
                  : 'Isolated Preview channel ready'}
              </p>
            </div>

            <div className="card-surface p-5 space-y-1.5">
              <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA] uppercase">OTA Health Stats</p>
              <div className="flex items-center gap-3 text-xs font-semibold pt-1">
                <span className="text-[#059669] flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {data?.summary.confirmed ?? 0} Confirmed
                </span>
                <span className="text-[#D97706] flex items-center gap-1">
                  <RotateCcw className="w-3.5 h-3.5" />
                  {data?.summary.rolledBack ?? 0} Rollbacks
                </span>
                <span className="text-[#DC2626] flex items-center gap-1">
                  <XCircle className="w-3.5 h-3.5" />
                  {data?.summary.rejected ?? 0} Rejected
                </span>
              </div>
              <p className="text-[11px] text-[#64748B]">Staged: {data?.summary.staged ?? 0} events logged</p>
            </div>
          </div>

          {/* Cryptographic Key Banner */}
          <div className="card-surface p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldCheck className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
                  ECDSA P-256 OTA Signature Enforcement Active (Admin AAL2 MFA Required)
                </p>
                <p className="text-[#64748B] dark:text-[#A1A1AA] break-all font-mono text-[10px] mt-0.5">
                  Pinned Public Key SPKI: {data?.signingPublicKeySpki}
                </p>
              </div>
            </div>
            <a
              href={data?.effectiveApk.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary text-xs shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              APK Release Asset
            </a>
          </div>

          {/* Publish Signed OTA Bundle Form */}
          <form onSubmit={handleRegisterOta} className="card-surface p-6 space-y-4">
            <h2 className="text-base font-bold flex items-center gap-2">
              <UploadCloud className="w-4 h-4 text-[#4F46E5]" />
              Register &amp; Publish Signed OTA Web Bundle
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
              Generate and sign the ZIP offline with <code className="font-mono">node scripts/build-ota-bundle.mjs</code>, upload it to GitHub Releases or approved HTTPS host, and paste its manifest fields below.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Channel</label>
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as 'staging' | 'production')}
                  className="input-field"
                >
                  <option value="staging">staging (Preview only)</option>
                  <option value="production">production (Student APK)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Bundle Version</label>
                <input
                  type="text"
                  required
                  value={bundleVersion}
                  onChange={(e) => setBundleVersion(e.target.value)}
                  placeholder="1.0.1-ota.1"
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Bundle Version Code</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={bundleVersionCode}
                  onChange={(e) => setBundleVersionCode(e.target.value)}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Controlled Rollout (%)</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={rolloutPercent}
                  onChange={(e) => setRolloutPercent(e.target.value)}
                  className="input-field"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">HTTPS ZIP Download URL (GitHub Releases / Staging)</label>
                <input
                  type="url"
                  required
                  value={bundleUrl}
                  onChange={(e) => setBundleUrl(e.target.value)}
                  placeholder="https://github.com/ppdamravati/attendify/releases/download/v1.0.1/attendify-ota-production-v1.0.1.zip"
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">ZIP Size (Bytes)</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={sizeBytes}
                  onChange={(e) => setSizeBytes(e.target.value)}
                  placeholder="1720480"
                  className="input-field"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">SHA-256 Checksum (64-hex)</label>
                <input
                  type="text"
                  required
                  value={sha256}
                  onChange={(e) => setSha256(e.target.value)}
                  placeholder="64-character lowercase SHA-256 hex"
                  className="input-field font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">ECDSA P-256 Signature (Base64)</label>
                <input
                  type="text"
                  required
                  value={ecdsaSignature}
                  onChange={(e) => setEcdsaSignature(e.target.value)}
                  placeholder="Base64 SHA256withECDSA signature"
                  className="input-field font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Min Native APK Version Code</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={minNativeVersionCode}
                  onChange={(e) => setMinNativeVersionCode(e.target.value)}
                  className="input-field"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Required Capacitor Plugins (comma-separated)</label>
                <input
                  type="text"
                  value={requiredPlugins}
                  onChange={(e) => setRequiredPlugins(e.target.value)}
                  className="input-field text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Release Notes</label>
              <input
                type="text"
                value={releaseNotes}
                onChange={(e) => setReleaseNotes(e.target.value)}
                placeholder="Performance optimization and UI fix"
                className="input-field"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <div className="flex flex-wrap gap-4 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={publishImmediately}
                    onChange={(e) => setPublishImmediately(e.target.checked)}
                    className="accent-[#4F46E5]"
                  />
                  <span>Publish immediately after signature verification</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isMandatory}
                    onChange={(e) => setIsMandatory(e.target.checked)}
                    className="accent-[#4F46E5]"
                  />
                  <span>Mark update priority high</span>
                </label>
              </div>
              <button type="submit" disabled={submittingOta} className="btn-primary">
                <PackageCheck className="w-4 h-4" />
                {submittingOta ? 'Verifying & Saving...' : 'Verify Signature & Register OTA'}
              </button>
            </div>
          </form>

          {/* OTA Release History & Rollout / Rollback Controls */}
          <div className="card-surface p-6 space-y-4">
            <h2 className="text-base font-bold">OTA Release History &amp; Rollback Controls</h2>
            {otaReleases.length === 0 ? (
              <p className="text-xs text-[#64748B]">No OTA releases published yet.</p>
            ) : (
              <div className="space-y-3">
                {otaReleases.map((rel) => (
                  <div
                    key={rel.id}
                    className="p-4 rounded-xl elevated-surface flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold uppercase text-[10px] ${
                            rel.channel === 'production'
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-[#059669]'
                              : 'bg-indigo-50 dark:bg-indigo-950/50 text-[#4F46E5] dark:text-[#818CF8]'
                          }`}
                        >
                          {rel.channel}
                        </span>
                        <span className="font-bold text-sm text-[#0F172A] dark:text-[#FAFAFA]">
                          v{rel.bundle_version} (Code #{rel.bundle_version_code})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-semibold text-[10px] ${
                            rel.status === 'published'
                              ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300'
                              : rel.status === 'rolled_back'
                              ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                              : 'bg-slate-200 dark:bg-[#27272A] text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {rel.status.toUpperCase()} &middot; {rel.rollout_percent}% rollout
                        </span>
                      </div>
                      <p className="text-[#64748B] dark:text-[#A1A1AA] truncate">
                        Min APK Build {rel.min_native_version_code} &middot; {(rel.size_bytes / 1024).toFixed(1)} KB &middot; SHA-256: {rel.sha256.slice(0, 16)}...
                      </p>
                      {rel.release_notes && <p className="text-[#0F172A] dark:text-[#FAFAFA]">{rel.release_notes}</p>}
                      {rel.rollback_reason && (
                        <p className="text-[#DC2626] font-medium flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          {rel.rollback_reason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {rel.status === 'published' && (
                        <>
                          {[10, 50, 100].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              disabled={mutatingId === rel.id || rel.rollout_percent === pct}
                              onClick={() => void handleStatusChange(rel, 'rollout', { rolloutPercent: pct })}
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                                rel.rollout_percent === pct
                                  ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                                  : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B] hover:text-[#0F172A]'
                              }`}
                            >
                              {pct}%
                            </button>
                          ))}
                          <button
                            type="button"
                            disabled={mutatingId === rel.id}
                            onClick={() => setRollbackTarget(rel)}
                            className="btn-secondary text-[11px] text-[#DC2626]"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Emergency Rollback
                          </button>
                        </>
                      )}
                      {rel.status === 'draft' && (
                        <button
                          type="button"
                          disabled={mutatingId === rel.id}
                          onClick={() => void handleStatusChange(rel, 'publish')}
                          className="btn-primary text-[11px]"
                        >
                          Publish
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Device OTA Telemetry Log */}
          <div className="card-surface p-6 space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2">
              <History className="w-4 h-4 text-[#4F46E5]" />
              Recent Device OTA Update Events
            </h2>
            {(data?.deviceEvents ?? []).length === 0 ? (
              <p className="text-xs text-[#64748B]">No OTA device events recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]">
                    <tr>
                      <th className="py-2 pr-3">Channel</th>
                      <th className="py-2 pr-3">Event</th>
                      <th className="py-2 pr-3">Version</th>
                      <th className="py-2 pr-3">Device</th>
                      <th className="py-2 pr-3">Details</th>
                      <th className="py-2">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                    {(data?.deviceEvents ?? []).map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2 pr-3 font-semibold uppercase">{ev.channel}</td>
                        <td className="py-2 pr-3">
                          <span
                            className={`font-semibold uppercase ${
                              ev.event_type === 'confirmed'
                                ? 'text-[#059669]'
                                : ev.event_type === 'rolled_back' || ev.event_type === 'rejected'
                                ? 'text-[#DC2626]'
                                : 'text-[#4F46E5] dark:text-[#818CF8]'
                            }`}
                          >
                            {ev.event_type}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono">
                          #{ev.from_bundle_code} &rarr; v{ev.target_bundle_version} (#{ev.target_bundle_code})
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px]">{ev.device_id.slice(0, 14)}</td>
                        <td className="py-2 pr-3 text-[#64748B] max-w-xs truncate">{ev.details ?? '-'}</td>
                        <td className="py-2 text-[#64748B]">
                          {new Date(ev.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <Modal
        isOpen={Boolean(rollbackTarget)}
        onClose={() => !mutatingId && setRollbackTarget(null)}
        title={`Emergency Rollback: ${rollbackTarget?.channel ?? ''} v${rollbackTarget?.bundle_version ?? ''}`}
        subtitle="Devices checking in or active on this OTA version will automatically revert to bundled APK assets / last-known-good bundle."
        footer={
          <>
            <button type="button" onClick={() => setRollbackTarget(null)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              disabled={Boolean(mutatingId)}
              onClick={() =>
                rollbackTarget &&
                void handleStatusChange(rollbackTarget, 'rollback', {
                  reason: rollbackReason.trim() || 'Emergency rollback triggered by Administrator.',
                })
              }
              className="btn-primary bg-[#DC2626] hover:bg-red-700"
            >
              Confirm Emergency Rollback
            </button>
          </>
        }
      >
        <div>
          <label className="block text-xs font-semibold mb-1">Rollback Reason (logged in audit history)</label>
          <textarea
            rows={3}
            value={rollbackReason}
            onChange={(e) => setRollbackReason(e.target.value)}
            placeholder="Describe why this OTA bundle is being halted and rolled back..."
            className="input-field"
          />
        </div>
      </Modal>
    </div>
  );
}
