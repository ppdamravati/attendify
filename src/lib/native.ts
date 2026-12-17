import { Capacitor } from '@capacitor/core';

export const DEFAULT_PRODUCTION_API_ORIGIN = 'https://attendify-olive-eta.vercel.app';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getApiBaseOrigin(): string {
  if (!isNativeApp()) {
    return '';
  }
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (configured && /^https:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  return DEFAULT_PRODUCTION_API_ORIGIN;
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalized = path.startsWith('/api') ? path : path.startsWith('/') ? `/api${path}` : `/api/${path}`;
  const origin = getApiBaseOrigin();
  return origin ? `${origin}${normalized}` : normalized;
}

export async function syncNativeStatusBar(resolvedTheme: 'light' | 'dark'): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => undefined);
    if (resolvedTheme === 'dark') {
      await StatusBar.setStyle({ style: Style.Dark });
      if (isNativeAndroid()) {
        await StatusBar.setBackgroundColor({ color: '#09090B' });
      }
    } else {
      await StatusBar.setStyle({ style: Style.Light });
      if (isNativeAndroid()) {
        await StatusBar.setBackgroundColor({ color: '#F8FAFC' });
      }
    }
  } catch {
    // Ignore when running outside native container or in unit tests
  }
}

export async function hideNativeSplashScreen(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { SplashScreen } = await import('@capacitor/splash-screen');
    await SplashScreen.hide({ fadeOutDuration: 220 });
  } catch {
    // Non-fatal if splash screen already dismissed
  }
}

export async function checkNativeNetworkOnline(): Promise<boolean | null> {
  if (!isNativeApp()) return null;
  try {
    const { Network } = await import('@capacitor/network');
    const status = await Network.getStatus();
    return Boolean(status.connected);
  } catch {
    return null;
  }
}

export function subscribeNativeNetwork(onChange: (connected: boolean) => void): () => void {
  if (!isNativeApp()) {
    return () => undefined;
  }
  let removed = false;
  let listenerHandle: { remove: () => Promise<void> } | null = null;

  void import('@capacitor/network')
    .then(async ({ Network }) => {
      if (removed) return;
      const initial = await Network.getStatus().catch(() => null);
      if (!removed && initial) {
        onChange(Boolean(initial.connected));
      }
      const handle = await Network.addListener('networkStatusChange', (status) => {
        if (!removed) {
          onChange(Boolean(status.connected));
        }
      });
      if (removed) {
        void handle.remove();
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => undefined);

  return () => {
    removed = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => undefined);
    }
  };
}

export function registerNativeBackButton(options: {
  onExitWarning?: () => void;
}): () => void {
  if (!isNativeAndroid()) {
    return () => undefined;
  }
  let removed = false;
  let lastBackPressMs = 0;
  let listenerHandle: { remove: () => Promise<void> } | null = null;

  const rootPaths = new Set([
    '/',
    '/login',
    '/student/dashboard',
    '/teacher/dashboard',
    '/admin/dashboard',
    '/hod/dashboard',
    '/parent/dashboard',
  ]);

  void import('@capacitor/app')
    .then(async ({ App }) => {
      if (removed) return;
      const handle = await App.addListener('backButton', ({ canGoBack }) => {
        if (typeof document !== 'undefined') {
          const openDialog = document.querySelector('[role="dialog"], [aria-modal="true"]');
          if (openDialog) {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            return;
          }
        }

        const currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';
        if (canGoBack && !rootPaths.has(currentPath) && window.history.length > 1) {
          window.history.back();
          return;
        }

        const now = Date.now();
        if (now - lastBackPressMs < 2000) {
          void App.exitApp();
        } else {
          lastBackPressMs = now;
          options.onExitWarning?.();
        }
      });
      if (removed) {
        void handle.remove();
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => undefined);

  return () => {
    removed = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => undefined);
    }
  };
}
