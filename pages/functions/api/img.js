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

  const cache = caches.default;
  const ckey = new Request(u, { method: 'GET' });
  try {
    const hit = await cache.match(ckey);
    if (hit) return hit;
  } catch (_) { /* 缓存不可用则直接回源 */ }

  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 12000);
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal });
    if (!r.ok) {
      return new Response('upstream ' + r.status, { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    const buf = await r.arrayBuffer();
    const resp = new Response(buf, {
      headers: {
        'Content-Type': r.headers.get('Content-Type') || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      },
    });
    try { context.waitUntil(cache.put(ckey, resp.clone())); } catch (_) {}
    return resp;
  } catch (e) {
    return new Response('fetch error', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  } finally {
    clearTimeout(timer);
  }
}
