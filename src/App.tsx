import { useEffect } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { attendifyQueryClient } from './lib/queryClient';
import { hideNativeSplashScreen, registerNativeBackButton, syncNativeStatusBar } from './lib/native';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { ToastProvider, useToast } from './contexts/ToastContext';
import { ConnectivityProvider } from './contexts/ConnectivityContext';
import { AuthProvider } from './contexts/AuthContext';
import { AppErrorBoundary } from './components/ui/ErrorPages';
import { AppRoutes } from './routes/AppRoutes';

function NativeRuntimeBridge() {
  const { showToast } = useToast();
  const { resolvedTheme } = useTheme();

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
