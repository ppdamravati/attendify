import { build } from 'esbuild';

await build({
  entryPoints: ['server/vercelEntry.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  packages: 'external',
  outfile: 'api/index.mjs',
  sourcemap: false,
});

console.log('Built api/index.mjs successfully');
