import { useEffect, useState } from 'react';
import { WifiOff, Download, DatabaseZap } from 'lucide-react';
import { useConnectivity } from '../../contexts/ConnectivityContext';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function usePwaInstall() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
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
  }, []);

  const triggerInstall = async () => {
    if (!installPrompt) return false;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
      return true;
    }
    return false;
  };

  return { canInstall: Boolean(installPrompt) && !isInstalled, isInstalled, triggerInstall };
}

export function ConnectivityBanner() {
  const { isOnline, isConfigured, isDatabaseReachable } = useConnectivity();
  const { canInstall, triggerInstall } = usePwaInstall();

  if (isOnline && isConfigured && isDatabaseReachable && !canInstall) {
    return null;
  }

  return (
    <div className="no-print space-y-2">
      {!isConfigured && (
        <div className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 px-4 py-2.5 text-xs sm:text-sm text-amber-900 dark:text-amber-200 flex items-center justify-center gap-2">
          <DatabaseZap className="w-4 h-4 shrink-0" />
          <span>
            Supabase environment variables (<code className="font-mono font-semibold">VITE_SUPABASE_URL</code> and{' '}
            <code className="font-mono font-semibold">VITE_SUPABASE_ANON_KEY</code>) are not configured in{' '}
            <code className="font-mono">.env</code>. Add them to connect to your live database.
          </span>
        </div>
      )}
      {!isOnline && (
        <div className="bg-red-600 text-white px-4 py-2 text-xs sm:text-sm flex items-center justify-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>You are offline. Attendance submission requires a verified database connection.</span>
        </div>
      )}
      {isOnline && isConfigured && !isDatabaseReachable && (
        <div className="bg-amber-600 text-white px-4 py-2 text-xs sm:text-sm flex items-center justify-center gap-2">
          <DatabaseZap className="w-4 h-4 shrink-0" />
          <span>Unable to reach Supabase database. Verify your URL, anon key, and SQL migrations.</span>
        </div>
      )}
      {canInstall && (
        <div className="bg-indigo-50 dark:bg-indigo-950/60 border-b border-indigo-200 dark:border-indigo-800 px-4 py-2 text-xs sm:text-sm text-indigo-900 dark:text-indigo-200 flex items-center justify-center gap-3">
          <span>Install Attendify on your device for instant classroom access.</span>
          <button
            type="button"
            onClick={() => void triggerInstall()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#4F46E5] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#4338CA]"
          >
            <Download className="w-3.5 h-3.5" />
            Install App
          </button>
        </div>
      )}
    </div>
  );
}
