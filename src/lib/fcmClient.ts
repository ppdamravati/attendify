import { apiRequest } from '../utils/apiClient';
import { isNativeApp } from './native';

const FCM_TOKEN_STORAGE_KEY = 'attendify-fcm-device-token';

const FIREBASE_CONFIG = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() ?? '',
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() ?? '',
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() ?? '',
  storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim() ?? '',
  messagingSenderId: (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined)?.trim() ?? '',
  appId: (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() ?? '',
};

const VAPID_KEY = (import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim() ?? '';

const FCM_DISABLED = (import.meta.env.VITE_DISABLE_FCM_PUSH as string | undefined)?.trim().toLowerCase() === 'true';

export function isFcmClientConfigured(): boolean {
  if (FCM_DISABLED || isNativeApp()) return false;
  return Boolean(
    FIREBASE_CONFIG.apiKey &&
      FIREBASE_CONFIG.projectId &&
      FIREBASE_CONFIG.messagingSenderId &&
      FIREBASE_CONFIG.appId &&
      VAPID_KEY
  );
}

function detectPwaPlatform(): 'web' | 'android_pwa' | 'ios_pwa' | 'desktop_pwa' {
  if (typeof window === 'undefined') return 'web';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  if (!standalone) return 'web';
  const ua = navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) return 'android_pwa';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios_pwa';
  return 'desktop_pwa';
}

async function getMessagingInstance() {
  if (typeof window === 'undefined' || !isFcmClientConfigured()) return null;
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return null;
  }

  const [{ getApps, initializeApp }, { getMessaging, isSupported }] = await Promise.all([
    import('firebase/app'),
    import('firebase/messaging'),
  ]);

  const supported = await isSupported().catch(() => false);
  if (!supported) return null;

  const app = getApps().length > 0 ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
  return getMessaging(app);
}

async function waitForServiceWorkerActive(reg: ServiceWorkerRegistration, timeoutMs = 6000): Promise<ServiceWorkerRegistration> {
  if (reg.active?.state === 'activated') return reg;
  const target = reg.active || reg.installing || reg.waiting;
  if (!target) return reg;
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, timeoutMs);
    const onState = () => {
      if (target.state === 'activated' || target.state === 'redundant' || reg.active?.state === 'activated') {
        window.clearTimeout(timer);
        target.removeEventListener('statechange', onState);
        resolve();
      }
    };
    target.addEventListener('statechange', onState);
    if (target.state === 'activated') onState();
  });
  return reg;
}

export async function registerFcmDeviceToken(userId?: string): Promise<{ ok: boolean; token?: string; reason?: string }> {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return { ok: false, reason: 'notifications_unsupported' };
    }
    if (!isFcmClientConfigured()) {
      return { ok: false, reason: 'fcm_not_configured' };
    }
    if (Notification.permission !== 'granted') {
      return { ok: false, reason: `permission_${Notification.permission}` };
    }

    const messaging = await getMessagingInstance();
    if (!messaging) return { ok: false, reason: 'messaging_unsupported' };

    // Isolated service worker scope prevents conflict with Workbox PWA /sw.js
    const swRegRaw = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/firebase-cloud-messaging-push-scope',
    });
    const swReg = await waitForServiceWorkerActive(swRegRaw);

    const { getToken } = await import('firebase/messaging');
    const token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: swReg,
    });

    if (!token) {
      return { ok: false, reason: 'empty_token' };
    }

    // Bind cache entry to userId so shared-browser account switches always re-claim device ownership server-side
    const expectedCacheValue = userId ? `${userId}:${token}` : token;
    const prev = localStorage.getItem(FCM_TOKEN_STORAGE_KEY);
    if (prev !== expectedCacheValue) {
      const regRes = await apiRequest('/api/notifications/devices/register', {
        method: 'POST',
        body: {
          token,
          platform: detectPwaPlatform(),
          deviceLabel: navigator.userAgent.slice(0, 100),
        },
      });
      if (!regRes.ok) {
        return { ok: false, reason: regRes.error ?? 'server_register_failed' };
      }
      localStorage.setItem(FCM_TOKEN_STORAGE_KEY, expectedCacheValue);
    }

    return { ok: true, token };
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 140) : 'fcm_init_error';
    return { ok: false, reason: msg || 'fcm_init_error' };
  }
}

export async function unregisterFcmDeviceToken(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const stored = localStorage.getItem(FCM_TOKEN_STORAGE_KEY);
    if (stored) {
      const sep = stored.indexOf(':');
      const token = sep > 0 ? stored.slice(sep + 1) : stored;
      await apiRequest('/api/notifications/devices/unregister', {
        method: 'DELETE',
        body: { token },
      });
    }
  } catch {
    // Non-fatal on logout
  } finally {
    try {
      localStorage.removeItem(FCM_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
  }
}

export async function subscribeForegroundFcmMessages(
  onNotify: (payload: { title: string; body: string; link?: string }) => void
): Promise<() => void> {
  try {
    if (typeof window === 'undefined' || !isFcmClientConfigured() || Notification.permission !== 'granted') {
      return () => undefined;
    }
    const messaging = await getMessagingInstance();
    if (!messaging) return () => undefined;

    const { onMessage } = await import('firebase/messaging');
    const unsub = onMessage(messaging, (msg) => {
      onNotify({
        title: msg.notification?.title ?? 'Attendify Update',
        body: msg.notification?.body ?? 'You have a new academic notification.',
        link: typeof msg.data?.link === 'string' ? msg.data.link : undefined,
      });
    });
    return unsub;
  } catch {
    return () => undefined;
  }
}
