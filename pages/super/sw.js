// 页面秒开缓存：导航请求走「缓存兜底 + 后台更新」，网络 700ms 内返回则直接用最新
const CACHE_NAME = 'hf-page-v2';
const NETWORK_TIMEOUT = 700;
// 导航地址 → 实际缓存 key（统一无 .html、无查询串的干净地址）
const PAGES = {
  '/super/': '/super/',
  '/super/index.html': '/super/',
  '/super/apply': '/super/apply',
  '/super/apply.html': '/super/apply'
};
const PRECACHE = ['/super/', '/super/apply'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(PRECACHE.map((p) =>
        fetch(p, { cache: 'no-cache' }).then((resp) => {
          if (resp && resp.ok) return cache.put(p, resp);
        }).catch(() => {})
      ));
    } catch (e) {}
    await self.skipWaiting();
  })());
});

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

  // 页面导航：首页 /super/ 与申请页 /super/apply（带任意查询串）
  if (req.mode === 'navigate' && PAGES[url.pathname]) {
    event.respondWith(handlePage(event, url, PAGES[url.pathname]));
    return;
  }
  // 二维码库：缓存优先，后台更新
  if (url.pathname === '/super/qrcode.min.js') {
    event.respondWith(cacheFirst(event, req));
  }
});

async function handlePage(event, url, pageKey) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(pageKey);

  // 直接请求最终干净地址（无 308 跳转，响应干净可缓存）
  const networkFetch = fetch(new URL(pageKey, url.origin).toString(), { cache: 'no-cache', credentials: 'same-origin' })
    .then((resp) => {
      if (resp && resp.ok) cache.put(pageKey, resp.clone()).catch(() => {});
      return resp;
    });

  if (!cached) {
    try { return await networkFetch; } catch (e) { return Response.error(); }
  }

  // 有缓存：给网络 700ms 抢答，超时先用缓存秒开；网络回来后继续更新缓存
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
