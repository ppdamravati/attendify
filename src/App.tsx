import { useEffect, useRef, useState } from 'react';
import { BrowserRouter, useNavigate } from 'react-router-dom';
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
  confirmNativeBootHealthy,
  getNativeOtaStatus,
  reportOtaConfirmed,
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
const UPDATE_CHECK_STORAGE_KEY = 'attendify_last_apk_update_check_ms';

function NativeRuntimeBridge() {
  const { showToast } = useToast();
  const { resolvedTheme } = useTheme();
  const { user, profile, restricted = false } = useAuth();
  const navigate = useNavigate();
  const pendingDeepLinkRef = useRef<string | null>(null);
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

  // Boot health confirmation + background ECDSA-verified OTA sync & APK update check
  useEffect(() => {
    if (!isNativeAndroid()) return;
    let cancelled = false;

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
        }
      });
    }, 2000);

    const otaTimer = window.setTimeout(() => {
      if (cancelled) return;
      let runCheck = true;
      try {
        const lastRaw = localStorage.getItem(UPDATE_CHECK_STORAGE_KEY);
        const lastMs = lastRaw ? Number.parseInt(lastRaw, 10) : 0;
        if (lastMs && Date.now() - lastMs < UPDATE_CHECK_INTERVAL_MS) {
          runCheck = false;
        }
      } catch {
        // Ignore storage restriction
      }
      if (!runCheck) return;

      void syncNativeOtaLifecycle({
        onStaged: ({ bundleVersion }) => {
          if (!cancelled) {
            showToast(`Update v${bundleVersion} ready`, {
              message: 'Verified in background and will apply safely on next launch.',
              variant: 'info',
            });
          }
        },
        onAutoRolledBack: ({ fromVersion, toVersion }) => {
          if (!cancelled) {
            showToast('Recovered from faulty update', {
              message: `Automatically rolled back ${fromVersion} to ${toVersion}.`,
              variant: 'warning',
            });
          }
        },
        onApkUpdateAvailable: ({ installed, latest }) => {
          if (!cancelled && isAndroidUpdateAvailable(installed, latest)) {
            setUpdatePrompt({ installed, latest });
          }
        },
      }).then((res) => {
        if (res && !cancelled) {
          try {
            localStorage.setItem(UPDATE_CHECK_STORAGE_KEY, String(Date.now()));
          } catch {
            // Ignore storage restriction
          }
        }
      });
    }, 3500);

    return () => {
      cancelled = true;
      window.clearTimeout(healthTimer);
      window.clearTimeout(otaTimer);
    };
  }, [showToast]);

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
    <AndroidUpdateModal
      isOpen={Boolean(updatePrompt)}
      installed={updatePrompt?.installed ?? null}
      latest={updatePrompt?.latest ?? null}
      onDismiss={() => setUpdatePrompt(null)}
    />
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
