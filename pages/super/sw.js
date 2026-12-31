// 页面缓存机制已下线（2026-12-31）：旧版 SW 被浏览器更新检查拉到本文件后，
// 立即清理 hf-page 缓存、注销自身并刷新已打开的页面，让页面恢复「每次打开直接走网络取最新版」。
// 本文件仅用于接管并自毁旧客户端，不再缓存任何内容。
self.addEventListener('install', () => { self.skipWaiting(); });

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.indexOf('hf-page') === 0).map((k) => caches.delete(k)));
    } catch (e) {}
    try { await self.registration.unregister(); } catch (e) {}
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      clients.forEach((c) => { try { c.navigate(c.url); } catch (e) {} });
    } catch (e) {}
  })());
});

// 不再拦截任何网络请求
self.addEventListener('fetch', () => {});
