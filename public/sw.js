// Offline shell: cache the app files, always go to the network for /api and sockets.
const CACHE = 'gospel-banker-v27';
const SHELL = ['/', '/style.css', '/app.js', '/videos.js', '/offline.js', '/donate.js', '/stores.js', '/countries.js', '/orders.js', '/jobs.js', '/bible.js', '/hymnal.js', '/safety.js', '/hymnal/en.json', '/bible/kjv/books.json', '/icon.svg', '/manifest.webmanifest'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || /^\/(api|socket\.io|media)\//.test(url.pathname)) return;
  e.respondWith(fetch(e.request).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/'))));
});
