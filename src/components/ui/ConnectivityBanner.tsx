import { useEffect, useState } from 'react';
import { WifiOff, Download, DatabaseZap, RefreshCw, Share, X } from 'lucide-react';
import { useConnectivity } from '../../contexts/ConnectivityContext';
import { isNativeApp } from '../../lib/native';
import { Modal } from './Modal';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function usePwaInstall() {
  const nativeApp = isNativeApp();
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(nativeApp);
  const [isIosSafari, setIsIosSafari] = useState(false);

  useEffect(() => {
    if (nativeApp) {
      setIsInstalled(true);
      return;
    }
    const ua = window.navigator.userAgent;
    const isIos = /iPad|iPhone|iPod/.test(ua);
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    setIsIosSafari(isIos && isSafari);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    if (window.matchMedia?.('(display-mode: standalone)').matches) {
      setIsInstalled(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, [nativeApp]);

  const triggerInstall = async () => {
    if (nativeApp || !installPrompt) return false;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
      return true;
    }
    return false;
  };

  return {
    canInstall: !nativeApp && (Boolean(installPrompt) || isIosSafari) && !isInstalled,
    hasNativePrompt: !nativeApp && Boolean(installPrompt),
    isIosSafari: !nativeApp && isIosSafari,
    isInstalled: nativeApp || isInstalled,
    triggerInstall,
  };
}

const INSTALL_DISMISS_STORAGE_KEY = 'attendify.pwa.install_dismissed_until';
const INSTALL_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export function ConnectivityBanner() {
  const { isOnline, isConfigured, isDatabaseReachable, verifyConnection } = useConnectivity();
  const { canInstall, hasNativePrompt, isIosSafari, triggerInstall } = usePwaInstall();
  const [iosGuideOpen, setIosGuideOpen] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(() => {
    try {
      const until = Number(localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY) || '0');
      return until > Date.now();
    } catch {
      return false;
    }
  });

  const handleDismissInstall = () => {
    setInstallDismissed(true);
    try {
      localStorage.setItem(INSTALL_DISMISS_STORAGE_KEY, String(Date.now() + INSTALL_DISMISS_COOLDOWN_MS));
    } catch {
      // Ignore storage failures in private browsing
    }
  };

  useEffect(() => {
    if (isNativeApp() || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              setUpdateReady(true);
            }
          });
        });
      })
      .catch(() => {});
  }, []);

  const showInstallBanner = !isNativeApp() && canInstall && !installDismissed;

  if (isOnline && isConfigured && isDatabaseReachable && !showInstallBanner && !updateReady) {
    return null;
  }

  return (
    <div className="no-print pt-safe space-y-1">
      {!isConfigured && (
        <div className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 px-4 py-2 text-xs text-[#D97706] dark:text-amber-200 flex items-center justify-center gap-2 text-center">
          <DatabaseZap className="w-4 h-4 shrink-0" />
          <span>
            Database configuration pending: add <code className="font-mono font-semibold">VITE_SUPABASE_URL</code> and{' '}
            <code className="font-mono font-semibold">VITE_SUPABASE_ANON_KEY</code> to <code className="font-mono">.env</code>.
          </span>
        </div>
      )}
      {!isOnline && (
        <div className="bg-[#DC2626] text-white px-4 py-2 text-xs flex flex-wrap items-center justify-center gap-2.5">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline mode: Attendance submission requires a live internet connection.</span>
          <button
            type="button"
            onClick={() => void verifyConnection()}
            className="inline-flex items-center gap-1 rounded bg-white/20 hover:bg-white/30 px-2 py-0.5 font-semibold"
          >
            <RefreshCw className="w-3 h-3" /> Retry
          </button>
        </div>
      )}
      {isOnline && isConfigured && !isDatabaseReachable && (
        <div className="bg-[#D97706] text-white px-4 py-2 text-xs flex items-center justify-center gap-2">
          <DatabaseZap className="w-4 h-4 shrink-0" />
          <span>Unable to reach database. Verify Supabase URL, anon key, and SQL migrations.</span>
        </div>
      )}
      {updateReady && (
        <div className="bg-[#4F46E5] text-white px-4 py-2 text-xs flex items-center justify-center gap-3">
          <span>A new version of Attendify is available.</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1 rounded bg-white text-[#4F46E5] px-2.5 py-1 font-semibold"
          >
            <RefreshCw className="w-3 h-3" /> Update
          </button>
        </div>
      )}
      {showInstallBanner && (
        <div className="bg-indigo-50 dark:bg-indigo-950/60 border-b border-indigo-200 dark:border-indigo-800 px-4 py-2 text-xs text-indigo-900 dark:text-indigo-200 flex items-center justify-center gap-3">
          <span className="truncate">
            Install Attendify <strong>Web App (PWA)</strong> for browser access &mdash; or scroll down for the native Android APK.
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (hasNativePrompt) void triggerInstall();
                else if (isIosSafari) setIosGuideOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#4F46E5] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#4338CA]"
            >
              <Download className="w-3.5 h-3.5" /> Install Web PWA
            </button>
            <button
              type="button"
              onClick={handleDismissInstall}
              aria-label="Dismiss install banner"
              className="p-1 rounded hover:bg-indigo-200/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300"
              title="Remind me in 7 days"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <Modal isOpen={iosGuideOpen} onClose={() => setIosGuideOpen(false)} title="Install Attendify on iOS">
        <div className="space-y-3 text-sm text-[#64748B] dark:text-[#A1A1AA]">
          <p className="flex items-center gap-2">
            <Share className="w-4 h-4 text-[#4F46E5]" />
            1. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
          </p>
          <p>2. Scroll down and tap <strong>Add to Home Screen</strong>.</p>
          <p>3. Tap <strong>Add</strong> to launch Attendify in standalone app mode.</p>
        </div>
      </Modal>
    </div>
  );
}
