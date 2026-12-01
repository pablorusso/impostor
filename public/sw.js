// Service worker for the PWA: network first, with a cached copy as the offline fallback.
const CACHE_NAME = 'impostor-game-v2';
const urlsToCache = [
  '/',
  '/manifest.json',
  '/apple-touch-icon.png',
  '/icon-192x192.png',
  '/icon-512x512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(urlsToCache))
      .catch((error) => {
        console.warn('[SW] Cache failed:', error);
      })
  );
});

// Only static files and pages are worth keeping: a URL with a query string is a one-off.
function shouldCache(url) {
  if (url.includes('?')) return false;
  return url.endsWith('/') ||
         url.endsWith('.html') ||
         url.endsWith('.js') ||
         url.endsWith('.css') ||
         url.endsWith('.png') ||
         url.endsWith('.jpg') ||
         url.endsWith('.ico') ||
         url.endsWith('.json');
}

self.addEventListener('fetch', (event) => {
  // API calls carry live game state and the session cookie. Not answering here hands them
  // to the browser untouched: they are never cached and never served stale.
  if (event.request.method !== 'GET' || event.request.url.includes('/api/')) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.status === 200 && shouldCache(event.request.url)) {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseToCache));
        }
        return response;
      })
      .catch(() => {
        return caches.match(event.request).then((response) => {
          if (response) return response;

          if (event.request.destination === 'document') {
            // The charset is stated because a response built here has no <meta> to declare
            // it, and without one the accented text is decoded as Latin-1.
            return new Response(
              '<h1>Sin conexión</h1><p>No hay conexión a internet. Intenta más tarde.</p>',
              { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            );
          }
          throw new Error('Network error and resource not cached');
        });
      })
  );
});

// Drops the caches of earlier versions.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((cacheName) => cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      )
    )
  );
});
