// Musicov service worker: keeps the app itself available offline.
// Songs live in IndexedDB on the device, so they are not cached here.
const V = 'musicov-v2';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/util.js', './js/store.js', './js/tags.js', './js/lyrics.js', './js/online.js', './js/player.js', './js/demo.js',
  './fonts/assistant-hebrew-wght-normal.woff2', './fonts/assistant-latin-wght-normal.woff2',
  './fonts/frank-ruhl-libre-hebrew-wght-normal.woff2', './fonts/frank-ruhl-libre-latin-wght-normal.woff2',
  './fonts/great-vibes-latin-400-normal.woff2',
  './icons/icon-192.png', './icons/icon-512.png', './icons/favicon.svg', './icons/logo.svg', './icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(V).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
