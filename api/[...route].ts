import type { VercelRequest, VercelResponse } from '@vercel/node';
import { dispatchApiRequest } from '../server/router';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  await dispatchApiRequest(req.url || '/api', req, res);
}
