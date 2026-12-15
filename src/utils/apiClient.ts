let inMemoryCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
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

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options?: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: Record<string, unknown>;
    timeoutMs?: number;
  }
): Promise<ApiResponse<T>> {
  const method = options?.method ?? (options?.body ? 'POST' : 'GET');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? 15_000);

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options?.body) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryCsrfToken && method !== 'GET') {
    headers['X-Attendify-CSRF'] = inMemoryCsrfToken;
  }

  try {
    const response = await fetch(path.startsWith('/api') ? path : `/api${path}`, {
      method,
      headers,
      credentials: 'include',
      body: options?.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    const text = await response.text();
    let parsed: (T & { error?: unknown; message?: unknown; csrfToken?: string }) | null = null;
    try {
      parsed = text ? (JSON.parse(text) as T & { error?: unknown; message?: unknown; csrfToken?: string }) : null;
    } catch {
      parsed = null;
    }

    if (parsed && typeof parsed.csrfToken === 'string') {
      setCsrfToken(parsed.csrfToken);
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
    return {
      ok: false,
      status: 0,
      data: null,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Request timed out. Please try again.'
          : 'Network error communicating with authentication server.',
    };
  }
}
