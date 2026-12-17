import { Capacitor, registerPlugin } from '@capacitor/core';

export const DEFAULT_PRODUCTION_API_ORIGIN = 'https://attendify-olive-eta.vercel.app';
export const NATIVE_CLIENT_ID = 'attendify_android';
export const NATIVE_REDIRECT_URI = 'com.attendify.app://auth/callback';

export interface NativeDeviceKeyInfo {
  keystoreKeyId: string;
  publicKeySpkiBase64: string;
  hardwareBacked: boolean;
  securityLevel: string;
  deviceLabel: string;
}

export interface NativeSignedChallenge extends NativeDeviceKeyInfo {
  signatureBase64: string;
}

export interface NativeFreshLocationResult {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  provider: string;
  isMockLocation: boolean;
  timestampMs: number;
  ageMs: number;
}

interface AttendifySecurityPluginInterface {
  getDeviceKeyInfo(): Promise<NativeDeviceKeyInfo>;
  signChallenge(options: { challenge: string }): Promise<NativeSignedChallenge>;
  storeSecureRefresh(options: { payload: string }): Promise<void>;
  getSecureRefresh(): Promise<{ payload: string | null }>;
  clearSecureRefresh(): Promise<void>;
  savePendingPkce(options: { payload: string }): Promise<void>;
  consumePendingPkce(): Promise<{ payload: string | null }>;
}

interface AttendifyLocationPluginInterface {
  getFreshLocation(): Promise<NativeFreshLocationResult>;
}

const AttendifySecurity = registerPlugin<AttendifySecurityPluginInterface>('AttendifySecurity');
const AttendifyLocation = registerPlugin<AttendifyLocationPluginInterface>('AttendifyLocation');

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

export function resolveWebAppUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const origin = getApiBaseOrigin();
  return origin ? `${origin}${cleanPath}` : cleanPath;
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
    // Ignore outside native container
  }
}

export async function hideNativeSplashScreen(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { SplashScreen } = await import('@capacitor/splash-screen');
    await SplashScreen.hide({ fadeOutDuration: 220 });
  } catch {
    // Non-fatal
  }
}

export async function triggerNativeHaptic(
  kind: 'light' | 'medium' | 'success' | 'warning' | 'error'
): Promise<void> {
  try {
    if (isNativeApp()) {
      const { Haptics, ImpactStyle, NotificationType } = await import('@capacitor/haptics');
      if (kind === 'light') {
        await Haptics.impact({ style: ImpactStyle.Light });
      } else if (kind === 'medium') {
        await Haptics.impact({ style: ImpactStyle.Medium });
      } else if (kind === 'success') {
        await Haptics.notification({ type: NotificationType.Success });
      } else if (kind === 'warning') {
        await Haptics.notification({ type: NotificationType.Warning });
      } else {
        await Haptics.notification({ type: NotificationType.Error });
      }
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (kind === 'success') navigator.vibrate([40, 30, 80]);
      else if (kind === 'error') navigator.vibrate([90, 40, 90]);
      else navigator.vibrate(25);
    }
  } catch {
    // Ignore devices without vibration motor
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
        if (!rootPaths.has(currentPath) && (canGoBack || window.history.length > 1)) {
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

// ---------- Android Keystore Device & Encrypted Refresh Vault ----------

export async function getNativeDeviceKeyInfo(): Promise<NativeDeviceKeyInfo | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await AttendifySecurity.getDeviceKeyInfo();
  } catch {
    return null;
  }
}

export async function signNativeKeystoreChallenge(challenge: string): Promise<NativeSignedChallenge | null> {
  if (!isNativeAndroid()) return null;
  return await AttendifySecurity.signChallenge({ challenge });
}

export interface StoredNativeRefreshRecord {
  refreshToken: string;
  userId: string;
  keystoreKeyId?: string | null;
}

export async function storeNativeRefreshVault(record: StoredNativeRefreshRecord): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    await AttendifySecurity.storeSecureRefresh({ payload: JSON.stringify(record) });
    return true;
  } catch {
    return false;
  }
}

export async function loadNativeRefreshVault(): Promise<StoredNativeRefreshRecord | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await AttendifySecurity.getSecureRefresh();
    if (!res?.payload) return null;
    const parsed = JSON.parse(res.payload) as StoredNativeRefreshRecord;
    if (!parsed?.refreshToken || !parsed?.userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function clearNativeRefreshVault(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await AttendifySecurity.clearSecureRefresh();
  } catch {
    // Ignore cleanup errors
  }
}

// ---------- Browser-Based OAuth2 + PKCE Flow (Chrome Custom Tabs) ----------

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let inMemoryPendingPkce: { state: string; codeVerifier: string; createdAtMs: number } | null = null;

export async function startNativePkceBrowserFlow(entryPath: '/auth/native-bridge' | '/register' | '/forgot-password' = '/auth/native-bridge'): Promise<void> {
  if (!isNativeApp()) return;
  const { Browser } = await import('@capacitor/browser');

  if (entryPath !== '/auth/native-bridge') {
    await Browser.open({
      url: resolveWebAppUrl(entryPath),
      presentationStyle: 'popover',
      toolbarColor: '#4F46E5',
    });
    return;
  }

  const verifierBytes = new Uint8Array(48);
  crypto.getRandomValues(verifierBytes);
  const codeVerifier = toBase64Url(verifierBytes);

  const stateBytes = new Uint8Array(24);
  crypto.getRandomValues(stateBytes);
  const state = toBase64Url(stateBytes);

  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  const codeChallenge = toBase64Url(new Uint8Array(digest));

  inMemoryPendingPkce = { state, codeVerifier, createdAtMs: Date.now() };
  try {
    await AttendifySecurity.savePendingPkce({ payload: JSON.stringify(inMemoryPendingPkce) });
  } catch {
    // In-memory state stays active as fallback
  }

  const target = new URL(resolveWebAppUrl('/auth/native-bridge'));
  target.searchParams.set('client_id', NATIVE_CLIENT_ID);
  target.searchParams.set('redirect_uri', NATIVE_REDIRECT_URI);
  target.searchParams.set('code_challenge', codeChallenge);
  target.searchParams.set('code_challenge_method', 'S256');
  target.searchParams.set('state', state);

  await Browser.open({
    url: target.toString(),
    presentationStyle: 'popover',
    toolbarColor: '#4F46E5',
  });
}

export async function consumeMatchingNativePkceCallback(url: string): Promise<
  | { ok: true; code: string; codeVerifier: string; redirectUri: string; clientId: string }
  | { ok: false; ignored?: boolean; error?: string }
> {
  if (!url.startsWith(NATIVE_REDIRECT_URI)) {
    return { ok: false, ignored: true };
  }

  try {
    const { Browser } = await import('@capacitor/browser');
    await Browser.close().catch(() => undefined);
  } catch {
    // Ignore close errors
  }

  const parsed = new URL(url);
  const errorParam = parsed.searchParams.get('error');
  if (errorParam) {
    return { ok: false, error: parsed.searchParams.get('error_description') || errorParam };
  }

  const code = parsed.searchParams.get('code') ?? '';
  const state = parsed.searchParams.get('state') ?? '';
  if (!code || !state) {
    return { ok: false, error: 'Authorization callback missing code or state.' };
  }

  let pending = inMemoryPendingPkce;
  inMemoryPendingPkce = null;
  if (isNativeAndroid()) {
    try {
      const vaultRes = await AttendifySecurity.consumePendingPkce();
      if (!pending && vaultRes?.payload) {
        pending = JSON.parse(vaultRes.payload) as { state: string; codeVerifier: string; createdAtMs: number };
      }
    } catch {
      // Fallback to in-memory
    }
  }

  if (!pending || Date.now() - pending.createdAtMs > 15 * 60_000) {
    return { ok: false, error: 'Mobile login request expired. Please start sign-in again.' };
  }
  if (pending.state !== state) {
    return { ok: false, error: 'Authorization state mismatch detected and rejected.' };
  }

  return {
    ok: true,
    code,
    codeVerifier: pending.codeVerifier,
    redirectUri: NATIVE_REDIRECT_URI,
    clientId: NATIVE_CLIENT_ID,
  };
}

// ---------- High-Accuracy Native Geolocation & Mock-Location Check ----------

export async function acquireFreshNativeLocation(): Promise<NativeFreshLocationResult> {
  if (isNativeAndroid()) {
    try {
      return await AttendifyLocation.getFreshLocation();
    } catch (nativeErr) {
      const msg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr);
      if (/denied|disabled/i.test(msg)) {
        throw nativeErr instanceof Error ? nativeErr : new Error(msg);
      }
      // Fall back to @capacitor/geolocation if custom provider timed out
      const { Geolocation } = await import('@capacitor/geolocation');
      const perm = await Geolocation.requestPermissions({ permissions: ['location'] });
      if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
        throw new Error('Location permission denied. Enable precise Location permission for Attendify in Android Settings.');
      }
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 12_000,
      });
      return {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracyMeters: Math.round(pos.coords.accuracy),
        provider: 'capacitor_geolocation',
        isMockLocation: false,
        timestampMs: pos.timestamp,
        ageMs: Math.max(0, Date.now() - pos.timestamp),
      };
    }
  }

  return new Promise<NativeFreshLocationResult>((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation unavailable.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: Math.round(pos.coords.accuracy),
          provider: 'browser',
          isMockLocation: false,
          timestampMs: pos.timestamp,
          ageMs: Math.max(0, Date.now() - pos.timestamp),
        }),
      (err) => reject(err),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12_000 }
    );
  });
}

// ---------- Native Android Push Notifications (@capacitor/push-notifications) ----------

let activeNativeFcmToken: string | null = null;

export function getActiveNativeFcmToken(): string | null {
  return activeNativeFcmToken;
}

export function clearActiveNativeFcmToken(): void {
  activeNativeFcmToken = null;
}

export function registerNativePushTapListener(onDeepLink: (link: string) => void): () => void {
  if (!isNativeAndroid()) {
    return () => undefined;
  }
  let removed = false;
  let handleRef: { remove: () => Promise<void> } | null = null;

  void import('@capacitor/push-notifications')
    .then(async ({ PushNotifications }) => {
      if (removed) return;
      const handle = await PushNotifications.addListener('pushNotificationActionPerformed', (act) => {
        if (removed) return;
        const link = typeof act.notification?.data?.link === 'string' ? act.notification.data.link : '';
        if (link && link.startsWith('/')) {
          onDeepLink(link);
        }
      });
      if (removed) {
        void handle.remove().catch(() => undefined);
      } else {
        handleRef = handle;
      }
    })
    .catch(() => undefined);

  return () => {
    removed = true;
    if (handleRef) {
      void handleRef.remove().catch(() => undefined);
    }
  };
}

export async function initializeNativePushListeners(options: {
  onToken: (token: string) => Promise<void>;
  onNotificationReceived: (payload: { title?: string; body?: string; link?: string }) => void;
  onDeepLink: (link: string) => void;
  skipActionListener?: boolean;
}): Promise<() => void> {
  if (!isNativeAndroid()) {
    return () => undefined;
  }
  const cleanups: Array<{ remove: () => Promise<void> }> = [];
  let active = true;

  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    const permStatus = await PushNotifications.checkPermissions();
    if (!active) return () => undefined;

    if (permStatus.receive === 'prompt') {
      await PushNotifications.requestPermissions().catch(() => undefined);
    }
    const finalStatus = await PushNotifications.checkPermissions();
    if (!active || finalStatus.receive !== 'granted') {
      return () => undefined;
    }

    const regHandle = await PushNotifications.addListener('registration', (tok) => {
      if (active && tok?.value) {
        activeNativeFcmToken = tok.value;
        void options.onToken(tok.value);
      }
    });
    cleanups.push(regHandle);

    const errHandle = await PushNotifications.addListener('registrationError', () => {
      // Gracefully ignore when google-services.json has not yet been provisioned
    });
    cleanups.push(errHandle);

    const recvHandle = await PushNotifications.addListener('pushNotificationReceived', (notif) => {
      if (!active) return;
      const link = typeof notif.data?.link === 'string' ? notif.data.link : undefined;
      options.onNotificationReceived({ title: notif.title, body: notif.body, link });
    });
    cleanups.push(recvHandle);

    if (!options.skipActionListener) {
      const actionHandle = await PushNotifications.addListener('pushNotificationActionPerformed', (act) => {
        if (!active) return;
        const link = typeof act.notification?.data?.link === 'string' ? act.notification.data.link : '';
        if (link && link.startsWith('/')) {
          options.onDeepLink(link);
        }
      });
      cleanups.push(actionHandle);
    }

    await PushNotifications.register().catch(() => undefined);
  } catch {
    // Native push stays disabled safely if Firebase Messaging isn't configured yet
  }

  return () => {
    active = false;
    for (const h of cleanups) {
      void h.remove().catch(() => undefined);
    }
  };
}
