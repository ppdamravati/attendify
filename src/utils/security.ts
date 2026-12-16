import { isSupabaseConfigured, supabase } from '../lib/supabase';

const COMMON_WEAK_PASSWORDS = new Set([
  '123456789012',
  'password1234',
  'password12345',
  'attendify123',
  'attendify1234',
  'qwertyuiop12',
  'admin1234567',
  'student12345',
  'teacher12345',
  'letmein12345',
  'welcome12345',
  'aaaaaaaaaaaa',
]);

export interface PasswordEvaluation {
  valid: boolean;
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too weak' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
  checks: {
    minLength: boolean;
    hasMixedOrPassphrase: boolean;
    notCommon: boolean;
    supportsLongLength: boolean;
  };
  feedback: string;
}

export function evaluatePasswordStrength(
  password: string,
  minLength = 12
): PasswordEvaluation {
  const effectiveMin = Math.max(12, minLength);
  const lengthOk = password.length >= effectiveMin;
  const maxOk = password.length <= 128;
  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  const classCount = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  const isLongPassphrase = password.length >= 16 && classCount >= 2;
  const hasMixedOrPassphrase = classCount >= 3 || isLongPassphrase;
  const normalized = password.trim().toLowerCase();
  const notCommon = !COMMON_WEAK_PASSWORDS.has(normalized) && !/^(\w)\1{7,}$/.test(normalized);

  let rawScore = 0;
  if (password.length >= effectiveMin) rawScore += 1;
  if (password.length >= 15) rawScore += 1;
  if (classCount >= 3) rawScore += 1;
  if (classCount === 4 || password.length >= 20) rawScore += 1;

  if (!notCommon || !lengthOk) {
    rawScore = Math.min(rawScore, 1);
  }

  const score = Math.max(0, Math.min(4, rawScore)) as 0 | 1 | 2 | 3 | 4;
  const labels: Record<0 | 1 | 2 | 3 | 4, PasswordEvaluation['label']> = {
    0: 'Too weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very strong',
  };

  let feedback = 'Use a passphrase or mix uppercase, lowercase, numbers, and symbols.';
  if (!lengthOk) {
    feedback = `Use at least ${effectiveMin} characters (15+ recommended for standalone passwords).`;
  } else if (!maxOk) {
    feedback = 'Password cannot exceed 128 characters.';
  } else if (!notCommon) {
    feedback = 'Avoid common or repeated passwords.';
  } else if (!hasMixedOrPassphrase) {
    feedback = 'Include at least 3 character types or use a 16+ character multi-word passphrase.';
  } else {
    feedback = 'Strong password accepted.';
  }

  return {
    valid: lengthOk && maxOk && notCommon && hasMixedOrPassphrase,
    score,
    label: labels[score],
    checks: {
      minLength: lengthOk,
      hasMixedOrPassphrase,
      notCommon,
      supportsLongLength: maxOk,
    },
    feedback,
  };
}

export function maskEmailAddress(email: string): string {
  const clean = email.trim();
  const parts = clean.split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0] ?? '*'}***@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(6, local.length - 2))}@${domain}`;
}

export function getDeviceFingerprint(): { fingerprint: string; label: string } {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { fingerprint: 'ssr-context', label: 'Browser' };
  }

  const key = 'attendify-device-id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, id);
  }

  const ua = navigator.userAgent || 'Browser';
  const platform = navigator.platform || '';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const label = `${platform ? `${platform} · ` : ''}${ua.slice(0, 110)}`;
  return {
    fingerprint: `${id}:${platform}:${tz}`,
    label,
  };
}

export async function invokeEdgeFunction<T = Record<string, unknown>>(
  functionName: string,
  payload: Record<string, unknown>
): Promise<{ data: T | null; error: string | null; unavailable?: boolean; status?: number }> {
  if (!isSupabaseConfigured) {
    return { data: null, error: null, unavailable: true };
  }

  try {
    const { data, error } = await supabase.functions.invoke(functionName, {
      body: payload,
    });

    if (error) {
      const status = (error as { context?: { status?: number } })?.context?.status;
      // Edge function not yet deployed in remote project: allow non-blocking fallback only for optional guards where handled explicitly
      if (status === 404) {
        return { data: null, error: null, unavailable: true, status: 404 };
      }

      let message = error.message || 'Security service request failed';
      try {
        const ctxBody = (error as { context?: Response })?.context;
        if (ctxBody && typeof ctxBody.json === 'function') {
          const parsed = (await ctxBody.json()) as { error?: string };
          if (parsed?.error) message = parsed.error;
        }
      } catch {
        // Keep extracted message
      }

      return { data: (data as T) ?? null, error: message, status };
    }

    return { data: (data as T) ?? null, error: null };
  } catch {
    return { data: null, error: null, unavailable: true };
  }
}

export const TAB_SESSION_STORAGE_KEY = 'attendify-tab-session-active';
export const PERSIST_SESSION_STORAGE_KEY = 'attendify-persist-across-close';
export const CHUNK_RELOAD_GUARD_KEY = 'attendify-chunk-reload-attempted';

export function isChunkLoadFailure(errorMessage: string): boolean {
  const m = errorMessage.toLowerCase();
  return (
    m.includes('failed to fetch dynamically imported module') ||
    m.includes('importing a module script failed') ||
    m.includes('expected a javascript-or-wasm module script') ||
    m.includes('loading chunk') ||
    m.includes('chunkloaderror')
  );
}

export function clearCachesAndReloadApp(): void {
  const doReload = () => window.location.reload();
  const clearSw =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.update())))
          .catch(() => undefined)
      : Promise.resolve();
  const clearBuckets =
    typeof caches !== 'undefined'
      ? caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
          .catch(() => undefined)
      : Promise.resolve();

  void Promise.all([clearSw, clearBuckets]).finally(doReload);
}

/**
 * Deletes browser CacheStorage caches created by runtime/API/app layers.
 * Preserves nothing sensitive when closing or logging out.
 */
export function clearApplicationRuntimeCaches(): void {
  if (typeof window === 'undefined') return;
  if (typeof caches !== 'undefined') {
    void caches.keys().then((keys) => {
      for (const key of keys) {
        void caches.delete(key);
      }
    });
  }
}

export function clearSensitiveBrowserState(options?: { preserveTabFlag?: boolean }): void {
  if (typeof window === 'undefined') return;
  try {
    if (options?.preserveTabFlag) {
      const tabActive = sessionStorage.getItem(TAB_SESSION_STORAGE_KEY);
      const chunkGuard = sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY);
      sessionStorage.clear();
      if (tabActive) {
        sessionStorage.setItem(TAB_SESSION_STORAGE_KEY, tabActive);
      }
      if (chunkGuard) {
        sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, chunkGuard);
      }
    } else {
      sessionStorage.clear();
    }
  } catch {
    // Ignore storage restriction errors
  }
  try {
    localStorage.removeItem('attendify-manual-signout');
    if (!options?.preserveTabFlag) {
      localStorage.removeItem(PERSIST_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }
  clearApplicationRuntimeCaches();
}
