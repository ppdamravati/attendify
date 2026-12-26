import { build } from 'esbuild';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { build as vite } from 'vite';

if (!process.env.AMPLIFY_BACKEND_URL || !process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY) throw Error('Amplify backend required');
process.env.VITE_SUPABASE_URL = process.env.AMPLIFY_BACKEND_URL;
process.env.VITE_SUPABASE_ANON_KEY = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
process.env.VITE_AMPLIFY = 'true';
for (const name of Object.keys(process.env).filter(k => k.startsWith('VITE_FIREBASE_'))) {
  process.env[name] = process.env[name].trim().replace(/^["']|["'],?$/g, '');
}
await vite();
await cp('dist', 'aws-web/public', { recursive: true });
await writeFile('aws-web/shell.json', JSON.stringify(await readFile('dist/index.html', 'utf8')));
await build({
  stdin: {
    contents: `
      export { default as handler } from './server/vercelEntry';
      export { useAmplifyDatabase } from './server/lib/env';
    `,
    resolveDir: process.cwd()
  },
  bundle: true, platform: 'node', target: 'node22', format: 'esm',
  packages: 'external', outfile: 'aws-web/runtime.mjs'
});
