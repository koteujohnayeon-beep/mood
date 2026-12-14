// mood service worker: makes the app installable and opens instantly.
// App files are network-first (so updates show up right away) with a cached fallback.
// YouTube and Google API requests are never cached.
const CACHE = 'mood-shell-v4';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'favicon.svg',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // If the network fails OR the server answers with an error (e.g. a 404 while the
  // site is being redeployed), keep the app working from the saved copy.
  const fallback = () => caches.match(req, { ignoreSearch: true })
    .then((r) => r || (req.mode === 'navigate' ? caches.match('index.html') : undefined));
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        }
        return fallback().then((r) => r || res);
      })
      .catch(() => fallback().then((r) => r || Response.error())),
  );
});
