import type { IncomingMessage, ServerResponse } from 'node:http';
import { sendJson } from './lib/http';
import { getServerConfig } from './lib/env';
import { handleAuthRoute } from './routes/authRoutes';
import { handleAdminRoute } from './routes/adminRoutes';
import { handleDataRoute } from './routes/dataRoutes';

export async function dispatchApiRequest(
  rawUrl: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const pathOnly = rawUrl.split('?')[0].replace(/^\/api/, '') || '/';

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

    if (pathOnly.startsWith('/db/')) {
      const handled = await handleDataRoute(pathOnly.slice('/db'.length), req, res);
      if (handled) return;
    }

    sendJson(res, 404, { error: 'API endpoint not found.' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    console.error('[attendify-api-error]', pathOnly, msg);
    if (msg.includes('Server database credentials are not configured')) {
      sendJson(res, 503, {
        error: 'Server environment configuration incomplete: set SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in Vercel Server Environment Variables.',
      });
      return;
    }
    sendJson(res, 500, { error: msg.includes('JSON') ? 'Invalid request payload.' : 'Unexpected server error.' });
  }
}
