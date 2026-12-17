import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { attendifyQueryClient, invalidateAttendanceQueries } from './lib/queryClient';
import {
  getNativeDeviceKeyInfo,
  hideNativeSplashScreen,
  initializeNativePushListeners,
  isNativeAndroid,
  registerNativeBackButton,
  registerNativePushTapListener,
  syncNativeStatusBar,
} from './lib/native';
import {
  isAndroidUpdateAvailable,
  type AndroidReleaseInfo,
  type InstalledAndroidAppInfo,
} from './lib/appUpdates';
import {
  applyPendingOtaIfSafe,
  confirmNativeBootHealthy,
  getNativeOtaStatus,
  reportOtaConfirmed,
  shouldDelayAutoOtaReload,
  syncNativeOtaLifecycle,
} from './lib/otaUpdater';
import { apiRequest } from './utils/apiClient';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { ToastProvider, useToast } from './contexts/ToastContext';
import { ConnectivityProvider } from './contexts/ConnectivityContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AppErrorBoundary } from './components/ui/ErrorPages';
import { AndroidUpdateModal } from './components/shared/AndroidUpdateModal';
import { AppRoutes } from './routes/AppRoutes';

const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const OTA_RESUME_COOLDOWN_MS = 45_000;
const UPDATE_CHECK_STORAGE_KEY = 'attendify_last_apk_update_check_ms';

function NativeRuntimeBridge() {
  const { showToast } = useToast();
  const { resolvedTheme } = useTheme();
  const { user, profile, restricted = false } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const pendingDeepLinkRef = useRef<string | null>(null);
  const lastOtaCheckMsRef = useRef<number>(0);
  const otaCheckInFlightRef = useRef<boolean>(false);
  const otaDeferredRef = useRef<boolean>(false);
  const autoApplyTimerRef = useRef<number | null>(null);
  const [pendingOtaBanner, setPendingOtaBanner] = useState<{
    bundleVersion: string;
    bundleVersionCode: number;
    applying: boolean;
  } | null>(null);
  const [updatePrompt, setUpdatePrompt] = useState<{
    installed: InstalledAndroidAppInfo;
    latest: AndroidReleaseInfo;
  } | null>(null);

  useEffect(() => {
    void syncNativeStatusBar(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    void hideNativeSplashScreen();
    const cleanupBack = registerNativeBackButton({
      onExitWarning: () => showToast('Press back again to exit Attendify', { variant: 'info' }),
    });
    return cleanupBack;
  }, [showToast]);

  const activeUserId = profile?.status === 'active' && !restricted ? user?.id ?? null : null;
  const pushOptOut = (profile?.notification_preferences as { native_push?: boolean } | undefined)?.native_push === false;

  // Register notification tap listener immediately on mount so cold-start taps are never missed
  useEffect(() => {
    if (!isNativeAndroid()) return;
    return registerNativePushTapListener((link) => {
      if (activeUserId) {
        navigate(link);
      } else {
        pendingDeepLinkRef.current = link;
      }
    });
  }, [activeUserId, navigate]);

  // Drain any queued deep-link tap as soon as the user session hydrates
  useEffect(() => {
    if (activeUserId && pendingDeepLinkRef.current) {
      const target = pendingDeepLinkRef.current;
      pendingDeepLinkRef.current = null;
      navigate(target);
    }
  }, [activeUserId, navigate]);

  const scheduleSafeAutoApply = useCallback((info: { bundleVersion: string; bundleVersionCode: number }) => {
    if (autoApplyTimerRef.current !== null) {
      window.clearTimeout(autoApplyTimerRef.current);
      autoApplyTimerRef.current = null;
    }

    const canApplyNow = !otaDeferredRef.current && !shouldDelayAutoOtaReload();
    setPendingOtaBanner({
      bundleVersion: info.bundleVersion,
      bundleVersionCode: info.bundleVersionCode,
      applying: canApplyNow,
    });

    if (!canApplyNow) {
      return;
    }

    autoApplyTimerRef.current = window.setTimeout(() => {
      autoApplyTimerRef.current = null;
      if (otaDeferredRef.current || shouldDelayAutoOtaReload()) {
        setPendingOtaBanner((prev) => (prev ? { ...prev, applying: false } : null));
        return;
      }
      void applyPendingOtaIfSafe();
    }, 1600);
  }, []);

  const runOtaSync = useCallback(
    async (force = false) => {
      if (!isNativeAndroid() || otaCheckInFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastOtaCheckMsRef.current < OTA_RESUME_COOLDOWN_MS) return;

      otaCheckInFlightRef.current = true;
      lastOtaCheckMsRef.current = now;
      try {
        await syncNativeOtaLifecycle({
          onStaged: ({ bundleVersion, bundleVersionCode }) => {
            otaDeferredRef.current = false;
            scheduleSafeAutoApply({ bundleVersion, bundleVersionCode });
          },
          onAutoRolledBack: ({ fromVersion, toVersion }) => {
            showToast('Recovered from faulty update', {
              message: `Automatically rolled back ${fromVersion} to ${toVersion}.`,
              variant: 'warning',
            });
          },
          onApkUpdateAvailable: ({ installed, latest }) => {
            if (!isAndroidUpdateAvailable(installed, latest)) return;
            try {
              const lastRaw = localStorage.getItem(UPDATE_CHECK_STORAGE_KEY);
              const lastMs = lastRaw ? Number.parseInt(lastRaw, 10) : 0;
              if (lastMs && Date.now() - lastMs < UPDATE_CHECK_INTERVAL_MS && !latest.mandatory) {
                return;
              }
              localStorage.setItem(UPDATE_CHECK_STORAGE_KEY, String(Date.now()));
            } catch {
              // Ignore storage restriction
            }
            showToast(`App Update Available · v${latest.versionName}`, {
              message: `New signed Attendify APK (${latest.sizeLabel}) ready to install.`,
              variant: 'info',
            });
            setUpdatePrompt({ installed, latest });
          },
        });
      } finally {
        otaCheckInFlightRef.current = false;
      }
    },
    [scheduleSafeAutoApply, showToast]
  );

  // Boot health confirmation + automatic OTA sync (startup, foreground resume, online restore)
  useEffect(() => {
    if (!isNativeAndroid()) return;
    let cancelled = false;
    let cleanupAppListener: (() => void) | null = null;

    const healthTimer = window.setTimeout(() => {
      if (cancelled) return;
      const rootEl = document.getElementById('root');
      if (!rootEl || rootEl.childElementCount === 0) return;

      void confirmNativeBootHealthy().then(async (res) => {
        if (!cancelled && res?.newlyConfirmed) {
          const st = await getNativeOtaStatus();
          if (st) {
            void reportOtaConfirmed(st, res.activeBundleVersion, res.activeBundleCode);
          }
          showToast(`Attendify Updated to v${res.activeBundleVersion}`, {
            message: 'New UI & improvements are active (no reinstall required).',
            variant: 'success',
          });
        }
      });
    }, 1500);

    const otaTimer = window.setTimeout(() => {
      if (!cancelled) {
        void runOtaSync(true);
      }
    }, 1200);

    void import('@capacitor/app')
      .then(async ({ App: CapacitorApp }) => {
        if (cancelled) return;
        const handle = await CapacitorApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive && !cancelled) {
            void runOtaSync(false);
          }
        });
        if (cancelled) {
          void handle.remove();
        } else {
          cleanupAppListener = () => void handle.remove().catch(() => undefined);
        }
      })
      .catch(() => undefined);

    const handleOnline = () => {
      if (!cancelled) {
        void runOtaSync(true);
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      window.clearTimeout(healthTimer);
      window.clearTimeout(otaTimer);
      if (autoApplyTimerRef.current !== null) {
        window.clearTimeout(autoApplyTimerRef.current);
      }
      window.removeEventListener('online', handleOnline);
      cleanupAppListener?.();
    };
  }, [runOtaSync, showToast]);

  // Automatically reflect staged OTA UI updates as soon as user leaves an active attendance route
  useEffect(() => {
    if (!isNativeAndroid() || !pendingOtaBanner || otaDeferredRef.current) return;
    if (!shouldDelayAutoOtaReload() && !pendingOtaBanner.applying) {
      scheduleSafeAutoApply({
        bundleVersion: pendingOtaBanner.bundleVersion,
        bundleVersionCode: pendingOtaBanner.bundleVersionCode,
      });
    }
  }, [location.pathname, pendingOtaBanner, scheduleSafeAutoApply]);

  useEffect(() => {
    if (!isNativeAndroid() || !activeUserId || pushOptOut) return;
    let cleanupPush: () => void = () => undefined;
    let cancelled = false;

    const timer = window.setTimeout(() => {
      void initializeNativePushListeners({
        skipActionListener: true,
        onToken: async (token) => {
          const dev = await getNativeDeviceKeyInfo();
          await apiRequest('/api/notifications/devices/register', {
            method: 'POST',
            body: {
              token,
              platform: 'android_native',
              deviceLabel: dev?.deviceLabel ?? navigator.userAgent.slice(0, 100),
            },
          });
        },
        onNotificationReceived: ({ title, body }) => {
          invalidateAttendanceQueries();
          if (title) {
            showToast(title, { message: body, variant: 'info' });
          }
        },
        onDeepLink: (link) => {
          navigate(link);
        },
      }).then((fn) => {
        if (cancelled) fn();
        else cleanupPush = fn;
      });
    }, 1800);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cleanupPush();
    };
  }, [activeUserId, pushOptOut, navigate, showToast]);

  return (
    <>
      {pendingOtaBanner && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed top-[calc(env(safe-area-inset-top)+4.5rem)] right-4 left-4 sm:left-auto sm:w-96 z-50 rounded-2xl border border-indigo-300/90 dark:border-indigo-700/80 bg-white/95 dark:bg-[#18181B]/95 backdrop-blur-lg shadow-[0_12px_36px_-8px_rgba(79,70,229,0.28)] p-3.5 flex items-center justify-between gap-3 animate-fadeIn"
        >
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#4F46E5] dark:text-[#818CF8]">
              {pendingOtaBanner.applying ? 'App Update Available · Applying Now' : 'App Update Available'}
            </p>
            <p className="text-xs text-[#0F172A] dark:text-[#FAFAFA] truncate">
              Attendify v{pendingOtaBanner.bundleVersion} verified — no reinstall needed.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!pendingOtaBanner.applying && (
              <button
                type="button"
                onClick={() => {
                  otaDeferredRef.current = false;
                  void applyPendingOtaIfSafe();
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#4F46E5] text-white text-xs font-semibold hover:bg-[#4338CA]"
              >
                Apply
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                otaDeferredRef.current = true;
                if (autoApplyTimerRef.current !== null) {
                  window.clearTimeout(autoApplyTimerRef.current);
                  autoApplyTimerRef.current = null;
                }
                setPendingOtaBanner(null);
              }}
              className="px-2 py-1.5 rounded-lg text-xs font-medium text-[#64748B] hover:bg-slate-100 dark:hover:bg-[#27272A]"
            >
              Later
            </button>
          </div>
        </div>
      )}
      <AndroidUpdateModal
        isOpen={Boolean(updatePrompt)}
        installed={updatePrompt?.installed ?? null}
        latest={updatePrompt?.latest ?? null}
        onDismiss={() => setUpdatePrompt(null)}
      />
    </>
  );
}

export function App() {
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={attendifyQueryClient}>
        <ThemeProvider>
          <ToastProvider>
            <ConnectivityProvider>
              <AuthProvider>
                <BrowserRouter>
                  <NativeRuntimeBridge />
                  <AppRoutes />
                </BrowserRouter>
              </AuthProvider>
            </ConnectivityProvider>
          </ToastProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}

export default App;
