/* Ridgeway Mileage: always load the newest copy of the app when there's signal,
   and fall back to the last saved copy when there isn't. Readings typed with no signal wait on the phone (see index.html). */
const CACHE = 'mileage-v1';
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('mileage-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/ridgeway-mileage/')) return;
  const saved = () => caches.match(r, { ignoreSearch: true });
  const fresh = fetch(r, { cache: 'no-store' }).then(res => {
    if (res.ok) { const c = res.clone(); caches.open(CACHE).then(ch => ch.put(r, c)).catch(() => {}); }
    return res;
  });
  /* weak signal: after 4 seconds open the copy on the phone instead of a white screen */
  const slow = new Promise(ok => setTimeout(ok, 4000)).then(saved);
  e.respondWith(Promise.race([fresh.catch(() => null), slow]).then(res => res || saved().then(m => m || fresh)));
});
