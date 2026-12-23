// 线报图片代理：解决图源（sr.ffquan.cn 等小厂 CDN）在部分网络下加载失败的问题。
// GET /api/img?u=<urlencoded 图片URL>
// 只允许代理白名单域名；结果经 CF 边缘 Cache 缓存 1 天，同图第二次请求直接命中缓存，
// 不回源、不写 KV（不占 KV 每日写入配额）。
const ALLOW = /(^|\.)(ffquan\.cn|alicdn\.com|taobaocdn\.com|tbcdn\.cn|dataoke\.com)$/i;

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const u = (url.searchParams.get('u') || '').trim();
  if (!/^https?:\/\//i.test(u)) {
    return new Response('bad url', { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  let host = '';
  try { host = new URL(u).hostname; } catch (_) {
    return new Response('bad url', { status: 400 });
  }
  if (!ALLOW.test(host)) {
    return new Response('domain not allowed', { status: 403 });
  }

  // w=缩略图宽度：回源时让图源缩小（图源为七牛 CDN，支持 imageMogr2）。
  // 缩略图场景 200px ≈ 4KB，比 1280px 原图（≈70KB）小 16 倍，首屏加载明显提速。
  const wRaw = parseInt(url.searchParams.get('w') || '0', 10) || 0;
  const w = wRaw ? Math.min(1200, Math.max(40, wRaw)) : 0;
  const fetchUrl = w
    ? u + (u.indexOf('?') === -1 ? '?' : '&') + 'imageMogr2/thumbnail/' + w + 'x/quality/75'
    : u;

  const cache = caches.default;
  const ckey = new Request(fetchUrl, { method: 'GET' });
  try {
    const hit = await cache.match(ckey);
    if (hit) return hit;
  } catch (_) { /* 缓存不可用则直接回源 */ }

  const mkResp = (buf, type) => new Response(buf, {
    headers: {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*',
    },
  });

  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 12000);
  try {
    let dbg = '';
    let r;
    try {
      r = await fetch(fetchUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal });
    } catch (e1) {
      dbg = 'resize fetch threw: ' + String(e1 && e1.message || e1);
      r = null;
    }
    if (url.searchParams.get('debug') === '1') {
      let snip = '';
      try { if (r) { const t = await r.clone().text(); snip = 'status=' + r.status + ' body=' + t.slice(0, 150); } } catch (_) {}
      return new Response('DEBUG url=' + fetchUrl + ' | ' + (dbg || snip), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    if ((!r || !r.ok) && w) {
      // 图源不支持缩图参数 → 退回原图
      try {
        r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal });
      } catch (e2) {
        return new Response('fetch error', { status: 502, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    if (!r.ok) {
      return new Response('upstream ' + r.status, { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    const buf = await r.arrayBuffer();
    const resp = mkResp(buf, r.headers.get('Content-Type') || 'image/jpeg');
    try { context.waitUntil(cache.put(ckey, resp.clone())); } catch (_) {}
    return resp;
  } catch (e) {
    return new Response('fetch error', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  } finally {
    clearTimeout(timer);
  }
}
