/* Service worker : pré-cache complet du build → fonctionnement 100 % hors ligne. */
const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = 'scanner3d-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  // On garde la version précédente : une page déjà ouverte peut encore charger des modules de l'ancien build.
  e.waitUntil((async () => {
    const meta = await caches.open('scanner3d-meta');
    const hit = await meta.match('versions');
    let versions = hit ? await hit.json() : [];
    if (versions[versions.length - 1] !== VERSION) versions.push(VERSION);
    versions = versions.slice(-2);
    await meta.put('versions', new Response(JSON.stringify(versions), { headers: { 'content-type': 'application/json' } }));
    const keep = new Set(versions.map((v) => 'scanner3d-' + v).concat('scanner3d-meta'));
    for (const k of await caches.keys()) if (k.startsWith('scanner3d-') && !keep.has(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true, ignoreVary: true })).then((cur) => cur || caches.match(req, { ignoreSearch: true, ignoreVary: true })).then((hit) => {
      if (hit) return hit;
      if (req.mode === 'navigate') return caches.open(CACHE).then((c) => c.match('./')).then((r) => r || fetch(req));
      return fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; });
    })
  );
});
self.addEventListener('message', (e) => { if (e.data === 'version') e.source && e.source.postMessage({ type: 'version', version: VERSION }); });
