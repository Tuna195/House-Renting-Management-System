/// <reference lib="webworker" />

import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { PUSH_DEVICE_CACHE, PUSH_DEVICE_PATH } from './pwa/push-device';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Parameters<typeof precacheAndRoute>[0] };

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/^\/api\//, /^\/socket\.io\//] }));
void self.skipWaiting();
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    if (!event.data) return;
    const { userId, link, notificationId } = event.data.json();
    const device = await (await caches.open(PUSH_DEVICE_CACHE)).match(PUSH_DEVICE_PATH);
    if (!device || await device.text() !== String(userId)) return;
    const fallback = '/';
    const target = typeof link === 'string' && /^\/(?![\\/])/.test(link) ? link : fallback;
    const url = new URL(target, self.location.origin);
    await self.registration.showNotification('Quản lý nhà trọ', {
      body: 'Bạn có thông báo mới.',
      icon: '/app-icon-192.png',
      tag: `notification-${notificationId}`,
      data: { url: url.origin === self.location.origin ? url.href : fallback, userId },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const device = await (await caches.open(PUSH_DEVICE_CACHE)).match(PUSH_DEVICE_PATH);
    if (!device || await device.text() !== String(event.notification.data?.userId)) return;
    const url = new URL(event.notification.data?.url ?? '/', self.location.origin);
    if (url.origin !== self.location.origin) return;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (client.url === url.href) {
        await client.focus();
        return;
      }
    }
    await self.clients.openWindow(url.href);
  })());
});
