import * as Sentry from '@sentry/node';
import { getServerConfig } from './env';

let sentryInitialized = false;

const SENSITIVE_KEYS_RE =
  /password|otp|token|secret|cookie|authorization|apikey|api[_-]?key|csrf|session|email|prn|roll|student|attendance|signature|private[_-]?key/i;

const EMAIL_IN_TEXT_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

export function scrubSensitiveValue(input: unknown, depth = 0): unknown {
  if (depth > 5) return '[Truncated]';
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    return input
      .replace(EMAIL_IN_TEXT_RE, '[redacted-email]')
      .replace(/xkeysib-[a-zA-Z0-9_-]+/gi, '[redacted-key]')
      .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [redacted]');
  }
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => scrubSensitiveValue(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_KEYS_RE.test(k)) {
      out[k] = '[Filtered]';
    } else {
      out[k] = scrubSensitiveValue(v, depth + 1);
    }
  }
  return out;
}

export function sanitizeSentryEvent(rawEvent: Record<string, unknown>): Record<string, unknown> {
  const event: Record<string, unknown> = { ...rawEvent };
  try {
    if (event.request && typeof event.request === 'object') {
      const req = { ...(event.request as Record<string, unknown>) };
      delete req.cookies;
      delete req.data;
      if (req.headers && typeof req.headers === 'object') {
        const cleanHeaders: Record<string, unknown> = {};
        for (const [hk, hv] of Object.entries(req.headers as Record<string, unknown>)) {
          cleanHeaders[hk] = SENSITIVE_KEYS_RE.test(hk) ? '[Filtered]' : scrubSensitiveValue(hv);
        }
        req.headers = cleanHeaders;
      }
      event.request = req;
    }

    if (event.user) {
      delete event.user;
    }
    if (event.extra) {
      event.extra = scrubSensitiveValue(event.extra);
    }
    if (event.contexts) {
      event.contexts = scrubSensitiveValue(event.contexts);
    }
    if (typeof event.message === 'string') {
      event.message = scrubSensitiveValue(event.message);
    }
    if (Array.isArray(event.breadcrumbs)) {
      event.breadcrumbs = event.breadcrumbs.map((b) => scrubSensitiveValue(b));
    }
  } catch {
    // Never let scrubbing throw
  }
  return event;
}

export function ensureServerSentry(): boolean {
  if (sentryInitialized) return true;
  const cfg = getServerConfig();
  if (!cfg.sentryDsn) return false;

  try {
    Sentry.init({
      dsn: cfg.sentryDsn,
      environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
      tracesSampleRate: 0.05,
      traceLifecycle: 'static',
      ignoreErrors: [/AbortError/i],
      beforeSend(event) {
        return sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
      },
      beforeSendTransaction(tx) {
        return sanitizeSentryEvent(tx as unknown as Record<string, unknown>) as unknown as typeof tx;
      },
    });
    sentryInitialized = true;
    return true;
  } catch {
    return false;
  }
}

export function captureServerException(
  err: unknown,
  context?: { route?: string; method?: string; status?: number; correlationId?: string; jobType?: string }
): void {
  try {
    if (!ensureServerSentry()) return;
    Sentry.withScope((scope) => {
      if (context?.route) scope.setTag('api.route', context.route);
      if (context?.method) scope.setTag('http.method', context.method);
      if (context?.status) scope.setTag('http.status_code', String(context.status));
      if (context?.jobType) scope.setTag('job.type', context.jobType);
      if (context?.correlationId) scope.setTag('correlation_id', context.correlationId);
      Sentry.captureException(err instanceof Error ? err : new Error(String(scrubSensitiveValue(err))));
    });
  } catch {
    // Monitoring errors must never interrupt application requests
  }
}

export async function flushServerSentry(timeoutMs = 2000): Promise<boolean> {
  try {
    if (!sentryInitialized) return false;
    return await Sentry.flush(timeoutMs);
  } catch {
    return false;
  }
}
