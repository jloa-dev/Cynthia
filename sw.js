const CACHE_NAME = 'cynthia-cache-v3.8.0';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/share.html',
  '/404.html',
  '/privacidad.html',
  '/terminos.html',
  '/favicon.svg',
  '/css/style.css?v=3.7.0',
  '/js/app.js?v=3.8.0',
  '/js/firebase.js?v=3.8.0',
  '/js/graph.js?v=3.7.0',
  '/js/core.js?v=3.7.0',
  '/js/fase1.js?v=3.7.0',
  '/js/fase2_logic.js?v=3.7.2',
  '/js/fase2_views.js?v=3.7.2',
  '/js/canvas.js?v=3.7.2',
  '/js/attachments.js?v=3.7.2',
  '/js/e2ee.js?v=3.8.0',
  '/js/collab.js?v=3.8.0',
  '/js/share_page.js?v=3.8.0',
  '/manifest.json',
  '/assets/logo.svg',
  '/assets/og-cover.png',
  '/assets/icon-192.png',
  '/assets/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('identitytoolkit.googleapis.com') ||
    url.hostname.includes('securetoken.googleapis.com') ||
    url.hostname.includes('accounts.google.com') ||
    url.hostname.includes('apis.google.com') ||
    req.method !== 'GET'
  ) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.status === 200) {
          const resClone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
        }
        return networkRes;
      })
      .catch(() => {
        return caches.match(req).then((cachedRes) => {
          if (cachedRes) return cachedRes;
          if (req.mode === 'navigate') {
            return caches.match('/index.html');
          }
        });
      })
  );
});
