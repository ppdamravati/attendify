const CLIENT_SENTRY_DSN = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim() ?? '';

const SENSITIVE_KEY_RE = /password|otp|token|secret|cookie|authorization|apikey|csrf|email|prn|roll|student|attendance/i;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

let sentryModulePromise: Promise<typeof import('@sentry/react')> | null = null;
let initialized = false;

export function scrubClientPayload<T>(value: T, depth = 0): T {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(EMAIL_RE, '[redacted-email]') as unknown as T;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 15).map((item) => scrubClientPayload(item, depth + 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    clean[k] = SENSITIVE_KEY_RE.test(k) ? '[Filtered]' : scrubClientPayload(v, depth + 1);
  }
  return clean as T;
}

export function sanitizeClientSentryEvent(rawEvent: Record<string, unknown>): Record<string, unknown> {
  const event: Record<string, unknown> = { ...rawEvent };
  try {
    if (event.user) delete event.user;
    if (event.request && typeof event.request === 'object') {
      const req = { ...(event.request as Record<string, unknown>) };
      delete req.cookies;
      delete req.headers;
      delete req.data;
      event.request = req;
    }
    if (event.extra) event.extra = scrubClientPayload(event.extra);
    if (event.contexts) event.contexts = scrubClientPayload(event.contexts);
    if (typeof event.message === 'string') event.message = scrubClientPayload(event.message);
    if (Array.isArray(event.breadcrumbs)) {
      event.breadcrumbs = event.breadcrumbs.map((b) => scrubClientPayload(b));
    }
  } catch {
    // Monitoring scrubber must never throw
  }
  return event;
}

/**
 * Lazy-initializes browser Sentry error tracking & 5% tracing without blocking initial render.
 * Session replay and PII collection are strictly disabled.
 */
export function scheduleClientSentryInit(): void {
  if (typeof window === 'undefined' || !CLIENT_SENTRY_DSN || initialized) return;

  const startInit = () => {
    if (initialized) return;
    initialized = true;
    sentryModulePromise = import('@sentry/react');
    void sentryModulePromise
      .then((Sentry) => {
        Sentry.init({
          dsn: CLIENT_SENTRY_DSN,
          tracesSampleRate: 0.05,
          traceLifecycle: 'static',
          replaysSessionSampleRate: 0,
          replaysOnErrorSampleRate: 0,
          ignoreErrors: [
            /ResizeObserver loop/i,
            /AbortError/i,
            /Non-Error promise rejection captured/i,
          ],
          beforeSend(event) {
            return sanitizeClientSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
          },
          beforeSendTransaction(tx) {
            return sanitizeClientSentryEvent(tx as unknown as Record<string, unknown>) as unknown as typeof tx;
          },
        });
      })
      .catch(() => {
        initialized = false;
      });
  };

  if ('requestIdleCallback' in window) {
    (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback(
      startInit,
      { timeout: 2500 }
    );
  } else {
    setTimeout(startInit, 1200);
  }
}

export function captureClientException(err: unknown, context?: Record<string, unknown>): void {
  if (!CLIENT_SENTRY_DSN) return;
  try {
    const promise = sentryModulePromise ?? import('@sentry/react');
    void promise
      .then((Sentry) => {
        Sentry.withScope((scope) => {
          if (context) {
            scope.setExtras(scrubClientPayload(context));
          }
          Sentry.captureException(err instanceof Error ? err : new Error(scrubClientPayload(String(err))));
        });
      })
      .catch(() => undefined);
  } catch {
    // Non-fatal
  }
}
