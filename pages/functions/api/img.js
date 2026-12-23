// 线报图片代理：解决图源（sr.ffquan.cn 等小厂 CDN）在部分网络下加载失败的问题。
// GET /api/img?u=<urlencoded 图片URL>&w=<缩略图宽度(可选)>&debug=1(调试)
// - 结果经 CF 边缘 Cache 缓存 1 天，同图第二次请求直接命中缓存，不回源、不写 KV。
// - w=200 时缩略图 ≈4KB（原图 1280px ≈70KB），首屏快 16 倍。
// - 缩图三级回退：图源自带缩图参数（七牛 imageMogr2，部分来源 IP 会 403）
//   → wsrv.nl 公共缩图服务 → 原图直出。
// - 只允许代理白名单域名。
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

  // w=缩略图宽度
  const wRaw = parseInt(url.searchParams.get('w') || '0', 10) || 0;
  const w = wRaw ? Math.min(1200, Math.max(40, wRaw)) : 0;

  const cache = caches.default;
  const ckey = new Request(u + '?_w=' + w, { method: 'GET' });
  try {
    const hit = await cache.match(ckey);
    if (hit) return hit;
  } catch (_) { /* 缓存不可用则直接回源 */ }

  const dbg = url.searchParams.get('debug') === '1';
  const log = [];

  // 每级独立超时（图源参数试探 4s / wsrv 缩图 14s / 原图 8s），
  // 避免单级卡死把整条回退链拖垮（此前全局 20s 超时导致冷图偶发整体失败）。
  const tryFetch = async (target, label, ms) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, ms || 10000);
    try {
      const r = await fetch(target, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal });
      log.push(label + '=' + r.status);
      if (r.ok) return r;
      try { r.body && r.body.cancel && r.body.cancel(); } catch (_) {}
      return null;
    } catch (e) {
      log.push(label + '=ERR(' + String(e && e.message || e).slice(0, 60) + ')');
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    // ① 图源自带缩图参数（七牛 imageMogr2）
    let r = null;
    if (w) {
      const qiniu = u + (u.indexOf('?') === -1 ? '?' : '&') + 'imageMogr2/thumbnail/' + w + 'x/quality/75';
      r = await tryFetch(qiniu, 'qiniu', 4000);
    }
    // ② wsrv.nl 公共缩图服务（冷图首次拉取可能较慢，给足时间）
    if (!r && w) {
      const wsrv = 'https://wsrv.nl/?url=' + encodeURIComponent(u) + '&w=' + w + '&q=75&output=jpg';
      r = await tryFetch(wsrv, 'wsrv', 14000);
    }
    // ③ 原图直出
    if (!r) {
      r = await tryFetch(u, 'origin', 8000);
    }
    if (!r) {
      return new Response('all sources failed: ' + log.join(' '), { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }

    const buf = await r.arrayBuffer();
    const resp = new Response(buf, {
      headers: {
        'Content-Type': r.headers.get('Content-Type') || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
        'X-Img-Source': log.join(' '),
      },
    });
    if (dbg) {
      return new Response('DEBUG ' + log.join(' ') + ' type=' + (r.headers.get('Content-Type') || '') + ' bytes=' + buf.byteLength, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    try { context.waitUntil(cache.put(ckey, resp.clone())); } catch (_) {}
    return resp;
  } catch (e) {
    return new Response('fetch error: ' + String(e && e.message || e), { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
