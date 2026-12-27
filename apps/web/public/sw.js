/**
 * CampusOS ERP Service Worker
 * Handles official push notifications and notification clicks for /comm on desktop and mobile browsers.
 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'CampusOS Official Notice',
    body: 'You have a new update in your Department Communication Desk.',
    url: '/comm',
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed.title === 'string') {
        payload = {
          title: parsed.title,
          body: typeof parsed.body === 'string' ? parsed.body : payload.body,
          url: typeof parsed.url === 'string' ? parsed.url : '/comm',
        };
      }
    }
  } catch {
    // Fallback to default official notification text.
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: 'campusos-comm',
      renotify: true,
      data: { url: payload.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/comm';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => undefined);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
