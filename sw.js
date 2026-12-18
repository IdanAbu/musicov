// Musicov service worker: the app opens instantly from the device and updates itself in the background.
// Songs from YouTube are never stored; your own files live in IndexedDB, not here.
const V = 'musicov-v4';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/util.js', './js/store.js', './js/tags.js', './js/lyrics.js', './js/online.js', './js/player.js',
  './fonts/heebo-hebrew-wght-normal.woff2', './fonts/heebo-latin-wght-normal.woff2',
  './icons/icon-192.png', './icons/icon-512.png', './icons/favicon.svg', './icons/logo.svg', './icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(req, { ignoreSearch: true });
    const fresh = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(fresh); return hit; }
    return (await fresh) || (await c.match('./index.html')) || Response.error();
  }));
});
