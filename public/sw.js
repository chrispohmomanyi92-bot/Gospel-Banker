// Offline support.
// - The app shell is cached on install (CACHE, replaced on every new version).
// - The Bible, EGW commentary, hymnal, sheet music and fonts live in LIBRARY, which is kept
//   across app updates so they never have to be downloaded twice. The app
//   fills it in the background (see public/library-offline.js).
// - Other /api calls and sockets always go to the network.
const CACHE = 'gospel-banker-v64';
const LIBRARY = 'gospel-banker-library';
const SHELL = ['/', '/style.css', '/app.js', '/videos.js', '/offline.js', '/library-offline.js', '/donate.js', '/stores.js', '/countries.js', '/orders.js', '/jobs.js', '/bible.js', '/hymnal.js', '/quarterly.js', '/safety.js', '/members.js', '/hymnal/en.json', '/bible/kjv/books.json', '/bible/suv/books.json', '/icon.svg', '/manifest.webmanifest'];

// Static library files: answer from the cache at once, refresh it in the background.
const isLibraryFile = (p) => /^\/(bible|hymnal|vendor|fonts)\//.test(p);
// Hymns that moderators add (other languages, uploaded sheet music): try the
// network first so changes show, fall back to the saved copy when offline.
const isLibraryData = (p) => /^\/api\/(hymnal\/languages|hymns|quarterly)(\/|$)/.test(p) || p.startsWith('/media/scores/');

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  // Only old app-shell caches are removed: downloaded videos and the library stay.
  caches.keys().then((keys) => Promise.all(keys.filter((k) => /^gospel-banker-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
));

const save = (name, req, res) => { if (res.ok) { const copy = res.clone(); caches.open(name).then((c) => c.put(req, copy)); } return res; };
const fromCache = (req) => caches.match(req, { ignoreVary: true });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const p = url.pathname;

  if (isLibraryFile(p)) {
    e.respondWith(fromCache(req).then((hit) => {
      const fresh = fetch(req).then((res) => save(LIBRARY, req, res));
      if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
      return fresh;
    }));
    return;
  }
  if (isLibraryData(p)) {
    e.respondWith(fetch(req).then((res) => save(LIBRARY, req, res)).catch(() => fromCache(req).then((hit) => hit || Response.error())));
    return;
  }
  if (/^\/(api|socket\.io|media)\//.test(p)) return;

  e.respondWith(fetch(req).then((res) => save(CACHE, req, res)).catch(() => fromCache(req).then((r) => r || caches.match('/'))));
});
