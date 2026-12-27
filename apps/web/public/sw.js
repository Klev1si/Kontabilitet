/*
 * Aplikacioni i instalueshëm: faqja "Pa lidhje" kur rrjeti mungon, ikonat dhe skedarët e ndarë me "Ndaj" (share target).
 *
 * Arka pa lidhje: kjo faqe pune ruan skedarët e aplikacionit dhe të dhënat që i duhen arkës (biznesi, pajisjet,
 * artikujt), që faqja e Fiskalizimit të hapet edhe kur serveri nuk arrihet. Shitjet ruhen të enkriptuara në IndexedDB.
 * Kujtesa e të dhënave fshihet kur përdoruesi del (top-bar.tsx).
 */
const STATIC = 'kontabilist-static-v3';
const SHARE = 'kontabilist-share';
const OFFLINE = '/offline';
const DATA = 'kontabilist-data';
const LAB = '/sef/offline';
const LAB_CACHE = 'kontabilist-sef-shell-v1';

// Prepare the public, static lab and all its scripts before disconnecting.
// No developer profile, API responses or POS identifiers are cached here.
self.addEventListener('message', event => {
  if(event.data !== 'prepare-sef' || !event.ports[0])return;
  event.waitUntil((async()=>{
    const port=event.ports[0];
    try{
      const response=await fetch(LAB,{cache:'no-store',credentials:'omit'});
      if(!response.ok||response.redirected)throw Error();
      const html=await response.clone().text();
      const assets=new Set(Array.from(html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g),m=>m[1].replaceAll('&amp;','&')));
      if(!html.includes('sef-offline-lab')||!assets.size)throw Error();
      const cache=await caches.open(LAB_CACHE);
      await cache.addAll([...assets]);
      await cache.put(LAB,response);
      port.postMessage(true);
    }catch{port.postMessage(false)}
  })());
});

const API_CACHED = [
  /^\/api\/auth\/me$/,
  /^\/api\/businesses\/[^/]+$/,
  /^\/api\/businesses\/[^/]+\/fiscal\/(settings|devices)$/,
  /^\/api\/businesses\/[^/]+\/inventory\/items$/,
  /^\/api\/businesses\/[^/]+\/fiscal\/items$/,
];
const PAGE_CACHED = /^\/b\/[^/]+\/fiscal\/?$/;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(STATIC);
    await cache.addAll([OFFLINE, '/icons/icon-192.png']).catch(() => undefined);
    await self.skipWaiting();
  })());
});

/**
 * "Ndaj" → Klemora: skedarët ruhen në kujtesën e shfletuesit (jo në server) dhe faqja /share i ngarkon
 * te biznesi që zgjedh përdoruesi. Kështu funksionon edhe kur përdoruesi duhet të kyçet më parë.
 */
async function receiveShare(request) {
  const form = await request.formData();
  const cache = await caches.open(SHARE);
  for (const k of await cache.keys()) await cache.delete(k);
  let i = 0;
  for (const f of form.getAll('file')) {
    if (!(f instanceof File) || i >= 10) continue;
    await cache.put(`/share/file/${i++}`, new Response(f, {
      headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name || `dokument-${i}`) },
    }));
  }
  const note = [form.get('title'), form.get('text')].filter((x) => typeof x === 'string' && x.trim()).join(' · ').slice(0, 500);
  if (note) await cache.put('/share/note', new Response(note));
  return Response.redirect(`/share?shared=${i}`, 303);
}
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('kontabilist-static-') && k !== STATIC) await caches.delete(k);
    const data = await caches.open(DATA);
    for (const req of await data.keys()) {
      if (new URL(req.url).pathname.endsWith('/fiscal/settings')) {
        const old = await data.match(req);
        if (old) await cacheSettings(data, req, old).catch(() => data.delete(req));
      }
    }
    await self.clients.claim();
  })());
});

/** Rrjeti së pari; kur s'ka rrjet ose serveri ra (5xx), kopja e fundit. */
async function cacheSettings(cache, key, response) {
  const { environment, catalog } = await response.json();
  await cache.put(key, Response.json({ environment, catalog, applicationId: null, fiscalizationNo: null }));
}

async function networkFirst(request, cacheKey) {
  const cache = await caches.open(DATA);
  try {
    const res = await fetch(request);
    if (res.ok && cacheKey.endsWith('/fiscal/settings')) {
      await cacheSettings(cache, cacheKey, res.clone()).catch(() => undefined);
    } else if (res.ok) await cache.put(cacheKey, res.clone());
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
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.method === 'POST' && url.pathname === '/share') {
    event.respondWith(receiveShare(req).catch(() => Response.redirect('/share?shared=error', 303)));
    return;
  }
  if (req.method !== 'GET') return;

  if(req.mode==='navigate'&&url.pathname===LAB){
    event.respondWith((async()=>{
      try{
        const response=await fetch(req);
        if(response.status<500)return response;
      }catch{}
      return (await (await caches.open(LAB_CACHE)).match(LAB,{ignoreVary:true}))??(await caches.match(OFFLINE))??Response.error();
    })());
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    // Skedarë me hash në emër: nuk ndryshojnë
    event.respondWith((async () => {
      const cache = await caches.open(STATIC);
      const hit = await cache.match(req);
      if (hit) return hit;
      const prepared=await (await caches.open(LAB_CACHE)).match(req,{ignoreVary:true});
      if(prepared)return prepared;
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
    return;
  }
  // Faqet e tjera: rrjeti; pa rrjet, faqja "Pa lidhje" (me lidhjen për te arka)
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(async () => (await caches.match(OFFLINE)) ?? Response.error()));
  }
});
