import { useEffect } from 'react';
import { BrowserRouter, useNavigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { attendifyQueryClient, invalidateAttendanceQueries } from './lib/queryClient';
import {
  getNativeDeviceKeyInfo,
  hideNativeSplashScreen,
  initializeNativePushListeners,
  isNativeAndroid,
  registerNativeBackButton,
  syncNativeStatusBar,
} from './lib/native';
import { apiRequest } from './utils/apiClient';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { ToastProvider, useToast } from './contexts/ToastContext';
import { ConnectivityProvider } from './contexts/ConnectivityContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AppErrorBoundary } from './components/ui/ErrorPages';
import { AppRoutes } from './routes/AppRoutes';

function NativeRuntimeBridge() {
  const { showToast } = useToast();
  const { resolvedTheme } = useTheme();
  const { user, profile } = useAuth();
  const navigate = useNavigate();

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

  const activeUserId = profile?.status === 'active' ? user?.id ?? null : null;
  const pushOptOut = (profile?.notification_preferences as { native_push?: boolean } | undefined)?.native_push === false;

  useEffect(() => {
    if (!isNativeAndroid() || !activeUserId || pushOptOut) return;
    let cleanupPush: () => void = () => undefined;
    let cancelled = false;

    const timer = window.setTimeout(() => {
      void initializeNativePushListeners({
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

  return null;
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
