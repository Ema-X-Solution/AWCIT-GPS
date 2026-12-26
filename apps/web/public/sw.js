/*
 * The notification worker.
 *
 * A push service delivers to this file, not to a page: the dashboard may be closed, and on a phone
 * it usually is. Two events matter here - a push arriving, and a notification being clicked - and
 * nothing else is kept in this file, so it stays small enough to start instantly.
 *
 * The payload is the JSON the api sent: { title, body, url, tag, icon, badge }. Anything unreadable still shows
 * a notification rather than throwing: a worker that dies silently would leave a person with no
 * sign that anything happened.
 */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'AWCIT', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || 'AWCIT', {
      body: payload.body || '',
      // Both come from the payload; the defaults are the same files, so a notification sent before
      // the payload named them still draws with a safe area rather than the old edge-to-edge plate.
      icon: payload.icon || '/icons/awcit-notification-192.png',
      badge: payload.badge || '/icons/badge-96.png',
      // One alert about one vehicle replaces the previous one instead of stacking a wall of them.
      tag: payload.tag,
      data: { url: payload.url || '/' },
    }),
  );
});

/*
 * A click opens the screen the notification is about. An open tab of this app is reused rather than
 * a second one opened beside it: the operator asked to see the alert, not to start again.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of open) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        if ('navigate' in client) await client.navigate(target).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
