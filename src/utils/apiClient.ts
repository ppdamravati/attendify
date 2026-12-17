import { isNativeAndroid, isNativeApp, resolveApiUrl } from '../lib/native';

let inMemoryCsrfToken: string | null = null;
let inMemoryNativeAccessToken: string | null = null;
let nativeRefreshHandler: (() => Promise<boolean>) | null = null;
let authRequestEpoch = 0;

interface InflightGetEntry {
  epoch: number;
  urlPath: string;
  controller: AbortController;
  promise: Promise<ApiResponse<unknown>>;
  invalidated: boolean;
}

const inflightGetRequests = new Map<string, InflightGetEntry>();

export function invalidateInflightGetRequests(pathPrefix?: string): void {
  if (!pathPrefix) {
    authRequestEpoch += 1;
    for (const [key, entry] of inflightGetRequests.entries()) {
      entry.invalidated = true;
      entry.controller.abort();
      inflightGetRequests.delete(key);
    }
    return;
  }

  for (const [key, entry] of inflightGetRequests.entries()) {
    if (entry.urlPath.startsWith(pathPrefix)) {
      entry.invalidated = true;
      entry.controller.abort();
      inflightGetRequests.delete(key);
    }
  }
}

export function setCsrfToken(token: string | null): void {
  if (token !== inMemoryCsrfToken) {
    invalidateInflightGetRequests();
  }
  inMemoryCsrfToken = token;
}

export function setNativeAccessToken(token: string | null): void {
  inMemoryNativeAccessToken = token;
}

export function getNativeAccessToken(): string | null {
  return inMemoryNativeAccessToken;
}

export function setNativeRefreshHandler(handler: (() => Promise<boolean>) | null): void {
  nativeRefreshHandler = handler;
}

export function getCsrfToken(): string | null {
  return inMemoryCsrfToken;
}

export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}

export function normalizeErrorText(raw: unknown, fallbackStatus?: number): string {
  if (typeof raw === 'string' && raw.trim()) {
    return raw;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { message?: unknown; error?: unknown; code?: unknown };
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return typeof obj.code === 'string' && obj.code.trim()
        ? `${obj.message} (${obj.code})`
        : obj.message;
    }
    if (obj.error) {
      return normalizeErrorText(obj.error, fallbackStatus);
    }
  }
  return fallbackStatus ? `Request failed (${fallbackStatus})` : 'An unexpected error occurred.';
}

async function executeApiFetch<T>(
  urlPath: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  body: Record<string, unknown> | undefined,
  timeoutMs: number,
  retryTransientGet: boolean,
  externalController?: AbortController,
  expectedEpoch?: number,
  entryRef?: InflightGetEntry
): Promise<ApiResponse<T>> {
  const controller = externalController ?? new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (body) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryCsrfToken && method !== 'GET') {
    headers['X-Attendify-CSRF'] = inMemoryCsrfToken;
  }
  if (isNativeApp() && inMemoryNativeAccessToken && !urlPath.startsWith('/api/auth/native/token')) {
    headers['Authorization'] = `Bearer ${inMemoryNativeAccessToken}`;
  }
  if (isNativeAndroid()) {
    headers['X-Attendify-Client'] = 'android-capacitor';
  }

  const requestUrl = resolveApiUrl(urlPath);
  const isEpochStale = (): boolean =>
    (typeof expectedEpoch === 'number' && expectedEpoch !== authRequestEpoch) || Boolean(entryRef?.invalidated);

  try {
    const response = await fetch(requestUrl, {
      method,
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (isEpochStale()) {
      return {
        ok: false,
        status: 401,
        data: null,
        error: 'Session changed during request.',
      };
    }

    if (retryTransientGet && method === 'GET' && [502, 503, 504].includes(response.status)) {
      await new Promise((r) => setTimeout(r, 350));
      if (isEpochStale()) {
        return { ok: false, status: 401, data: null, error: 'Session changed during request.' };
      }
      return executeApiFetch<T>(urlPath, method, body, timeoutMs, false, controller, expectedEpoch, entryRef);
    }

    const text = await response.text();
    if (isEpochStale()) {
      return { ok: false, status: 401, data: null, error: 'Session changed during request.' };
    }

    let parsed: (T & { error?: unknown; message?: unknown; csrfToken?: string }) | null = null;
    try {
      parsed = text ? (JSON.parse(text) as T & { error?: unknown; message?: unknown; csrfToken?: string }) : null;
    } catch {
      parsed = null;
    }

    if (parsed && typeof parsed.csrfToken === 'string') {
      if (parsed.csrfToken !== inMemoryCsrfToken) {
        inMemoryCsrfToken = parsed.csrfToken;
      }
    }

    if (
      response.status === 401 &&
      isNativeApp() &&
      nativeRefreshHandler &&
      !urlPath.startsWith('/api/auth/native/') &&
      urlPath !== '/api/auth/logout' &&
      retryTransientGet
    ) {
      const refreshed = await nativeRefreshHandler().catch(() => false);
      if (refreshed && !isEpochStale()) {
        return executeApiFetch<T>(urlPath, method, body, timeoutMs, false, controller, expectedEpoch, entryRef);
      }
    }

    if (!response.ok) {
      const errorSource = parsed?.error ?? parsed?.message;
      return {
        ok: false,
        status: response.status,
        data: parsed,
        error: normalizeErrorText(errorSource, response.status),
      };
    }

    return {
      ok: true,
      status: response.status,
      data: parsed,
      error: null,
    };
  } catch (err) {
    clearTimeout(timeout);
    if (isEpochStale()) {
      return { ok: false, status: 401, data: null, error: 'Session changed during request.' };
    }
    if (retryTransientGet && method === 'GET' && !(err instanceof Error && err.name === 'AbortError')) {
      await new Promise((r) => setTimeout(r, 350));
      if (isEpochStale()) {
        return { ok: false, status: 401, data: null, error: 'Session changed during request.' };
      }
      return executeApiFetch<T>(urlPath, method, body, timeoutMs, false, controller, expectedEpoch, entryRef);
    }
    return {
      ok: false,
      status: 0,
      data: null,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Request timed out. Please check your connection and try again.'
          : 'Network error communicating with authentication server.',
    };
  }
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options?: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: Record<string, unknown>;
    timeoutMs?: number;
    bypassDedupe?: boolean;
  }
): Promise<ApiResponse<T>> {
  const method = options?.method ?? (options?.body ? 'POST' : 'GET');
  const urlPath = path.startsWith('/api') ? path : `/api${path}`;
  const timeoutMs = options?.timeoutMs ?? 12_000;

  if (method === 'GET' && !options?.body) {
    const capturedEpoch = authRequestEpoch;
    const basePrefix = urlPath.split('?')[0];
    if (options?.bypassDedupe) {
      invalidateInflightGetRequests(basePrefix);
    }
    const key = `${capturedEpoch}:${urlPath}`;
    const existing = options?.bypassDedupe ? undefined : inflightGetRequests.get(key);
    if (existing && !existing.invalidated) {
      return existing.promise as Promise<ApiResponse<T>>;
    }
    const controller = new AbortController();
    const entry: InflightGetEntry = {
      epoch: capturedEpoch,
      urlPath,
      controller,
      invalidated: false,
      promise: Promise.resolve({ ok: false, status: 0, data: null, error: null }),
    };
    const reqPromise = executeApiFetch<T>(
      urlPath,
      'GET',
      undefined,
      timeoutMs,
      true,
      controller,
      capturedEpoch,
      entry
    ).finally(() => {
      if (inflightGetRequests.get(key) === entry) {
        inflightGetRequests.delete(key);
      }
    });
    entry.promise = reqPromise as Promise<ApiResponse<unknown>>;
    inflightGetRequests.set(key, entry);
    return reqPromise;
  }

  return executeApiFetch<T>(urlPath, method, options?.body, timeoutMs, false);
}
