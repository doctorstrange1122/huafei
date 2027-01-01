// 页面秒开缓存 v4（2027-01-01）
// 策略：页面导航先返回缓存（秒开），同时后台拉取最新 HTML 与缓存比对；
//     发现内容有变化 → 写回缓存并通知当前页面提示用户「退出软件后重新打开」。
// 只处理 /super/ 与 /super/apply 两个页面导航；其余请求（API、静态资源等）一律不拦截。

const CACHE = 'hf-page-v4';
const PAGES = {
  '/super/': '/super/',
  '/super/index.html': '/super/',
  '/super/apply': '/super/apply',
  '/super/apply.html': '/super/apply'
};

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      await Promise.all(['/super/', '/super/apply'].map(async (p) => {
        try {
          const res = await fetch(p, { cache: 'no-store' });
          if (res && res.ok) await cache.put(p, res);
        } catch (e) {}
      }));
    } catch (e) {}
    try { await self.skipWaiting(); } catch (e) {}
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.indexOf('hf-page') === 0 && k !== CACHE).map((k) => caches.delete(k)));
    } catch (e) {}
    try { await self.clients.claim(); } catch (e) {}
  })());
});

async function notifyUpdate(page) {
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    clients.forEach((c) => {
      try { c.postMessage({ type: 'HUAFEI_PAGE_UPDATED', page: page, at: Date.now() }); } catch (e) {}
    });
  } catch (e) {}
}

async function checkUpdate(page) {
  try {
    // no-cache：走条件请求校验（未变化通常 304），确保拿到最新 HTML
    const res = await fetch(page, { cache: 'no-cache' });
    if (!res || !res.ok) return;
    const ct = res.headers.get('content-type') || '';
    if (ct.indexOf('text/html') === -1) return;
    const cache = await caches.open(CACHE);
    const cached = await cache.match(page);
    if (!cached) {
      await cache.put(page, res.clone());
      return;
    }
    const oldText = await cached.text();
    const newText = await res.clone().text();
    if (oldText !== newText) {
      await cache.put(page, res.clone());
      await notifyUpdate(page);
    }
  } catch (e) {}
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (req.mode !== 'navigate') return;
  const page = PAGES[url.pathname];
  if (!page) return;

  event.respondWith((async () => {
    try {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(page);
      if (cached) {
        // 秒开：立即返回缓存页面；后台检查是否有新版本
        event.waitUntil(checkUpdate(page));
        return cached;
      }
      const res = await fetch(req);
      if (res && res.ok) {
        try { await cache.put(page, res.clone()); } catch (e) {}
      }
      return res;
    } catch (e) {
      try {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(page);
        if (cached) return cached;
      } catch (e2) {}
      return new Response('<meta charset="utf-8"><h3 style="font-family:sans-serif;padding:24px;">网络不可用，请稍后重试</h3>', {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }
  })());
});
