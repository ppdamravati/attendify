import { handleDocuments } from './routes/documents';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { applyCorsHeaders, HttpError, sendJson } from './lib/http';
import { getServerConfig, getServerDb } from './lib/env';
import { getApiPerformanceSummary, recordApiTiming } from './lib/perf';
import { pingRedisHealth } from './lib/redis';
import { captureServerException } from './lib/sentry';
import { handleAuthRoute } from './routes/authRoutes';
import { handleAdminRoute } from './routes/adminRoutes';
import { handleDashboardRoute } from './routes/dashboardRoutes';
import { handleDataRoute } from './routes/dataRoutes';
import { handleRestGateway } from './routes/dbGateway';
import { handleNotificationRoute } from './routes/notificationRoutes';
import { handlePresenceRoute } from './routes/presenceRoutes';
import { handleAppReleaseRoute } from './routes/otaRoutes';
import { handleQstashCallback } from './services/qstash';
import { getSessionFromRequest, isAdminMfaSatisfied } from './services/sessions';

export async function dispatchApiRequest(
  rawUrl: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const urlObj = new URL(rawUrl || '/', 'http://localhost');
  const pathOnly = urlObj.pathname.replace(/^\/api/, '') || '/';
  const startedAt = performance.now();

  const corsAllowed = applyCorsHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.statusCode = corsAllowed ? 204 : 403;
    res.end();
    return;
  }
  const correlationId =
    typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
      ? req.headers['x-request-id'].trim().slice(0, 64)
      : crypto.randomUUID();

  const originalEnd = res.end.bind(res);
  res.end = ((...args: Parameters<ServerResponse['end']>) => {
    const durationMs = Number((performance.now() - startedAt).toFixed(1));
    if (!res.headersSent) {
      res.setHeader('Server-Timing', `app;dur=${durationMs}`);
      res.setHeader('X-Response-Time-Ms', String(durationMs));
      res.setHeader('X-Request-Id', correlationId);
    }
    recordApiTiming({
      route: pathOnly,
      method: req.method ?? 'GET',
      status: res.statusCode || 200,
      durationMs,
      recordedAt: new Date().toISOString(),
    });
    return originalEnd(...args);
  }) as ServerResponse['end'];

  // Safe health endpoint for Better Stack & uptime monitors (never returns HTML or leaks secrets/PII)
  if (pathOnly === '/health' && req.method === 'GET') {
    const cfg = getServerConfig();
    if (!res.headersSent) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    }
    if (!cfg.statusReport.supabaseConfigured) {
      sendJson(res, 503, {
        ok: false,
        service: 'attendify-server',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (urlObj.searchParams.get('probe') === '1') {
      const session = await getSessionFromRequest(req);
      if (!session || session.role !== 'admin' || session.profileStatus !== 'active' || !(await isAdminMfaSatisfied(session))) {
        sendJson(res, 403, {
          ok: false,
          error: 'Administrator authentication with verified MFA is required for dependency probes.',
        });
        return;
      }
      const db = getServerDb();
      const [dbCheck, redisCheck] = await Promise.all([
        db.from('institution_settings').select('id').limit(1).maybeSingle(),
        pingRedisHealth(),
      ]);
      const healthy = !dbCheck.error;
      sendJson(res, healthy ? 200 : 503, {
        ok: healthy,
        service: 'attendify-server',
        timestamp: new Date().toISOString(),
        databaseOk: !dbCheck.error,
        redisConnected: redisCheck.connected,
        config: cfg.statusReport,
      });
      return;
    }

    sendJson(res, 200, {
      ok: true,
      service: 'attendify-server',
      timestamp: new Date().toISOString(),
    });
    return;
  }

  try {
    if (pathOnly.startsWith('/app/')) {
      const handled = await handleAppReleaseRoute(pathOnly.slice('/app'.length), req, res);
      if (handled) return;
    }

    if (pathOnly === '/jobs/qstash') {
      const handled = await handleQstashCallback(req, res);
      if (handled) return;
    }

    if (pathOnly.startsWith('/presence/')) {
      const handled = await handlePresenceRoute(pathOnly.slice('/presence'.length), req, res);
      if (handled) return;
    }

    if (pathOnly.startsWith('/notifications/')) {
      const handled = await handleNotificationRoute(pathOnly.slice('/notifications'.length), req, res);
      if (handled) return;
    }

    if (pathOnly.startsWith('/auth/')) {
      const handled = await handleAuthRoute(pathOnly.slice('/auth'.length), req, res);
      if (handled) return;
    }

    if (pathOnly.startsWith('/admin/')) {
      const handled = await handleAdminRoute(pathOnly.slice('/admin'.length), req, res);
      if (handled) return;
    }

    if (pathOnly.startsWith('/dashboard/')) {
      const handled = await handleDashboardRoute(pathOnly.slice('/dashboard'.length), req, res);
      if (handled) return;
    }

    if (pathOnly === '/documents' && getServerConfig().usesAmplify) {
      await handleDocuments(req, res);
      return;
    }

    if (pathOnly === '/db/rest') {
      const handled = await handleRestGateway(req, res);
      if (handled) return;
    }

    if (pathOnly.startsWith('/db/')) {
      const handled = await handleDataRoute(pathOnly.slice('/db'.length), req, res);
      if (handled) return;
    }

    if (pathOnly === '/perf' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, api: getApiPerformanceSummary() });
      return;
    }

    sendJson(res, 404, { error: 'API endpoint not found.' });
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.status >= 500) {
        captureServerException(err, { route: pathOnly, method: req.method, status: err.status, correlationId });
      }
      sendJson(res, err.status, { error: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Internal server error';
    const errName = err instanceof Error ? err.name : '';
    console.error('[attendify-api-error]', correlationId, pathOnly, msg);
    captureServerException(err, { route: pathOnly, method: req.method, status: 500, correlationId });
    if (msg.includes('Server database credentials are not configured')) {
      const cfg = getServerConfig();
      sendJson(res, 503, {
        error: `Server environment configuration incomplete (SUPABASE_URL=${cfg.statusReport.hasSupabaseUrl ? 'set' : 'MISSING'}, SUPABASE_SECRET_KEY=${cfg.statusReport.hasSupabaseSecretKey ? 'set' : 'MISSING'}). If you just added them in Vercel, click Deployments -> Redeploy so Vercel injects the new variables.`,
      });
      return;
    }
    if (errName === 'AbortError' || errName === 'TimeoutError' || /timed out|timeout/i.test(msg)) {
      sendJson(res, 504, { error: 'Upstream database request timed out. Please retry.', correlationId });
      return;
    }
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(msg)) {
      sendJson(res, 503, { error: 'Database connection temporarily unavailable. Please retry shortly.', correlationId });
      return;
    }
    sendJson(res, 500, { error: msg.includes('JSON') ? 'Invalid request payload.' : 'Unexpected server error.', correlationId });
  }
}
