// 线报图片代理：解决图源（sr.ffquan.cn 等小厂 CDN）在部分网络下加载失败的问题。
// GET /api/img?u=<urlencoded 图片URL>&w=<缩略图宽度(可选)>&debug=1(调试)
// - 结果经 CF 边缘 Cache 缓存 7 天，同图第二次请求直接命中缓存，不回源。
// - 带 w 时：图源直连 与 wsrv.nl 缩略图 并行竞速，谁先成功用谁：
//   图源直连通常 0.1-0.3s（原图 60-200KB），缩图（wsrv 冷图 2-13s）仅在直连失败时兜底，
//   避免慢缩图把首屏图片拖到十几秒。实测图源自带缩图参数（qiniu imageMogr2）恒 403，已去掉。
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

  // 单次抓取：独立超时；成功返回 Response，失败/非 2xx 返回 null
  const launch = (target, label, ms, ctrl) => {
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, ms || 10000);
    return fetch(target, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal })
      .then((r) => {
        log.push(label + '=' + r.status);
        if (r.ok) return r;
        try { r.body && r.body.cancel && r.body.cancel(); } catch (_) {}
        return null;
      })
      .catch((e) => {
        log.push(label + '=ERR(' + String(e && e.message || e).slice(0, 60) + ')');
        return null;
      })
      .finally(() => clearTimeout(timer));
  };

  // 并发竞速：第一个成功的结果获胜，其余请求中止
  const race = (specs) => new Promise((resolve) => {
    let left = specs.length;
    let done = false;
    const ctrls = specs.map(() => new AbortController());
    specs.forEach((sp, i) => {
      launch(sp.url, sp.label, sp.ms, ctrls[i]).then((r) => {
        if (done) { try { r && r.body && r.body.cancel && r.body.cancel(); } catch (_) {} return; }
        if (r) {
          done = true;
          ctrls.forEach((c, j) => { if (j !== i) { try { c.abort(); } catch (_) {} } });
          resolve(r);
        } else if (--left === 0) {
          resolve(null);
        }
      });
    });
  });

  try {
    let r = null;
    if (w) {
      const wsrv = 'https://wsrv.nl/?url=' + encodeURIComponent(u) + '&w=' + w + '&q=75&output=jpg';
      r = await race([
        { url: u, label: 'origin', ms: 8000 },     // 图源直连（通常最快）
        { url: wsrv, label: 'wsrv', ms: 14000 },   // 缩图服务兜底
      ]);
    } else {
      r = await launch(u, 'origin', 8000, new AbortController());
    }
    if (!r) {
      return new Response('all sources failed: ' + log.join(' '), { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }

    const buf = await r.arrayBuffer();
    const resp = new Response(buf, {
      headers: {
        'Content-Type': r.headers.get('Content-Type') || 'image/jpeg',
        'Cache-Control': 'public, max-age=604800',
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
