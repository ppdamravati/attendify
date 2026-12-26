import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  WifiOff,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { apiRequest } from '../../utils/apiClient';
import {
  acquireFreshNativeLocation,
  getNativeDeviceKeyInfo,
  isNativeAndroid,
  signNativeKeystoreChallenge,
  triggerNativeHaptic,
} from '../../lib/native';
import { extractPresenceTokenClient } from '../../utils/presence';
import { getDeviceFingerprint } from '../../utils/security';
import { useAuth } from '../../contexts/AuthContext';
import { useConnectivity } from '../../contexts/ConnectivityContext';
import { useToast } from '../../contexts/ToastContext';

const LazyPresenceGuardScannerModal = lazy(() =>
  import('./PresenceGuardScannerModal').then((m) => ({ default: m.PresenceGuardScannerModal }))
);
const LazyStudentPresenceMap = lazy(() =>
  import('./StudentPresenceMap').then((m) => ({ default: m.StudentPresenceMap }))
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
  campusLatitude?: number | null;
  campusLongitude?: number | null;
  radiusMeters: number;
  maxAccuracyMeters: number;
  rotationSeconds: number;
}

interface ActivePresenceResponse {
  ok: boolean;
  presenceGuardEnabled: boolean;
  serverNowMs: number;
  activeSession: ActivePresenceSession | null;
  recentlyEndedSession?: {
    id: string;
    subjectCode?: string | null;
    subjectName?: string | null;
    expiresAt: string;
    closedByTeacher: boolean;
  } | null;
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
    mode?: 'android_keystore' | 'web_cookie';
    deviceBindChallenge?: string;
  };
  campusPolicy: CampusPolicyInfo;
}

type GpsState =
  | { status: 'idle' }
  | { status: 'acquiring' }
  | { status: 'ready'; lat: number; lng: number; accuracyMeters: number; isMockLocation?: boolean }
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
  const { student, nativeKeystoreKeyId } = useAuth();
  const { isOnline } = useConnectivity();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isVisible, setIsVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const [manualSyncing, setManualSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number | null>(null);
  const [registeringDevice, setRegisteringDevice] = useState(false);
  const [showReplaceForm, setShowReplaceForm] = useState(false);
  const [replaceReason, setReplaceReason] = useState('');
  const [submittingReplace, setSubmittingReplace] = useState(false);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [attemptChallenge, setAttemptChallenge] = useState<string | null>(null);
  const [deviceAssertionSig, setDeviceAssertionSig] = useState<{ keystoreKeyId: string; signatureBase64: string } | null>(null);
  const [gps, setGps] = useState<GpsState>({ status: 'idle' });
  const [manualQr, setManualQr] = useState(() => (initialQrFromUrl ? extractPresenceTokenClient(initialQrFromUrl) : ''));
  const [scanBanner, setScanBanner] = useState<string | null>(null);
  const [submittingScan, setSubmittingScan] = useState(false);
  const [verifiedNotice, setVerifiedNotice] = useState<{
    sessionId: string;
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
  const manualSyncLockRef = useRef(false);

  const queryKey = useMemo(
    () => ['presence', 'student', 'active', student?.id ?? 'anon', nativeKeystoreKeyId ?? 'web'] as const,
    [student?.id, nativeKeystoreKeyId]
  );

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery<ActivePresenceResponse>({
    queryKey,
    enabled: Boolean(student?.id) && !DISABLE_PRESENCE_GUARD_ENV && isOnline,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      if (!isVisible || !isOnline) return false;
      const hasLive = Boolean(query.state.data?.activeSession);
      return showWhenIdle || hasLive ? 6_000 : 15_000;
    },
    queryFn: async () => {
      const qs = nativeKeystoreKeyId ? `?keystoreKeyId=${encodeURIComponent(nativeKeystoreKeyId)}` : '';
      const res = await apiRequest<ActivePresenceResponse>(`/api/presence/student/active${qs}`, {
        method: 'GET',
        bypassDedupe: true,
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error ?? 'Failed to synchronize live attendance sessions.');
      }
      setLastSyncedAtMs(Date.now());
      setSyncNotice(null);
      return res.data;
    },
  });

  const handleManualSync = useCallback(
    async (opts?: { silent?: boolean; forceBypassCache?: boolean }) => {
      if (!student?.id || DISABLE_PRESENCE_GUARD_ENV) return;
      if (manualSyncLockRef.current) return;
      if (!navigator.onLine) {
        if (!opts?.silent) {
          showToast('You are offline', { message: 'Reconnect to internet to synchronize live attendance.', variant: 'error' });
        }
        return;
      }

      manualSyncLockRef.current = true;
      setManualSyncing(true);
      setSyncNotice(null);
      try {
        // Trigger background Service Worker check so installed PWAs receive updated bundles promptly
        if (!opts?.silent && 'serviceWorker' in navigator) {
          void navigator.serviceWorker.getRegistration().then((reg) => reg?.update()).catch(() => {});
        }

        const params = new URLSearchParams();
        if (opts?.forceBypassCache !== false) {
          params.set('sync', '1');
          params.set('_t', String(Date.now()));
        }
        if (nativeKeystoreKeyId) {
          params.set('keystoreKeyId', nativeKeystoreKeyId);
        }
        const qs = params.toString() ? `?${params.toString()}` : '';
        await queryClient.cancelQueries({ queryKey });
        const res = await apiRequest<ActivePresenceResponse>(`/api/presence/student/active${qs}`, {
          method: 'GET',
          bypassDedupe: true,
        });
        if (!res.ok || !res.data) {
          const msg = res.error ?? 'Unable to synchronize live classroom attendance.';
          setSyncNotice(msg);
          if (!opts?.silent) {
            showToast('Sync failed', { message: msg, variant: 'error' });
          }
          return;
        }
        queryClient.setQueryData(queryKey, res.data);
        setLastSyncedAtMs(Date.now());
        if (!opts?.silent) {
          showToast(
            res.data.activeSession ? 'Live attendance session synced' : 'Synced — awaiting teacher session',
            { variant: res.data.activeSession ? 'success' : 'info' }
          );
        }
      } finally {
        setManualSyncing(false);
        manualSyncLockRef.current = false;
      }
    },
    [queryClient, queryKey, showToast, student?.id, nativeKeystoreKeyId]
  );

  // Foreground resume, PWA focus, and network reconnect auto-synchronization
  useEffect(() => {
    if (!student?.id || DISABLE_PRESENCE_GUARD_ENV) return;
    const onVisibility = () => {
      const visible = document.visibilityState !== 'hidden';
      setIsVisible(visible);
      if (visible) {
        void handleManualSync({ silent: true, forceBypassCache: true });
      }
    };
    const onFocus = () => {
      setIsVisible(true);
      void handleManualSync({ silent: true, forceBypassCache: true });
    };
    const onOnline = () => {
      void handleManualSync({ silent: true, forceBypassCache: true });
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [handleManualSync, student?.id]);

  // Authorized non-sensitive Supabase Realtime broadcast subscription on live deployments
  // (skipped cleanly on loopback/offline test hosts so adaptive foreground polling handles discovery without DNS noise)
  useEffect(() => {
    const isLoopback =
      typeof window !== 'undefined' &&
      (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    if (import.meta.env.VITE_AMPLIFY === 'true' || !isSupabaseConfigured || !student?.division_id || DISABLE_PRESENCE_GUARD_ENV || !isOnline || isLoopback) {
      return;
    }
    const channel = supabase
      .channel(`pg-division-${student.division_id}`)
      .on('broadcast', { event: 'session_update' }, () => {
        void handleManualSync({ silent: true, forceBypassCache: true });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [handleManualSync, isOnline, student?.division_id]);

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
  const isAlreadyVerified = Boolean(
    activeSession &&
      ((verifiedNotice && verifiedNotice.sessionId === activeSession.id) ||
        myCheckin?.verification_status === 'verified' ||
        myCheckin?.verification_status === 'assisted_verified')
  );

  useEffect(() => {
    if (isExpired && scannerOpen) {
      setScannerOpen(false);
    }
  }, [isExpired, scannerOpen]);

  const submitScannedQr = useCallback(
    async (
      rawQr: string,
      challengeOverride?: string,
      gpsOverride?: { lat: number; lng: number; accuracyMeters: number; isMockLocation?: boolean },
      sigOverride?: { keystoreKeyId: string; signatureBase64: string } | null
    ) => {
      if (!activeSession || submittingLockRef.current) return;
      if (!isOnline) {
        setScanBanner('Offline attendance submission is disabled. Reconnect to internet.');
        void triggerNativeHaptic('error');
        return;
      }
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

      const activeSig = sigOverride !== undefined ? sigOverride : deviceAssertionSig;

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
          keystoreKeyId: activeSig?.keystoreKeyId ?? nativeKeystoreKeyId ?? undefined,
          deviceSignature: activeSig?.signatureBase64 ?? undefined,
          latitude: activeGps?.lat ?? null,
          longitude: activeGps?.lng ?? null,
          accuracyMeters: activeGps?.accuracyMeters ?? null,
          isMockLocation: Boolean(activeGps?.isMockLocation),
          clientTimestampMs: Date.now(),
        },
      });

      setSubmittingScan(false);
      submittingLockRef.current = false;

      if (!res.ok) {
        const code = (res.data as { code?: string } | null)?.code;
        if (code === 'QR_EXPIRED') {
          lastSubmittedQrRef.current = '';
          void triggerNativeHaptic('warning');
          setScanBanner('QR rotated just before verification. Hold steady — scanning the next 5s QR automatically.');
          return;
        }
        if (code === 'OUTSIDE_CAMPUS' || code === 'LOW_ACCURACY' || code === 'MOCK_LOCATION_SUSPECTED') {
          setScannerOpen(false);
          void triggerNativeHaptic('error');
          setScanBanner(res.error ?? 'Location verification failed.');
          showToast('Campus verification failed', { message: res.error ?? undefined, variant: 'error' });
          return;
        }
        void triggerNativeHaptic('error');
        setScanBanner(res.error ?? 'Verification failed. Check code or ask teacher for assistance.');
        showToast('Check-in rejected', { message: res.error ?? undefined, variant: 'error' });
        return;
      }

      void triggerNativeHaptic('success');

      setScannerOpen(false);
      setVerifiedNotice({
        sessionId: activeSession.id,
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
    [
      activeSession,
      attemptChallenge,
      campusPolicy?.geofencingEnabled,
      deviceAssertionSig,
      gps,
      isOnline,
      nativeKeystoreKeyId,
      onVerifiedSuccess,
      queryClient,
      refetch,
      showToast,
    ]
  );

  const handleRegisterInitialDevice = async () => {
    setRegisteringDevice(true);
    let body: Record<string, unknown> = { deviceFingerprint: getDeviceFingerprint().fingerprint };
    if (isNativeAndroid()) {
      const bindChallenge = data?.deviceStatus?.deviceBindChallenge;
      if (!bindChallenge) {
        setRegisteringDevice(false);
        showToast('Sync required', { message: 'Tap Sync first to obtain a fresh device registration challenge.', variant: 'error' });
        return;
      }
      const signed = await signNativeKeystoreChallenge(bindChallenge).catch(() => null);
      if (!signed) {
        setRegisteringDevice(false);
        showToast('Android Keystore error', { message: 'Unable to sign device proof using Android Keystore.', variant: 'error' });
        return;
      }
      body = {
        deviceBindChallenge: bindChallenge,
        keystoreKeyId: signed.keystoreKeyId,
        publicKeySpkiBase64: signed.publicKeySpkiBase64,
        signatureBase64: signed.signatureBase64,
        hardwareBacked: signed.hardwareBacked,
        securityLevel: signed.securityLevel,
        deviceLabel: signed.deviceLabel,
      };
    }

    const res = await apiRequest<{ ok: boolean; code: string }>('/api/presence/student/devices/register-initial', {
      method: 'POST',
      body,
    });
    setRegisteringDevice(false);
    if (!res.ok) {
      void triggerNativeHaptic('error');
      showToast('Device registration blocked', { message: res.error ?? undefined, variant: 'error' });
      void refetch();
      return;
    }
    void triggerNativeHaptic('success');
    showToast('Attendance device approved', {
      message: isNativeAndroid()
        ? 'This Android device is cryptographically bound via Android Keystore.'
        : 'This browser is now bound as your verified attendance device.',
      variant: 'success',
    });
    void refetch();
  };

  const handleRequestReplacement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingReplace(true);
    const keyInfo = isNativeAndroid() ? await getNativeDeviceKeyInfo() : null;
    const res = await apiRequest('/api/presence/student/devices/request-replacement', {
      method: 'POST',
      body: {
        reason: replaceReason.trim(),
        keystoreKeyId: keyInfo?.keystoreKeyId ?? nativeKeystoreKeyId ?? undefined,
        deviceLabel: keyInfo?.deviceLabel,
      },
    });
    setSubmittingReplace(false);
    if (!res.ok) {
      showToast('Request failed', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    setShowReplaceForm(false);
    setReplaceReason('');
    void triggerNativeHaptic('success');
    showToast('Device replacement request submitted', { message: 'Your class teacher or administrator can approve it shortly.', variant: 'success' });
    void refetch();
  };

  // Step 1-2: Request short-lived server challenge, Keystore ECDSA signature, & fresh GPS BEFORE scanner
  const handleStartLiveCheckin = async () => {
    if (!activeSession) return;
    if (!isOnline) {
      showToast('You are offline', { message: 'Offline attendance submission is disabled.', variant: 'error' });
      void triggerNativeHaptic('error');
      return;
    }
    setScanBanner(null);
    setPreparing(true);
    lastSubmittedQrRef.current = '';

    const keyInfo = isNativeAndroid() ? await getNativeDeviceKeyInfo() : null;
    const activeKeyId = keyInfo?.keystoreKeyId ?? nativeKeystoreKeyId ?? undefined;

    const prep = await apiRequest<{
      attemptChallenge: string;
      campusPolicy: CampusPolicyInfo;
      serverNowMs: number;
    }>('/api/presence/student/prepare', {
      method: 'POST',
      body: {
        sessionId: activeSession.id,
        keystoreKeyId: activeKeyId,
      },
    });

    if (!prep.ok || !prep.data?.attemptChallenge) {
      setPreparing(false);
      void triggerNativeHaptic('error');
      setScanBanner(prep.error ?? 'Device verification failed before scanning.');
      showToast('Cannot start check-in', { message: prep.error ?? undefined, variant: 'error' });
      return;
    }

    let nextSig: { keystoreKeyId: string; signatureBase64: string } | null = null;
    if (isNativeAndroid()) {
      const signed = await signNativeKeystoreChallenge(prep.data.attemptChallenge).catch(() => null);
      if (!signed) {
        setPreparing(false);
        void triggerNativeHaptic('error');
        setScanBanner('Unable to verify hardware Android Keystore signature.');
        return;
      }
      nextSig = { keystoreKeyId: signed.keystoreKeyId, signatureBase64: signed.signatureBase64 };
      setDeviceAssertionSig(nextSig);
    }

    setServerOffsetMs(prep.data.serverNowMs - Date.now());
    setAttemptChallenge(prep.data.attemptChallenge);

    if (!prep.data.campusPolicy.geofencingEnabled) {
      setPreparing(false);
      setGps({ status: 'idle' });
      void triggerNativeHaptic('light');
      setScannerOpen(true);
      if (manualQr) {
        void submitScannedQr(manualQr, prep.data.attemptChallenge, undefined, nextSig);
      }
      return;
    }

    setGps({ status: 'acquiring' });
    try {
      const loc = await acquireFreshNativeLocation();
      setPreparing(false);
      const acc = Math.round(loc.accuracyMeters || 999);
      const readyGps = {
        status: 'ready' as const,
        lat: loc.latitude,
        lng: loc.longitude,
        accuracyMeters: acc,
        isMockLocation: Boolean(loc.isMockLocation),
      };
      setGps(readyGps);

      if (loc.isMockLocation) {
        void triggerNativeHaptic('error');
        setScanBanner('Mock location provider detected. Disable mock GPS apps or ask your teacher for assisted check-in.');
        showToast('Mock location detected', { variant: 'error' });
        return;
      }

      if (acc > prep.data.campusPolicy.maxAccuracyMeters) {
        void triggerNativeHaptic('warning');
        setScanBanner(
          `GPS accuracy (±${acc}m) is looser than campus threshold (${prep.data.campusPolicy.maxAccuracyMeters}m). Move near a window and retry or request assistance.`
        );
      } else {
        void triggerNativeHaptic('light');
      }

      setScannerOpen(true);
      if (manualQr) {
        void submitScannedQr(manualQr, prep.data.attemptChallenge, readyGps, nextSig);
      }
    } catch (geoErr) {
      setPreparing(false);
      void triggerNativeHaptic('error');
      const errMsg = geoErr instanceof Error ? geoErr.message : String(geoErr);
      const code = /denied/i.test(errMsg) ? 'PERMISSION_DENIED' : /timeout/i.test(errMsg) ? 'TIMEOUT' : 'UNAVAILABLE';
      setGps({
        status: 'error',
        code,
        message:
          code === 'PERMISSION_DENIED'
            ? 'Location permission denied. Enable precise location access or request Teacher-Assisted Verification below.'
            : 'Unable to lock accurate campus GPS signal. Move near a window and retry or request Teacher-Assisted Verification.',
      });
      setAssistOpen(true);
    }
  };

  const handleLocatePreview = async () => {
    setGps({ status: 'acquiring' });
    try {
      const loc = await acquireFreshNativeLocation();
      setGps({
        status: 'ready',
        lat: loc.latitude,
        lng: loc.longitude,
        accuracyMeters: Math.round(loc.accuracyMeters || 999),
        isMockLocation: Boolean(loc.isMockLocation),
      });
    } catch (geoErr) {
      const errMsg = geoErr instanceof Error ? geoErr.message : String(geoErr);
      const code = /denied/i.test(errMsg) ? 'PERMISSION_DENIED' : /timeout/i.test(errMsg) ? 'TIMEOUT' : 'UNAVAILABLE';
      setGps({
        status: 'error',
        code,
        message:
          code === 'PERMISSION_DENIED'
            ? 'Location permission denied. Enable precise location access or request Teacher-Assisted Verification below.'
            : 'Unable to lock accurate campus GPS signal. Move near a window and retry.',
      });
    }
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

  if (isLoading && !data && !showWhenIdle) {
    return null;
  }

  if (!activeSession && !showWhenIdle && !isError && isOnline) {
    return null;
  }

  const isSyncingNow = isFetching || manualSyncing;
  const recentlyEnded = data?.recentlyEndedSession ?? null;

  const statusBadgeInfo: { label: string; cls: string } = !isOnline
    ? { label: 'Connection error · Offline', cls: 'bg-red-50 dark:bg-red-950/40 text-[#DC2626] border-red-200 dark:border-red-900' }
    : isError || syncNotice
    ? { label: 'Connection error', cls: 'bg-red-50 dark:bg-red-950/40 text-[#DC2626] border-red-200 dark:border-red-900' }
    : isSyncingNow && !data
    ? { label: 'Synchronizing...', cls: 'bg-indigo-50 dark:bg-indigo-950/40 text-[#4F46E5] dark:text-[#818CF8] border-indigo-200 dark:border-indigo-900' }
    : isAlreadyVerified
    ? { label: 'Attendance verified', cls: 'bg-emerald-50 dark:bg-emerald-950/40 text-[#059669] border-emerald-200 dark:border-emerald-900' }
    : scannerOpen
    ? { label: 'Camera scanning', cls: 'bg-indigo-50 dark:bg-indigo-950/40 text-[#4F46E5] dark:text-[#818CF8] border-indigo-200 dark:border-indigo-900' }
    : preparing && gps.status === 'acquiring'
    ? { label: 'Campus verification', cls: 'bg-indigo-50 dark:bg-indigo-950/40 text-[#4F46E5] dark:text-[#818CF8] border-indigo-200 dark:border-indigo-900' }
    : activeSession && isExpired
    ? { label: 'Session expired', cls: 'bg-red-50 dark:bg-red-950/40 text-[#DC2626] border-red-200 dark:border-red-900' }
    : activeSession
    ? { label: 'Live attendance available', cls: 'bg-emerald-50 dark:bg-emerald-950/40 text-[#059669] border-emerald-200 dark:border-emerald-900' }
    : recentlyEnded
    ? { label: recentlyEnded.closedByTeacher ? 'Session closed' : 'Session expired', cls: 'bg-amber-50 dark:bg-amber-950/40 text-[#D97706] border-amber-200 dark:border-amber-900' }
    : { label: 'Waiting for teacher', cls: 'bg-slate-100 dark:bg-zinc-800 text-[#64748B] dark:text-[#A1A1AA] border-[#E2E8F0] dark:border-[#3F3F46]' };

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

  let gpsDistanceMeters: number | null = null;
  if (
    gps.status === 'ready' &&
    campusPolicy?.geofencingEnabled &&
    typeof campusPolicy.campusLatitude === 'number' &&
    typeof campusPolicy.campusLongitude === 'number'
  ) {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(campusPolicy.campusLatitude - gps.lat);
    const dLng = toRad(campusPolicy.campusLongitude - gps.lng);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(gps.lat)) *
        Math.cos(toRad(campusPolicy.campusLatitude)) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    gpsDistanceMeters = Math.round(6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }
  const gpsAccuracyOk =
    gps.status !== 'ready' ||
    !campusPolicy?.geofencingEnabled ||
    gps.accuracyMeters <= (campusPolicy.maxAccuracyMeters ?? 100);
  const gpsInsideCampus =
    gpsDistanceMeters === null || !campusPolicy?.geofencingEnabled
      ? null
      : gpsDistanceMeters <= (campusPolicy.radiusMeters ?? 100);

  return (
    <div className="hero-card-surface p-5 border-l-4 border-l-[#4F46E5] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#6366F1] text-white shadow-sm shadow-indigo-500/25 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
                Attendify PresenceGuard Live
              </p>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${statusBadgeInfo.cls}`}>
                {isSyncingNow && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                {statusBadgeInfo.label}
              </span>
            </div>
            <h2 className="text-base font-bold">
              {activeSession
                ? `${activeSession.subject?.code ?? ''} — ${activeSession.subject?.name ?? 'Live Lecture'}`
                : 'Live Classroom Attendance Standby'}
            </h2>
            {lastSyncedAtMs && (
              <p className="text-[10px] text-[#64748B] dark:text-[#A1A1AA] tabular-metrics">
                Last synced: {new Date(lastSyncedAtMs).toLocaleTimeString()}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          disabled={isSyncingNow}
          onClick={() => void handleManualSync({ silent: false, forceBypassCache: true })}
          className="btn-secondary text-xs px-2.5 py-1.5"
          title="Refresh live session status"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncingNow ? 'animate-spin text-[#4F46E5]' : ''}`} />
          {isSyncingNow ? 'Syncing...' : 'Sync'}
        </button>
      </div>

      {(!isOnline || isError || syncNotice) && (
        <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-[#DC2626] dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">{!isOnline ? 'No Internet Connection' : 'Synchronization Error'}</p>
              <p>{!isOnline ? 'Reconnect to Wi-Fi or mobile data, then tap Retry Sync.' : syncNotice || (error instanceof Error ? error.message : 'Unable to reach Attendance Server.')}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSyncingNow}
            onClick={() => void handleManualSync({ silent: false, forceBypassCache: true })}
            className="btn-secondary text-xs py-1 px-2.5 shrink-0"
          >
            Retry Sync
          </button>
        </div>
      )}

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

      {/* Approved Attendance Device Status Row (render only after server state resolves) */}
      {data && (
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
      )}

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
        <div className="space-y-2 text-xs text-[#64748B] dark:text-[#A1A1AA]">
          {recentlyEnded ? (
            <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200">
              <p className="font-semibold">
                Recent session ended ({recentlyEnded.subjectCode ?? 'Lecture'}{recentlyEnded.subjectName ? ` — ${recentlyEnded.subjectName}` : ''})
              </p>
              <p className="text-[11px] mt-0.5">
                {recentlyEnded.closedByTeacher
                  ? 'Your teacher closed or finalized that check-in window.'
                  : 'That live QR window expired. Ask your teacher to extend or start a new session.'}
              </p>
            </div>
          ) : (
            <p>
              Waiting for your teacher to start live attendance. This card updates automatically on session start, app resume, and manual Sync.
            </p>
          )}
        </div>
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
          {gps.status === 'ready' && campusPolicy?.geofencingEnabled && (
            <div
              className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                gps.isMockLocation || gpsInsideCampus === false
                  ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-[#DC2626] dark:text-red-300'
                  : !gpsAccuracyOk
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-[#D97706] dark:text-amber-300'
                  : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-[#059669] dark:text-emerald-300'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                <MapPin className="w-4 h-4 shrink-0" />
                <span>
                  {gps.isMockLocation
                    ? 'Mock GPS provider risk detected — disable simulated GPS apps'
                    : !gpsAccuracyOk
                    ? `Insufficient GPS accuracy (±${gps.accuracyMeters}m > ${campusPolicy.maxAccuracyMeters}m limit)`
                    : gpsInsideCampus === false
                    ? `Outside Campus (${gpsDistanceMeters}m away · ${campusPolicy.radiusMeters}m allowed)`
                    : `Inside Campus Boundary${gpsDistanceMeters !== null ? ` (${gpsDistanceMeters}m · ±${gps.accuracyMeters}m)` : ''}`}
                </span>
              </div>
              {(!gpsAccuracyOk || gpsInsideCampus === false || gps.isMockLocation) && (
                <button type="button" onClick={() => setAssistOpen(true)} className="btn-secondary text-xs py-1 px-2.5">
                  Request Teacher Assistance
                </button>
              )}
            </div>
          )}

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

          {/* Interactive Live Campus Boundary + Student Position Map during active geofenced attendance */}
          {campusPolicy?.geofencingEnabled &&
            typeof campusPolicy.campusLatitude === 'number' &&
            typeof campusPolicy.campusLongitude === 'number' && (
              <Suspense
                fallback={
                  <div className="h-48 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] bg-slate-100 dark:bg-zinc-900 animate-pulse flex items-center justify-center text-xs text-[#64748B]">
                    Loading campus geofence map...
                  </div>
                }
              >
                <LazyStudentPresenceMap
                  campusName={campusPolicy.campusName}
                  campusLatitude={campusPolicy.campusLatitude}
                  campusLongitude={campusPolicy.campusLongitude}
                  radiusMeters={campusPolicy.radiusMeters}
                  maxAccuracyMeters={campusPolicy.maxAccuracyMeters}
                  studentLocation={
                    gps.status === 'ready'
                      ? { lat: gps.lat, lng: gps.lng, accuracyMeters: gps.accuracyMeters }
                      : null
                  }
                  locating={gps.status === 'acquiring'}
                  onLocateMe={handleLocatePreview}
                />
              </Suspense>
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
                    {campusPolicy?.geofencingEnabled ? 'Verify Campus & Scan QR' : 'Scan QR & Check In'}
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
                progressRatio={progressRatio}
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
