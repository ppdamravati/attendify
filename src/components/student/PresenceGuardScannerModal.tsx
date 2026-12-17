import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  Flashlight,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  SwitchCamera,
  X,
} from 'lucide-react';

interface PresenceGuardScannerModalProps {
  open: boolean;
  subjectLabel: string;
  remainingSec: number;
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
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);

  const [facingMode, setFacingMode] = useState<FacingMode>('environment');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    activeTrackRef.current = null;
    setCameraActive(false);
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(
    async (mode: FacingMode) => {
      stopCamera();
      setCameraError(null);
      setCameraStarting(true);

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
          // Graceful fallback if constrained facingMode is unsupported on desktop webcam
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
    [stopCamera]
  );

  const isSessionOpen = open && remainingSec > 0;

  // Start rear camera on mount/open and always release tracks on close or expiration
  useEffect(() => {
    if (!isSessionOpen) {
      stopCamera();
      return;
    }
    void startCamera(facingMode);
    return () => {
      stopCamera();
    };
  }, [isSessionOpen, facingMode, startCamera, stopCamera]);

  // Release camera immediately if user switches browser tabs / minimizes app
  useEffect(() => {
    if (!open) return;
    const handleVisibility = () => {
      if (document.hidden) {
        stopCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [open, stopCamera]);

  // Close & release camera if session expires mid-scan
  useEffect(() => {
    if (open && remainingSec <= 0) {
      stopCamera();
    }
  }, [open, remainingSec, stopCamera]);

  // Live QR decoding loop (native BarcodeDetector with jsQR cross-browser fallback)
  useEffect(() => {
    if (!open || !cameraActive || remainingSec <= 0) return;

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
  }, [open, cameraActive, remainingSec, submittingScan, onSubmitToken]);

  const handleToggleTorch = async () => {
    const track = activeTrackRef.current;
    if (!track || !torchSupported) return;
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

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/95 text-white flex flex-col justify-between backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Live Classroom QR Scanner"
    >
      {/* Top Safe Control Bar */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/50">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
            PresenceGuard Camera Scanner
          </p>
          <p className="text-sm font-semibold truncate">{subjectLabel}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-bold tabular-metrics ${
              remainingSec <= 20 ? 'bg-red-500/20 text-red-300' : 'bg-indigo-500/25 text-indigo-200'
            }`}
          >
            {Math.floor(remainingSec / 60)}:{String(remainingSec % 60).padStart(2, '0')}
          </span>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors"
            aria-label="Close scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Viewfinder Area */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 gap-3 overflow-y-auto">
        {geofencingEnabled && gpsAccuracyMeters !== null && (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-xs">
            <MapPin className="w-3.5 h-3.5" />
            <span>Campus GPS locked (±{gpsAccuracyMeters}m) — live scan active</span>
          </div>
        )}

        {scanBanner && (
          <div className="w-full max-w-md p-3 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-100 text-xs flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-amber-300" />
            <span>{scanBanner}</span>
          </div>
        )}

        <div className="relative w-full max-w-md aspect-[4/3] sm:aspect-video rounded-2xl overflow-hidden bg-black border border-white/15 shadow-2xl flex items-center justify-center">
          <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
          <canvas ref={canvasRef} className="hidden" />

          {/* Aiming reticle overlay */}
          {cameraActive && !cameraError && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-48 h-48 rounded-2xl border-2 border-indigo-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)] relative">
                <div className="absolute inset-x-2 top-1/2 h-0.5 bg-indigo-400/70 animate-pulse" />
              </div>
            </div>
          )}

          {cameraStarting && (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2 text-xs text-zinc-200">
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
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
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

        {/* Camera hardware controls (NO image gallery upload in secure mode) */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <SwitchCamera className="w-4 h-4" />
            Switch Camera ({facingMode === 'environment' ? 'Rear' : 'Front'})
          </button>

          {torchSupported && (
            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              className={`px-3 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                torchOn ? 'bg-amber-500 text-black font-semibold' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              <Flashlight className="w-4 h-4" />
              {torchOn ? 'Flashlight On' : 'Flashlight Off'}
            </button>
          )}
        </div>
      </div>

      {/* Bottom Security Note + Live Token Fallback (for screen reader / fallback check-in) */}
      <div className="px-4 py-3 border-t border-white/10 bg-black/60 pb-safe space-y-2">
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
          Live camera scan only · image-gallery uploads disabled in secure attendance mode
        </p>
      </div>
    </div>
  );
}
