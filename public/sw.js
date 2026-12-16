/* global self, caches, fetch, URL, Request */
const CACHE = 'ipad-game-platform-static-v1';
const STATIC = /^(?:\/assets\/[\w-]+-[\w-]+\.(?:js|css)|\/icon-(?:180|192|512)\.png)$/;
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['/icon-180.png', '/icon-192.png', '/icon-512.png'])));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('ipad-game-platform-static-') && key !== CACHE).map((key) => caches.delete(key)))));
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode === 'navigate' || request.headers.has('authorization') || url.origin !== self.location.origin || url.search || !STATIC.test(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = new Request(url.href);
    const saved = await cache.match(key);
    if (saved) return saved;
    const response = await fetch(new Request(request, { credentials: 'omit' }));
    if (response.ok && response.type === 'basic' && !response.redirected) {
      try { await cache.put(key, response.clone()); } catch { /* Cache exhaustion must not block requests. */ }
    }
    return response;
  })());
});
