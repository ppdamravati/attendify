import type { VercelRequest, VercelResponse } from '@vercel/node';
import { flushBackgroundTasks, runWithRequestScope } from './lib/http';
import { dispatchApiRequest } from './router';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const qPath = Array.isArray(req.query?.__path) ? req.query.__path[0] : req.query?.__path;
  const incomingUrl = new URL(req.url || '/api', 'http://localhost');
  if (typeof qPath === 'string' && qPath.startsWith('/api')) {
    incomingUrl.pathname = qPath;
    incomingUrl.searchParams.delete('__path');
  }
  const normalizedUrl = `${incomingUrl.pathname}${incomingUrl.search}`;

  await runWithRequestScope(async () => {
    await dispatchApiRequest(normalizedUrl, req, res);
    const vercelCtxSym = Symbol.for('@vercel/request-context');
    const ctxStore = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } } | undefined>)[vercelCtxSym];
    const hasWaitUntil = typeof ctxStore?.get?.()?.waitUntil === 'function';
    if (!hasWaitUntil) {
      await flushBackgroundTasks({ timeoutMs: 2500 });
    }
  });
}
