/*
 * Arka pa lidhje: kjo faqe pune ruan skedarët e aplikacionit dhe të dhënat që i duhen arkës (biznesi, pajisjet,
 * artikujt), që faqja e Fiskalizimit të hapet edhe kur serveri nuk arrihet. Shitjet ruhen nga vetë faqja (localStorage).
 * Kujtesa e të dhënave fshihet kur përdoruesi del (top-bar.tsx).
 */
const STATIC = 'kontabilist-static-v1';
const DATA = 'kontabilist-data';

const API_CACHED = [
  /^\/api\/auth\/me$/,
  /^\/api\/businesses\/[^/]+$/,
  /^\/api\/businesses\/[^/]+\/fiscal\/(settings|devices)$/,
  /^\/api\/businesses\/[^/]+\/inventory\/items$/,
];
const PAGE_CACHED = /^\/b\/[^/]+\/fiscal\/?$/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('kontabilist-static-') && k !== STATIC) await caches.delete(k);
    await self.clients.claim();
  })());
});

/** Rrjeti së pari; kur s'ka rrjet ose serveri ra (5xx), kopja e fundit. */
async function networkFirst(request, cacheKey) {
  const cache = await caches.open(DATA);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(cacheKey, res.clone());
    if (res.status < 500) return res;
    const hit = await cache.match(cacheKey);
    return hit ?? res;
  } catch (e) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/_next/static/')) {
    // Skedarë me hash në emër: nuk ndryshojnë
    event.respondWith((async () => {
      const cache = await caches.open(STATIC);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) await cache.put(req, res.clone());
      return res;
    })());
    return;
  }
  if (req.mode === 'navigate' && PAGE_CACHED.test(url.pathname)) {
    event.respondWith(networkFirst(req, url.pathname.replace(/\/$/, '')));
    return;
  }
  if (API_CACHED.some((r) => r.test(url.pathname))) {
    event.respondWith(networkFirst(req, url.pathname));
  }
});
