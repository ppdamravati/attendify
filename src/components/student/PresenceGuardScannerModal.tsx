import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  Flashlight,
  Loader2,
  MapPin,
  RefreshCw,
  Settings,
  ShieldAlert,
  SwitchCamera,
  X,
} from 'lucide-react';
import { isNativeAndroid, triggerNativeHaptic } from '../../lib/native';

interface PresenceGuardScannerModalProps {
  open: boolean;
  subjectLabel: string;
  remainingSec: number;
  progressRatio?: number;
  gpsAccuracyMeters: number | null;
  geofencingEnabled: boolean;
  submittingScan: boolean;
  scanBanner: string | null;
  manualQr: string;
  onManualQrChange: (val: string) => void;
  onSubmitToken: (rawQr: string) => void;
  onClose: () => void;
  onRequestAssist: () => void;
}

type FacingMode = 'environment' | 'user';

export function PresenceGuardScannerModal({
  open,
  subjectLabel,
  remainingSec,
  progressRatio = 1,
  gpsAccuracyMeters,
  geofencingEnabled,
  submittingScan,
  scanBanner,
  manualQr,
  onManualQrChange,
  onSubmitToken,
  onClose,
  onRequestAssist,
}: PresenceGuardScannerModalProps) {
  const nativeAndroid = isNativeAndroid();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);
  const submittingRef = useRef(submittingScan);
  submittingRef.current = submittingScan;

  const [facingMode, setFacingMode] = useState<FacingMode>('environment');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const stopCamera = useCallback(async () => {
    if (nativeAndroid) {
      document.documentElement.classList.remove('barcode-scanner-active');
      try {
        const { BarcodeScanner } = await import('@capacitor-mlkit/barcode-scanning');
        await BarcodeScanner.removeAllListeners().catch(() => undefined);
        await BarcodeScanner.stopScan().catch(() => undefined);
      } catch {
        // Ignore cleanup failures
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    activeTrackRef.current = null;
    setCameraActive(false);
    setTorchSupported(false);
    setTorchOn(false);
  }, [nativeAndroid]);

  const startCamera = useCallback(
    async (mode: FacingMode) => {
      await stopCamera();
      setCameraError(null);
      setPermissionDenied(false);
      setCameraStarting(true);

      if (nativeAndroid) {
        try {
          const { BarcodeScanner, BarcodeFormat, LensFacing } = await import('@capacitor-mlkit/barcode-scanning');
          const { supported } = await BarcodeScanner.isSupported();
          if (!supported) {
            setCameraStarting(false);
            setCameraError('Native ML Kit barcode scanning is not supported on this Android device.');
            return;
          }

          let perm = await BarcodeScanner.checkPermissions();
          if (perm.camera !== 'granted') {
            perm = await BarcodeScanner.requestPermissions();
          }
          if (perm.camera !== 'granted') {
            setCameraStarting(false);
            setPermissionDenied(true);
            setCameraError('Camera permission denied. Enable Camera access in Android App Settings or ask your teacher for assisted check-in.');
            return;
          }

          const torchRes = await BarcodeScanner.isTorchAvailable().catch(() => ({ available: false }));
          setTorchSupported(Boolean(torchRes.available));

          await BarcodeScanner.removeAllListeners().catch(() => undefined);
          await BarcodeScanner.addListener('barcodesScanned', (event) => {
            if (submittingRef.current) return;
            const rawVal = event.barcodes?.find((b) => b.rawValue)?.rawValue;
            if (rawVal) {
              void triggerNativeHaptic('light');
              onSubmitToken(rawVal);
            }
          });

          document.documentElement.classList.add('barcode-scanner-active');
          await BarcodeScanner.startScan({
            formats: [BarcodeFormat.QrCode],
            lensFacing: mode === 'environment' ? LensFacing.Back : LensFacing.Front,
          });

          setCameraActive(true);
          setCameraStarting(false);
          return;
        } catch (err) {
          document.documentElement.classList.remove('barcode-scanner-active');
          setCameraStarting(false);
          setCameraError(
            err instanceof Error
              ? err.message
              : 'Unable to open native ML Kit camera. Close other camera apps and tap Retry.'
          );
          return;
        }
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStarting(false);
        setCameraError('Live camera access is unavailable on this browser. Use a Chromium/Safari mobile browser or paste the live token below.');
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0] ?? null;
        activeTrackRef.current = track;

        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps?.torch));
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraActive(true);
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setPermissionDenied(true);
          setCameraError(
            'Camera permission denied. Tap the lock/camera icon in your browser address bar, allow Camera access, and tap Retry.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('No usable camera was detected on this device. Request Teacher-Assisted Check-In if scanning is unavailable.');
        } else {
          setCameraError('Camera is busy or unavailable. Close other apps using the camera and tap Retry.');
        }
      } finally {
        setCameraStarting(false);
      }
    },
    [nativeAndroid, onSubmitToken, stopCamera]
  );

  const isSessionOpen = open && remainingSec > 0;

  useEffect(() => {
    if (!isSessionOpen) {
      void stopCamera();
      return;
    }
    void startCamera(facingMode);
    return () => {
      void stopCamera();
    };
  }, [isSessionOpen, facingMode, startCamera, stopCamera]);

  useEffect(() => {
    if (!open) return;
    const handleVisibility = () => {
      if (document.hidden) {
        void stopCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [open, stopCamera]);

  useEffect(() => {
    if (open && remainingSec <= 0) {
      void stopCamera();
    }
  }, [open, remainingSec, stopCamera]);

  // Web/PWA decoding loop (Native Android uses ML Kit barcodesScanned listener directly)
  useEffect(() => {
    if (nativeAndroid || !open || !cameraActive || remainingSec <= 0) return;

    const DetectorCtor = (window as unknown as {
      BarcodeDetector?: new (opts?: { formats?: string[] }) => {
        detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
      };
    }).BarcodeDetector;
    const detector = DetectorCtor ? new DetectorCtor({ formats: ['qr_code'] }) : null;

    let cancelled = false;
    const timer = window.setInterval(async () => {
      if (cancelled || submittingScan) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

      try {
        if (detector) {
          const hits = await detector.detect(video);
          const hitVal = hits.find((h) => h.rawValue)?.rawValue;
          if (hitVal) {
            onSubmitToken(hitVal);
            return;
          }
        }
        const canvas = canvasRef.current;
        if (!canvas) return;
        const w = Math.min(640, video.videoWidth);
        const h = Math.round((video.videoHeight / video.videoWidth) * w);
        if (w <= 0 || h <= 0) return;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        const decoded = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
        if (decoded?.data) {
          onSubmitToken(decoded.data);
        }
      } catch {
        // Ignore transient decode frame failure
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [nativeAndroid, open, cameraActive, remainingSec, submittingScan, onSubmitToken]);

  const handleToggleTorch = async () => {
    if (!torchSupported) return;
    if (nativeAndroid) {
      try {
        const { BarcodeScanner } = await import('@capacitor-mlkit/barcode-scanning');
        await BarcodeScanner.toggleTorch();
        setTorchOn((v) => !v);
        void triggerNativeHaptic('light');
      } catch {
        setTorchSupported(false);
      }
      return;
    }
    const track = activeTrackRef.current;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleOpenSettings = async () => {
    if (!nativeAndroid) return;
    try {
      const { BarcodeScanner } = await import('@capacitor-mlkit/barcode-scanning');
      await BarcodeScanner.openSettings();
    } catch {
      // Ignore if settings intent unavailable
    }
  };

  if (!open) return null;

  const miniR = 14;
  const miniC = 2 * Math.PI * miniR;
  const miniOffset = miniC * (1 - Math.max(0, Math.min(1, progressRatio)));

  const content = (
    <div
      className={`fixed inset-0 z-50 text-white flex flex-col justify-between ${
        nativeAndroid && cameraActive && !cameraError ? 'bg-transparent' : 'bg-zinc-950/95 backdrop-blur-md'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="Live Classroom QR Scanner"
    >
      {/* Top Safe Control Bar */}
      <div className="pt-safe flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/70 backdrop-blur-md">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
            {nativeAndroid ? 'ML Kit Native QR Scanner' : 'PresenceGuard Camera Scanner'}
          </p>
          <p className="text-sm font-semibold truncate">{subjectLabel}</p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 border border-white/15">
            <svg className="w-7 h-7 -rotate-90" viewBox="0 0 36 36">
              <circle cx="18" cy="18" r={miniR} stroke="rgba(255,255,255,0.2)" strokeWidth="3" fill="none" />
              <circle
                cx="18"
                cy="18"
                r={miniR}
                stroke={remainingSec <= 20 ? '#F87171' : '#818CF8'}
                strokeWidth="3"
                strokeLinecap="round"
                fill="none"
                strokeDasharray={miniC}
                strokeDashoffset={miniOffset}
              />
            </svg>
            <span className={`text-xs font-bold tabular-metrics ${remainingSec <= 20 ? 'text-red-300' : 'text-indigo-200'}`}>
              {Math.floor(remainingSec / 60)}:{String(remainingSec % 60).padStart(2, '0')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              void stopCamera();
              onClose();
            }}
            className="p-2.5 rounded-full bg-white/15 hover:bg-white/25 transition-colors"
            aria-label="Close scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Viewfinder Area */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 gap-3 overflow-y-auto">
        {geofencingEnabled && gpsAccuracyMeters !== null && (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-600/80 border border-emerald-400/50 text-white text-xs shadow">
            <MapPin className="w-3.5 h-3.5" />
            <span>Campus GPS locked (&plusmn;{gpsAccuracyMeters}m) &middot; live scan active</span>
          </div>
        )}

        {scanBanner && (
          <div className="w-full max-w-md p-3 rounded-xl bg-amber-950/90 border border-amber-400/60 text-amber-100 text-xs flex items-center gap-2 shadow-lg">
            <ShieldAlert className="w-4 h-4 shrink-0 text-amber-300" />
            <span>{scanBanner}</span>
          </div>
        )}

        {nativeAndroid && cameraActive && !cameraError ? (
          <div className="relative w-64 h-64 sm:w-72 sm:h-72 flex items-center justify-center">
            <div className="w-full h-full rounded-3xl border-2 border-indigo-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)] relative">
              <div className="absolute -top-1 -left-1 w-8 h-8 border-t-4 border-l-4 border-white rounded-tl-2xl" />
              <div className="absolute -top-1 -right-1 w-8 h-8 border-t-4 border-r-4 border-white rounded-tr-2xl" />
              <div className="absolute -bottom-1 -left-1 w-8 h-8 border-b-4 border-l-4 border-white rounded-bl-2xl" />
              <div className="absolute -bottom-1 -right-1 w-8 h-8 border-b-4 border-r-4 border-white rounded-br-2xl" />
              <div className="absolute inset-x-3 top-1/2 h-0.5 bg-indigo-400/85 animate-pulse" />
            </div>
            {submittingScan && (
              <div className="absolute inset-0 rounded-3xl bg-black/75 text-white flex items-center justify-center text-xs font-semibold gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
                Verifying check-in...
              </div>
            )}
          </div>
        ) : (
          <div className="relative w-full max-w-md aspect-[4/3] sm:aspect-video rounded-2xl overflow-hidden bg-black border border-white/15 shadow-2xl flex items-center justify-center">
            {!nativeAndroid && (
              <>
                <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                <canvas ref={canvasRef} className="hidden" />
              </>
            )}

            {!nativeAndroid && cameraActive && !cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-48 h-48 rounded-2xl border-2 border-indigo-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)] relative">
                  <div className="absolute inset-x-2 top-1/2 h-0.5 bg-indigo-400/70 animate-pulse" />
                </div>
              </div>
            )}

            {cameraStarting && (
              <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2 text-xs text-zinc-200">
                <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
                <span>Starting {facingMode === 'environment' ? 'rear' : 'front'} camera...</span>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 bg-zinc-950/95 p-5 flex flex-col items-center justify-center text-center gap-3">
                <AlertTriangle className="w-8 h-8 text-amber-400" />
                <p className="text-xs font-semibold text-white">Camera Access Required</p>
                <p className="text-xs text-zinc-300 leading-relaxed max-w-xs">{cameraError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void startCamera(facingMode)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Retry Camera
                  </button>
                  {nativeAndroid && permissionDenied && (
                    <button
                      type="button"
                      onClick={() => void handleOpenSettings()}
                      className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Settings className="w-3.5 h-3.5" /> App Settings
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void stopCamera();
                      onRequestAssist();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold"
                  >
                    Teacher Assistance
                  </button>
                </div>
              </div>
            )}

            {submittingScan && (
              <div className="absolute inset-0 bg-black/75 text-white flex items-center justify-center text-xs font-semibold gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
                Verifying 3-layer PresenceGuard check-in...
              </div>
            )}
          </div>
        )}

        {/* Camera hardware controls */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              void triggerNativeHaptic('light');
              setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'));
            }}
            className="px-3.5 py-2.5 rounded-xl bg-black/65 border border-white/15 hover:bg-black/80 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <SwitchCamera className="w-4 h-4" />
            Camera ({facingMode === 'environment' ? 'Rear' : 'Front'})
          </button>

          {torchSupported && (
            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                torchOn ? 'bg-amber-500 text-black font-semibold' : 'bg-black/65 border border-white/15 hover:bg-black/80 text-white'
              }`}
            >
              <Flashlight className="w-4 h-4" />
              {torchOn ? 'Flashlight On' : 'Flashlight Off'}
            </button>
          )}
        </div>
      </div>

      {/* Bottom Security Note + Live Token Fallback */}
      <div className="px-4 py-3 border-t border-white/10 bg-black/75 backdrop-blur-md pb-safe space-y-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmitToken(manualQr);
          }}
          className="max-w-md mx-auto flex gap-2"
        >
          <input
            type="text"
            value={manualQr}
            onChange={(e) => onManualQrChange(e.target.value)}
            placeholder="Fallback: paste live rotating QR payload"
            className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-zinc-900 border border-white/15 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-indigo-400"
          />
          <button
            type="submit"
            disabled={submittingScan || !manualQr.trim()}
            className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold shrink-0"
          >
            Verify
          </button>
        </form>
        <p className="text-[11px] text-center text-zinc-400 flex items-center justify-center gap-1.5">
          <Camera className="w-3.5 h-3.5" />
          Live camera scan only &middot; 5-second QR auto-recovery enabled
        </p>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
