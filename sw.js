const CACHE_NAME = 'calc-pwa-v6';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/calc-icon.svg',
  './css/theme.css',
  './css/calculator.css',
  './js/store.js',
  './js/firebase-config.js',
  './js/sync-firebase.js',
  './js/disguise.js',
  './js/quests.js',
  './js/protocol.js',
  './js/checkin.js',
  './js/sentence.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
