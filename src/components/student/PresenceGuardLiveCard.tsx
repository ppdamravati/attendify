import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { extractPresenceTokenClient } from '../../utils/presence';
import { getDeviceFingerprint } from '../../utils/security';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

const LazyPresenceGuardScannerModal = lazy(() =>
  import('./PresenceGuardScannerModal').then((m) => ({ default: m.PresenceGuardScannerModal }))
);

interface ActivePresenceSession {
  id: string;
  subject_id: string;
  division_id: string;
  batch_id: string | null;
  session_date: string;
  lecture_type: string;
  started_at?: string | null;
  expires_at: string;
  rotation_seconds: number;
  teacher_notes?: string | null;
  subject?: { id: string; code: string; name: string } | null;
  teacher?: { id: string; profile?: { full_name?: string } | null } | null;
  time_slot?: { id: string; label?: string } | null;
}

interface CampusPolicyInfo {
  enablePresenceGuard: boolean;
  campusName: string;
  geofencingEnabled: boolean;
  radiusMeters: number;
  maxAccuracyMeters: number;
  rotationSeconds: number;
}

interface ActivePresenceResponse {
  ok: boolean;
  presenceGuardEnabled: boolean;
  serverNowMs: number;
  activeSession: ActivePresenceSession | null;
  myCheckin: {
    id: string;
    verification_status: 'verified' | 'pending_teacher' | 'assisted_verified' | 'rejected';
    verification_method?: string;
    distance_meters?: number | null;
    failure_reason?: string | null;
    checked_in_at: string;
  } | null;
  deviceStatus: {
    state: 'approved' | 'unregistered_eligible' | 'limit_reached_needs_approval' | 'untrusted_login_required';
    deviceId: string | null;
  };
  campusPolicy: CampusPolicyInfo;
}

type GpsState =
  | { status: 'idle' }
  | { status: 'acquiring' }
  | { status: 'ready'; lat: number; lng: number; accuracyMeters: number }
  | { status: 'error'; code: string; message: string };

const DISABLE_PRESENCE_GUARD_ENV = import.meta.env.VITE_DISABLE_PRESENCE_GUARD === 'true';

export function PresenceGuardLiveCard({
  initialQrFromUrl,
  showWhenIdle = false,
  onVerifiedSuccess,
}: {
  initialQrFromUrl?: string;
  showWhenIdle?: boolean;
  onVerifiedSuccess?: (info: { session_date: string; subject_code?: string | null; subject_name?: string | null }) => void;
}) {
  const { student } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [registeringDevice, setRegisteringDevice] = useState(false);
  const [showReplaceForm, setShowReplaceForm] = useState(false);
  const [replaceReason, setReplaceReason] = useState('');
  const [submittingReplace, setSubmittingReplace] = useState(false);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [attemptChallenge, setAttemptChallenge] = useState<string | null>(null);
  const [gps, setGps] = useState<GpsState>({ status: 'idle' });
  const [manualQr, setManualQr] = useState(() => (initialQrFromUrl ? extractPresenceTokenClient(initialQrFromUrl) : ''));
  const [scanBanner, setScanBanner] = useState<string | null>(null);
  const [submittingScan, setSubmittingScan] = useState(false);
  const [verifiedNotice, setVerifiedNotice] = useState<{
    checkinId: string | null;
    checkedInAt: string;
    subjectCode: string | null;
    subjectName: string | null;
    distanceMeters: number | null;
  } | null>(null);

  const [assistOpen, setAssistOpen] = useState(false);
  const [assistIssue, setAssistIssue] = useState('location_unavailable');
  const [assistReason, setAssistReason] = useState('');
  const [submittingAssist, setSubmittingAssist] = useState(false);

  const submittingLockRef = useRef(false);
  const lastSubmittedQrRef = useRef<string>('');

  const { data, isLoading, refetch } = useQuery<ActivePresenceResponse>({
    queryKey: ['presence', 'student', 'active', student?.id ?? 'anon'],
    enabled: Boolean(student?.id) && !DISABLE_PRESENCE_GUARD_ENV,
    staleTime: 18_000,
    refetchInterval: 28_000,
    queryFn: async () => {
      const res = await apiRequest<ActivePresenceResponse>('/api/presence/student/active', { method: 'GET' });
      if (!res.ok || !res.data) {
        throw new Error(res.error ?? 'Failed to inspect live attendance sessions.');
      }
      return res.data;
    },
  });

  useEffect(() => {
    if (data?.serverNowMs) {
      setServerOffsetMs(data.serverNowMs - Date.now());
    }
  }, [data?.serverNowMs]);

  useEffect(() => {
    if (!data?.activeSession) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [data?.activeSession]);

  const activeSession = data?.activeSession ?? null;
  const campusPolicy = data?.campusPolicy;
  const deviceStatus = data?.deviceStatus;
  const myCheckin = data?.myCheckin;

  const syncedNowMs = nowMs + serverOffsetMs;
  const expiresAtMs = activeSession ? new Date(activeSession.expires_at).getTime() : 0;
  const startedAtMs = activeSession?.started_at ? new Date(activeSession.started_at).getTime() : expiresAtMs - 120_000;
  const totalDurationMs = Math.max(30_000, expiresAtMs - startedAtMs);
  const remainingSec = activeSession ? Math.max(0, Math.ceil((expiresAtMs - syncedNowMs) / 1000)) : 0;
  const progressRatio = activeSession ? Math.max(0, Math.min(1, (expiresAtMs - syncedNowMs) / totalDurationMs)) : 0;
  const isExpired = Boolean(activeSession && remainingSec <= 0);
  const isAlreadyVerified =
    Boolean(verifiedNotice) ||
    myCheckin?.verification_status === 'verified' ||
    myCheckin?.verification_status === 'assisted_verified';

  useEffect(() => {
    if (isExpired && scannerOpen) {
      setScannerOpen(false);
    }
  }, [isExpired, scannerOpen]);

  const submitScannedQr = useCallback(
    async (rawQr: string, challengeOverride?: string, gpsOverride?: { lat: number; lng: number; accuracyMeters: number }) => {
      if (!activeSession || submittingLockRef.current) return;
      const cleanToken = extractPresenceTokenClient(rawQr);
      if (!cleanToken || cleanToken === lastSubmittedQrRef.current) return;

      const activeChallenge = challengeOverride || attemptChallenge;
      if (!activeChallenge) {
        setScanBanner('Preparing attendance challenge first...');
        return;
      }

      const activeGps = gpsOverride ?? (gps.status === 'ready' ? gps : null);
      if (campusPolicy?.geofencingEnabled && !activeGps) {
        setScanBanner('Fresh GPS verification is required before submitting.');
        return;
      }

      submittingLockRef.current = true;
      lastSubmittedQrRef.current = cleanToken;
      setSubmittingScan(true);
      setScanBanner(null);

      const res = await apiRequest<{
        ok: boolean;
        checkinId?: string | null;
        checkedInAt?: string | null;
        verificationStatus: string;
        subjectCode: string | null;
        subjectName: string | null;
        sessionDate: string;
        distanceMeters: number | null;
        code?: string;
      }>('/api/presence/student/checkin', {
        method: 'POST',
        body: {
          sessionId: activeSession.id,
          qrToken: cleanToken,
          attemptChallenge: activeChallenge,
          latitude: activeGps?.lat ?? null,
          longitude: activeGps?.lng ?? null,
          accuracyMeters: activeGps?.accuracyMeters ?? null,
          clientTimestampMs: Date.now(),
        },
      });

      setSubmittingScan(false);
      submittingLockRef.current = false;

      if (!res.ok) {
        const code = (res.data as { code?: string } | null)?.code;
        if (code === 'QR_EXPIRED') {
          lastSubmittedQrRef.current = '';
          setScanBanner('QR rotated just before verification. Hold steady — scanning the next 5s QR automatically.');
          return;
        }
        if (code === 'OUTSIDE_CAMPUS' || code === 'LOW_ACCURACY') {
          setScannerOpen(false);
          setScanBanner(res.error ?? 'Location verification failed.');
          showToast('Campus verification failed', { message: res.error ?? undefined, variant: 'error' });
          return;
        }
        setScanBanner(res.error ?? 'Verification failed. Check code or ask teacher for assistance.');
        showToast('Check-in rejected', { message: res.error ?? undefined, variant: 'error' });
        return;
      }

      // Trigger short haptic pulse ONLY after confirmed 200 OK database commit
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([40, 30, 80]);
        }
      } catch {
        // Ignore browsers blocking vibration API
      }

      setScannerOpen(false);
      setVerifiedNotice({
        checkinId: res.data?.checkinId ?? null,
        checkedInAt: res.data?.checkedInAt ?? new Date().toISOString(),
        subjectCode: res.data?.subjectCode ?? activeSession.subject?.code ?? null,
        subjectName: res.data?.subjectName ?? activeSession.subject?.name ?? null,
        distanceMeters: res.data?.distanceMeters ?? null,
      });
      showToast('Attendance verified cleanly!', { variant: 'success' });
      onVerifiedSuccess?.({
        session_date: res.data?.sessionDate ?? activeSession.session_date,
        subject_code: res.data?.subjectCode,
        subject_name: res.data?.subjectName,
      });
      void Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'student', 'overview'] }),
      ]);
    },
    [activeSession, attemptChallenge, campusPolicy?.geofencingEnabled, gps, onVerifiedSuccess, queryClient, refetch, showToast]
  );

  const handleRegisterInitialDevice = async () => {
    setRegisteringDevice(true);
    const res = await apiRequest<{ ok: boolean; code: string }>('/api/presence/student/devices/register-initial', {
      method: 'POST',
      body: { deviceFingerprint: getDeviceFingerprint().fingerprint },
    });
    setRegisteringDevice(false);
    if (!res.ok) {
      showToast('Device registration blocked', { message: res.error ?? undefined, variant: 'error' });
      void refetch();
      return;
    }
    showToast('Attendance device approved', { message: 'This browser is now bound as your verified attendance device.', variant: 'success' });
    void refetch();
  };

  const handleRequestReplacement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingReplace(true);
    const res = await apiRequest('/api/presence/student/devices/request-replacement', {
      method: 'POST',
      body: { reason: replaceReason.trim() },
    });
    setSubmittingReplace(false);
    if (!res.ok) {
      showToast('Request failed', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    setShowReplaceForm(false);
    setReplaceReason('');
    showToast('Device replacement request submitted', { message: 'Your class teacher or administrator can approve it shortly.', variant: 'success' });
    void refetch();
  };

  // Step 1-2: Request short-lived server challenge & fresh GPS reading BEFORE opening the 5-second QR scanner
  const handleStartLiveCheckin = async () => {
    if (!activeSession) return;
    setScanBanner(null);
    setPreparing(true);
    lastSubmittedQrRef.current = '';

    const prep = await apiRequest<{
      attemptChallenge: string;
      campusPolicy: CampusPolicyInfo;
      serverNowMs: number;
    }>('/api/presence/student/prepare', {
      method: 'POST',
      body: { sessionId: activeSession.id },
    });

    if (!prep.ok || !prep.data?.attemptChallenge) {
      setPreparing(false);
      setScanBanner(prep.error ?? 'Device verification failed before scanning.');
      showToast('Cannot start check-in', { message: prep.error ?? undefined, variant: 'error' });
      return;
    }

    setServerOffsetMs(prep.data.serverNowMs - Date.now());
    setAttemptChallenge(prep.data.attemptChallenge);

    if (!prep.data.campusPolicy.geofencingEnabled) {
      setPreparing(false);
      setGps({ status: 'idle' });
      setScannerOpen(true);
      if (manualQr) {
        void submitScannedQr(manualQr, prep.data.attemptChallenge);
      }
      return;
    }

    if (!navigator.geolocation) {
      setPreparing(false);
      setGps({ status: 'error', code: 'UNAVAILABLE', message: 'Geolocation is unsupported on this device/browser.' });
      setAssistOpen(true);
      return;
    }

    setGps({ status: 'acquiring' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPreparing(false);
        const acc = Math.round(pos.coords.accuracy || 999);
        setGps({
          status: 'ready',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: acc,
        });
        setScannerOpen(true);
        if (manualQr) {
          void submitScannedQr(manualQr, prep.data!.attemptChallenge, {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyMeters: acc,
          });
        }
      },
      (geoErr) => {
        setPreparing(false);
        const code =
          geoErr.code === 1
            ? 'PERMISSION_DENIED'
            : geoErr.code === 3
            ? 'TIMEOUT'
            : 'UNAVAILABLE';
        const message =
          code === 'PERMISSION_DENIED'
            ? 'Location permission was denied. Enable browser location access or request Teacher-Assisted Verification below.'
            : 'Unable to lock accurate campus GPS signal. Move near a window and retry or request Teacher-Assisted Verification.';
        setGps({ status: 'error', code, message });
        setAssistOpen(true);
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }
    );
  };

  const handleSubmitAssistRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setSubmittingAssist(true);
    const res = await apiRequest('/api/presence/student/assist-request', {
      method: 'POST',
      body: {
        sessionId: activeSession.id,
        issueType: assistIssue,
        reason: assistReason.trim(),
      },
    });
    setSubmittingAssist(false);
    if (!res.ok) {
      showToast('Failed to send exception request', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    setAssistOpen(false);
    setAssistReason('');
    showToast('Exception queued for your teacher', { variant: 'info' });
    void refetch();
  };

  if (DISABLE_PRESENCE_GUARD_ENV || (data && !data.presenceGuardEnabled)) {
    return null;
  }

  if (isLoading && !data) {
    return null;
  }

  if (!activeSession && !showWhenIdle) {
    return null;
  }

  const ringRadius = 32;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - progressRatio);

  const step1Done = deviceStatus?.state === 'approved';
  const step2Done =
    Boolean(isAlreadyVerified) ||
    !campusPolicy?.geofencingEnabled ||
    gps.status === 'ready';
  const step3Done = Boolean(isAlreadyVerified);
  const step4Done = Boolean(isAlreadyVerified);

  const verificationSteps = [
    { num: 1, label: 'Device', done: step1Done, active: !step1Done },
    { num: 2, label: 'Campus', done: step1Done && step2Done, active: step1Done && !step2Done },
    { num: 3, label: 'Scan QR', done: step3Done, active: step1Done && step2Done && !step3Done },
    { num: 4, label: 'Verified', done: step4Done, active: false },
  ];

  const displayRefId = verifiedNotice?.checkinId ?? myCheckin?.id ?? null;
  const displayCheckedAt = verifiedNotice?.checkedInAt ?? myCheckin?.checked_in_at ?? null;

  return (
    <div className="card-surface p-5 border-l-4 border-l-[#4F46E5] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
              Attendify PresenceGuard Live
            </p>
            <h2 className="text-base font-bold">
              {activeSession
                ? `${activeSession.subject?.code ?? ''} — ${activeSession.subject?.name ?? 'Live Lecture'}`
                : 'Live Classroom Attendance Standby'}
            </h2>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          className="btn-secondary text-xs px-2.5 py-1.5"
          title="Refresh live session status"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Sync
        </button>
      </div>

      {/* 4-Step Verification Progress Stepper */}
      <div className="grid grid-cols-4 gap-1.5" aria-label="PresenceGuard verification progress">
        {verificationSteps.map((step) => (
          <div
            key={step.num}
            className={`px-1.5 sm:px-2 py-1.5 rounded-lg border text-[10px] sm:text-[11px] font-semibold flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 transition-colors text-center ${
              step.done
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-[#059669]'
                : step.active
                ? 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-[#4F46E5] dark:text-[#818CF8]'
                : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B] dark:text-[#A1A1AA]'
            }`}
          >
            <span className="w-4 h-4 rounded-full bg-current/10 inline-flex items-center justify-center text-[10px] shrink-0">
              {step.done ? '✓' : step.num}
            </span>
            <span className="leading-tight">{step.label}</span>
          </div>
        ))}
      </div>

      {/* Approved Attendance Device Status Row */}
      <div className="p-3 rounded-xl elevated-surface flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-[#4F46E5] shrink-0" />
          <div>
            <p className="font-semibold">
              {deviceStatus?.state === 'approved'
                ? 'Approved Attendance Device Verified'
                : deviceStatus?.state === 'unregistered_eligible'
                ? 'This trusted browser is not yet registered for Attendance'
                : deviceStatus?.state === 'limit_reached_needs_approval'
                ? 'Attendance Device Limit Reached — Replacement Approval Required'
                : 'Trusted Device Verification Needed'}
            </p>
            <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
              {campusPolicy?.geofencingEnabled
                ? `Campus Geofence: ${campusPolicy.campusName} (${campusPolicy.radiusMeters}m radius · max GPS accuracy ${campusPolicy.maxAccuracyMeters}m)`
                : 'Campus geofencing optional · 5-second rotating cryptographic QR enforced'}
            </p>
          </div>
        </div>

        {deviceStatus?.state === 'unregistered_eligible' && (
          <button
            type="button"
            disabled={registeringDevice}
            onClick={() => void handleRegisterInitialDevice()}
            className="btn-primary text-xs px-3 py-1.5"
          >
            {registeringDevice ? 'Registering...' : 'Register This Device'}
          </button>
        )}

        {deviceStatus?.state === 'limit_reached_needs_approval' && (
          <button
            type="button"
            onClick={() => setShowReplaceForm((v) => !v)}
            className="btn-secondary text-xs px-3 py-1.5"
          >
            Request Replacement Approval
          </button>
        )}
      </div>

      {showReplaceForm && (
        <form onSubmit={handleRequestReplacement} className="p-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 space-y-2 text-xs">
          <p className="font-semibold">Request Teacher / Admin Approval for New Attendance Device</p>
          <input
            type="text"
            required
            minLength={6}
            value={replaceReason}
            onChange={(e) => setReplaceReason(e.target.value)}
            placeholder="e.g., Replaced phone / primary college laptop formatted"
            className="input-field text-xs"
          />
          <div className="flex gap-2">
            <button type="submit" disabled={submittingReplace} className="btn-primary text-xs py-1.5">
              {submittingReplace ? 'Submitting...' : 'Submit Approval Request'}
            </button>
            <button type="button" onClick={() => setShowReplaceForm(false)} className="btn-secondary text-xs py-1.5">
              Cancel
            </button>
          </div>
        </form>
      )}

      {!activeSession ? (
        <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
          No active PresenceGuard session is currently open for your division. When your teacher starts live attendance, it will appear automatically here and on your dashboard.
        </p>
      ) : isAlreadyVerified ? (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-start gap-3 animate-fadeIn">
          <CheckCircle2 className="w-8 h-8 text-[#059669] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#059669]">
              Attendance Verified for {verifiedNotice?.subjectCode ?? activeSession.subject?.code}
            </p>
            <p className="text-xs text-[#64748B] dark:text-[#A1A1AA] mt-0.5">
              {myCheckin?.verification_method === 'teacher_assisted'
                ? 'Verified via Teacher-Assisted Exception Review.'
                : 'Verified across Approved Device, Campus Geofence, and 5-second Cryptographic QR.'}
              {(verifiedNotice?.distanceMeters ?? myCheckin?.distance_meters) !== null &&
                (verifiedNotice?.distanceMeters ?? myCheckin?.distance_meters) !== undefined &&
                ` (${verifiedNotice?.distanceMeters ?? myCheckin?.distance_meters}m from campus center)`}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
              {displayCheckedAt && <span>At: {new Date(displayCheckedAt).toLocaleTimeString()}</span>}
              {displayRefId && <span>Ref: PG-{displayRefId.slice(0, 8).toUpperCase()}</span>}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Active Session Summary + Animated Main Countdown Ring */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 text-xs">
              <p className="text-sm font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
                Faculty: {activeSession.teacher?.profile?.full_name ?? 'Course Faculty'}
                {activeSession.time_slot?.label && ` · ${activeSession.time_slot.label}`}
              </p>
              <p className="text-[#64748B]">
                {activeSession.lecture_type} · Rotates every {activeSession.rotation_seconds ?? 5}s
              </p>
              {myCheckin?.verification_status === 'pending_teacher' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-[#D97706] font-semibold">
                  <Clock className="w-3 h-3" /> Teacher-Assisted Request Queued
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <div className="relative w-20 h-20 flex items-center justify-center">
                <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80">
                  <circle cx="40" cy="40" r={ringRadius} stroke="currentColor" strokeWidth="6" fill="none" className="text-slate-200 dark:text-zinc-800" />
                  <circle
                    cx="40"
                    cy="40"
                    r={ringRadius}
                    stroke={isExpired ? '#DC2626' : '#4F46E5'}
                    strokeWidth="6"
                    strokeLinecap="round"
                    fill="none"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                    className="transition-all duration-700"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center tabular-metrics">
                  <span className={`text-sm font-bold ${isExpired ? 'text-[#DC2626]' : ''}`}>
                    {Math.floor(remainingSec / 60)}:{String(remainingSec % 60).padStart(2, '0')}
                  </span>
                  <span className="text-[9px] text-[#64748B]">LEFT</span>
                </div>
              </div>
            </div>
          </div>

          {/* Geofence GPS status feedback & clear recovery */}
          {gps.status === 'error' && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs space-y-2">
              <div className="flex items-start gap-2 text-[#DC2626] dark:text-red-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Location Verification Notice</p>
                  <p>{gps.message}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void handleStartLiveCheckin()} className="btn-secondary text-xs py-1">
                  <MapPin className="w-3.5 h-3.5" /> Retry GPS Lock
                </button>
                <button type="button" onClick={() => setAssistOpen(true)} className="btn-secondary text-xs py-1">
                  Request Teacher-Assisted Check-In
                </button>
              </div>
            </div>
          )}

          {scanBanner && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{scanBanner}</span>
            </div>
          )}

          {isExpired ? (
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-zinc-900 text-xs text-[#64748B] flex items-center justify-between gap-2">
              <span>Live session window expired. Ask your teacher if an extension or assisted resolution is open.</span>
              <button type="button" onClick={() => setAssistOpen(true)} className="btn-secondary text-xs py-1 shrink-0">
                Request Assistance
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={preparing || deviceStatus?.state !== 'approved'}
                onClick={() => void handleStartLiveCheckin()}
                className="btn-primary flex-1 min-w-[200px]"
              >
                {preparing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {gps.status === 'acquiring' ? 'Locking Campus GPS Before Scanner...' : 'Preparing Session...'}
                  </>
                ) : (
                  <>
                    <QrCode className="w-4 h-4" />
                    Scan QR &amp; Check In
                  </>
                )}
              </button>
              <button type="button" onClick={() => setAssistOpen((v) => !v)} className="btn-secondary text-xs">
                <HelpCircle className="w-4 h-4" />
                Teacher-Assisted Check-In
              </button>
            </div>
          )}

          {/* Lazy-Loaded Full-Screen Camera Scanner Modal (opens only after Device + GPS preflight) */}
          {scannerOpen && !isExpired && (
            <Suspense
              fallback={
                <div className="fixed inset-0 z-50 bg-zinc-950/90 text-white flex items-center justify-center gap-2 text-sm">
                  <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
                  Loading secure QR camera scanner...
                </div>
              }
            >
              <LazyPresenceGuardScannerModal
                open={scannerOpen && !isExpired}
                subjectLabel={`${activeSession.subject?.code ?? ''} — ${activeSession.subject?.name ?? 'Live Lecture'}`}
                remainingSec={remainingSec}
                gpsAccuracyMeters={gps.status === 'ready' ? gps.accuracyMeters : null}
                geofencingEnabled={Boolean(campusPolicy?.geofencingEnabled)}
                submittingScan={submittingScan}
                scanBanner={scanBanner}
                manualQr={manualQr}
                onManualQrChange={setManualQr}
                onSubmitToken={(raw) => {
                  lastSubmittedQrRef.current = '';
                  void submitScannedQr(raw);
                }}
                onClose={() => setScannerOpen(false)}
                onRequestAssist={() => {
                  setScannerOpen(false);
                  setAssistOpen(true);
                }}
              />
            </Suspense>
          )}

          {assistOpen && (
            <form onSubmit={handleSubmitAssistRequest} className="p-3 rounded-xl elevated-surface space-y-2.5 text-xs">
              <p className="font-semibold">Request Teacher-Assisted Verification (Logged to Audit Trail)</p>
              <select
                value={assistIssue}
                onChange={(e) => setAssistIssue(e.target.value)}
                className="input-field text-xs"
              >
                <option value="location_unavailable">GPS signal unavailable indoors</option>
                <option value="low_accuracy">Location accuracy exceeds limit (&gt;{campusPolicy?.maxAccuracyMeters ?? 100}m)</option>
                <option value="permission_denied">Browser location or camera permission blocked</option>
                <option value="device_pending">Device replacement pending approval</option>
              </select>
              <input
                type="text"
                required
                minLength={5}
                value={assistReason}
                onChange={(e) => setAssistReason(e.target.value)}
                placeholder="Briefly state your reason & seat/row for teacher verification..."
                className="input-field text-xs"
              />
              <div className="flex gap-2">
                <button type="submit" disabled={submittingAssist} className="btn-primary text-xs py-1.5">
                  {submittingAssist ? 'Sending...' : 'Send Assist Request'}
                </button>
                <button type="button" onClick={() => setAssistOpen(false)} className="btn-secondary text-xs py-1.5">
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
