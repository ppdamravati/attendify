import type { IncomingMessage, ServerResponse } from 'node:http';
import { sendJson } from './lib/http';
import { getServerConfig } from './lib/env';
import { recordApiTiming } from './lib/perf';
import { handleAuthRoute } from './routes/authRoutes';
import { handleAdminRoute } from './routes/adminRoutes';
import { handleDashboardRoute } from './routes/dashboardRoutes';
import { handleDataRoute } from './routes/dataRoutes';
import { handleRestGateway } from './routes/dbGateway';

export async function dispatchApiRequest(
  rawUrl: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const pathOnly = rawUrl.split('?')[0].replace(/^\/api/, '') || '/';
  const startedAt = performance.now();

  const originalEnd = res.end.bind(res);
  res.end = ((...args: Parameters<ServerResponse['end']>) => {
    const durationMs = Number((performance.now() - startedAt).toFixed(1));
    if (!res.headersSent) {
      res.setHeader('Server-Timing', `app;dur=${durationMs}`);
      res.setHeader('X-Response-Time-Ms', String(durationMs));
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

  // Safe health endpoint (never exposes secrets)
  if (pathOnly === '/health' && req.method === 'GET') {
    const cfg = getServerConfig();
    sendJson(res, 200, {
      ok: true,
      service: 'attendify-server',
      config: cfg.statusReport,
    });
    return;
  }

  try {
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

    if (pathOnly === '/db/rest') {
      const handled = await handleRestGateway(req, res);
      if (handled) return;
    }

    if (pathOnly.startsWith('/db/')) {
      const handled = await handleDataRoute(pathOnly.slice('/db'.length), req, res);
      if (handled) return;
    }

    sendJson(res, 404, { error: 'API endpoint not found.' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    console.error('[attendify-api-error]', pathOnly, msg);
    if (msg.includes('Server database credentials are not configured')) {
      const cfg = getServerConfig();
      sendJson(res, 503, {
        error: `Server environment configuration incomplete (SUPABASE_URL=${cfg.statusReport.hasSupabaseUrl ? 'set' : 'MISSING'}, SUPABASE_SECRET_KEY=${cfg.statusReport.hasSupabaseSecretKey ? 'set' : 'MISSING'}). If you just added them in Vercel, click Deployments -> Redeploy so Vercel injects the new variables.`,
      });
      return;
    }
    sendJson(res, 500, { error: msg.includes('JSON') ? 'Invalid request payload.' : 'Unexpected server error.' });
  }
}
