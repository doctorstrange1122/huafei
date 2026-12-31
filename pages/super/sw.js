// 页面秒开缓存：导航请求走「缓存兜底 + 后台更新」，网络 1.2 秒内返回则直接用最新
const CACHE_NAME = 'hf-page-v1';
const PAGE_KEY = '/super/';
const NETWORK_TIMEOUT = 1200;

self.addEventListener('install', () => { self.skipWaiting(); });

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 首页导航：/super/ 或 /super/index.html（带任意查询串）
  if (req.mode === 'navigate' && (url.pathname === '/super/' || url.pathname === '/super/index.html')) {
    event.respondWith(handlePage(event, url));
    return;
  }
  // 二维码库：缓存优先，后台更新
  if (url.pathname === '/super/qrcode.min.js') {
    event.respondWith(cacheFirst(event, req));
  }
});

async function handlePage(event, url) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(PAGE_KEY);

  // 直接请求最终地址 /super/（无 308 跳转，响应干净可缓存）
  const networkFetch = fetch(new URL(PAGE_KEY, url.origin).toString(), { cache: 'no-cache', credentials: 'same-origin' })
    .then((resp) => {
      if (resp && resp.ok) {
        cache.put(PAGE_KEY, resp.clone()).catch(() => {});
      }
      return resp;
    });

  if (!cached) {
    try { return await networkFetch; } catch (e) { return Response.error(); }
  }

  // 有缓存：给网络 1.2s 抢答，超时先用缓存秒开；网络回来后继续更新缓存
  event.waitUntil(networkFetch.catch(() => {}));
  return Promise.race([
    networkFetch.catch(() => cached),
    new Promise((resolve) => setTimeout(() => resolve(cached), NETWORK_TIMEOUT))
  ]);
}

async function cacheFirst(event, req) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(req);
  const networkFetch = fetch(req).then((resp) => {
    if (resp && resp.ok) cache.put(req, resp.clone()).catch(() => {});
    return resp;
  });
  if (cached) {
    event.waitUntil(networkFetch.catch(() => {}));
    return cached;
  }
  return networkFetch;
}
