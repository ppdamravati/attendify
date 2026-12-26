import { mkdir, writeFile } from 'node:fs/promises';

// The old host only forwards traffic. Release existing PWA clients from its offline shell.
await mkdir('dist', { recursive: true });
const worker = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  await self.registration.unregister();
  const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  await Promise.allSettled(tabs.map(tab => tab.navigate(tab.url)));
})()));
`;
for (const file of ['sw.js', 'firebase-messaging-sw.js']) await writeFile('dist/' + file, worker);
await writeFile('dist/index.html', '<a href="https://attendify.amplify.app/">Open Attendify</a>');
