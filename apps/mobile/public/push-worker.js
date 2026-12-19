/* global self, clients */
self.addEventListener('push', (event) => {
  const message = event.data?.json() || {};
  event.waitUntil(self.registration.showNotification(message.title || 'Morrow', {
    body: message.body || 'Open the Journal to review your paper trades.',
    icon: '/morrow-192.png',
    data: { decisionId: message.decisionId },
    tag: message.decisionId ? 'exit-' + message.decisionId : 'test',
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const id = event.notification.data?.decisionId;
  event.waitUntil(clients.openWindow(/^[0-9a-f-]{36}$/i.test(id) ? '/decision/' + id : '/'));
});
