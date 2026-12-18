/* global self, clients */
self.addEventListener('push', (event) => {
  const message = event.data?.json() || {};
  event.waitUntil(self.registration.showNotification(message.title || 'Morrow', {
    body: message.body || 'Open the Journal to review your paper trades.',
    icon: '/icon.png',
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow('/'));
});
