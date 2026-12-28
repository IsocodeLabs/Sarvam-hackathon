// Only rings. There is no fetch handler on purpose, so nothing is ever cached.
self.addEventListener('push', (event) => event.waitUntil(ring()));

async function ring() {
  let call;
  try {
    ({ call } = await (await fetch('/api/ring', { cache: 'no-store' })).json());
  } catch { /* offline: the plain line is enough to ring */ }
  // The server pushes again when a ring is missed, so this also replaces the ringing one.
  if (call === null) return self.registration.showNotification('Riya called from Adhoori', { body: 'Missed call — open Adhoori to see what Riya called for or call back.', tag: 'ring' });
  await self.registration.showNotification('Riya is calling · Adhoori', {
    body: [call?.title, call?.reason, call?.line].filter(Boolean).join('\n') || 'Open the app to answer.',
    icon: call?.image?.src ?? call?.image ?? '/img/riya/ringing.svg',
    tag: 'ring', renotify: true, requireInteraction: true, vibrate: [400, 200, 400],
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return page ? page.focus() : self.clients.openWindow('/');
  })());
});
