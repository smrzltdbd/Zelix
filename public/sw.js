/* Zelix offline shell — scope-relative so it works from a web root, a
   sub-path and inside Android WebView wrappers. Audio blobs live in
   IndexedDB and are never intercepted. */
const CACHE = 'zelix-shell-v2';
const SCOPE = self.registration.scope;
const SHELL = [SCOPE, SCOPE + 'index.html', SCOPE + 'manifest.webmanifest', SCOPE + 'brand/zelix-logo.png', SCOPE + 'icons/icon-192.png', SCOPE + 'icons/icon-512.png'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {}))); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(SCOPE + 'index.html', { ignoreSearch: true })))
  );
});
