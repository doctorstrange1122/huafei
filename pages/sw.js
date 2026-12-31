// 管理后台页面秒开缓存：/key-admin 导航缓存优先，后台静默更新；不触碰任何 /api 请求
const CACHE = 'hf-admin-v1';
const PAGE = '/key-admin';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      const resp = await fetch(PAGE, { cache: 'no-cache' });
      if (resp && resp.ok) await cache.put(PAGE, resp);
    } catch (e) {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode !== 'navigate') return;
  if (url.pathname !== '/key-admin' && url.pathname !== '/key-admin.html') return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(PAGE);
    const net = fetch(PAGE, { cache: 'no-cache', credentials: 'same-origin' })
      .then((resp) => { if (resp && resp.ok) cache.put(PAGE, resp.clone()).catch(() => {}); return resp; })
      .catch(() => null);
    if (cached) {
      event.waitUntil(net.catch(() => {}));
      return cached;
    }
    const resp = await net;
    return resp || Response.error();
  })());
});
