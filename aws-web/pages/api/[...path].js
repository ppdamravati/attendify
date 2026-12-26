import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { handler, useAmplifyDatabase } from '../../runtime.mjs';

export const config = { api: { bodyParser: false } };
let ready = false;
export default async function api(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!ready) {
    const origin = new URL(process.env.AMPLIFY_BACKEND_URL).origin;
    const db = createClient(origin, { awsCredentialsProvider: fromNodeProviderChain() });
    useAmplifyDatabase(origin, db, db.fetch.bind(db));
    ready = true;
  }
  // Next already routed this request. Ignore the Vercel-only rewrite parameter.
  delete req.query.__path;
  await handler(req, res);
}
