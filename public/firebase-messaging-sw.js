/* Attendify Privacy-Safe Web Push Service Worker (CSP 'self' compatible — zero external script imports) */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { notification: { title: 'Attendify', body: 'You have a new academic notification.' } };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = typeof notif.title === 'string' && notif.title ? notif.title : 'Attendify';
  const body = typeof notif.body === 'string' && notif.body ? notif.body : 'Open Attendify to view your latest update.';
  const targetUrl = typeof data.link === 'string' && data.link.startsWith('/') ? data.link : '/';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: data.tag || 'attendify-academic',
      data: { link: targetUrl },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = event.notification?.data?.link || '/';
  const absoluteTarget = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if ('navigate' in client) {
            client.navigate(absoluteTarget).catch(() => undefined);
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(absoluteTarget);
      }
      return undefined;
    })
  );
});
