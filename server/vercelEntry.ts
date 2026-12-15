import type { VercelRequest, VercelResponse } from '@vercel/node';
import { dispatchApiRequest } from './router';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const qPath = Array.isArray(req.query?.__path) ? req.query.__path[0] : req.query?.__path;
  const incomingUrl = new URL(req.url || '/api', 'http://localhost');
  if (typeof qPath === 'string' && qPath.startsWith('/api')) {
    incomingUrl.pathname = qPath;
    incomingUrl.searchParams.delete('__path');
  }
  const normalizedUrl = `${incomingUrl.pathname}${incomingUrl.search}`;
  await dispatchApiRequest(normalizedUrl, req, res);
}
