// 线报聚合端点：拉取大淘客线报 → 批量转链（带 PID）→ 替换淘口令占位符 → 存 KV
//
// 路由：GET /api/line
//   mode=view      （默认）直接读 KV 缓存，秒开；缓存为空时自动拉一次
//   mode=refresh   立即拉取最新一页 + 转链 + 合并入库（用户点刷新）
//   mode=seed      回填历史（pageId 1..12），首次初始化用
//   mode=history&date=YYYYMMDD  读某天的归档
//
// 返回：{ ok, updatedAt, count, added, items:[{ id, text, pic, title, price, tpwd, url, time, sub, converted }] }

const API_LIST = 'https://openapi.dataoke.com/api/dels/spider/list-tip-off';
const API_LINK = 'https://openapi.dataoke.com/api/tb-service/get-privilege-link';
const API_PARSE = 'https://openapi.dataoke.com/api/tb-service/parse-content';

const K_LATEST = 'line:latest';
const K_META = 'line:meta';
const K_DAY = 'line:day:';
const MAX_ITEMS = 120;      // 本地保留上限（滚动）
const VIEW_TTL = 6 * 3600;  // 缓存超过 6 小时，下次打开自动补拉
const REFRESH_GAP = 15;     // 用户手动刷新最短间隔（秒）

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: CORS });
// 可被浏览器/边缘短缓存的响应（view 模式用：20s 内重复请求直接命中）
const jsonCached = (obj, maxAge = 20) => new Response(JSON.stringify(obj), { status: 200, headers: { ...CORS, 'Cache-Control': 'public, max-age=' + maxAge } });

async function md5Hex(str) {
  const buf = await crypto.subtle.digest('MD5', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function signParams(params, secret) {
  const items = Object.keys(params)
    .filter(k => params[k] !== undefined && params[k] !== null && String(params[k]) !== '')
    .sort()
    .map(k => `${k}=${params[k]}`);
  return (await md5Hex(items.join('&') + '&key=' + secret)).toUpperCase();
}

async function fetchJson(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, ms || 12000);
  try {
    const resp = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal });
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

async function callApi(path, params, appKey, appSecret, timeout) {
  const p = { ...params, appKey };
  p.sign = await signParams(p, appSecret);
  return fetchJson(`${path}?${new URLSearchParams(p).toString()}`, timeout);
}

// 判断是否“凑单子项”（价格是叠加后的，单独发容易误导）
const isSub = (t) => /凑[単单]|加购一起拍/.test(String(t || '').slice(0, 30));

// 单条转链
async function convertOne(item, ctx) {
  if (!item.id) return item;
  try {
    const r = await callApi(API_LINK, {
      version: 'v1.3.1',
      goodsId: item.id,
      pid: ctx.pid,
    }, ctx.appKey, ctx.appSecret, 12000);

    const d = (r && r.data) || {};
    if (r && r.code === 0 && (d.shortUrl || d.tpwd)) {
      item.tpwd = d.tpwd || '';
      item.url = d.shortUrl || d.couponClickUrl || '';
      if (d.actualPrice) item.price = String(d.actualPrice);
      if (d.title) item.title = d.title;
      if (d.couponInfo) item.coupon = String(d.couponInfo);
      item.converted = true;
    }
  } catch (_) { /* 单条失败不影响整体 */ }

  // 无论成败都刷新一次成品文案：成功则填口令，失败保留原文案
  item.text = (item.raw || '').replace(/\[淘口令请转链\]/g, item.tpwd || '');
  return item;
}

// 并发池：Workers 单请求最多 6 个并发连接，取 5 留余量
async function convertAll(list, ctx, size = 5) {
  const out = [];
  for (let i = 0; i < list.length; i += size) {
    const chunk = list.slice(i, i + size);
    const done = await Promise.all(chunk.map(it => convertOne(it, ctx)));
    out.push(...done);
  }
  return out;
}

function normItem(raw) {
  const txt = String(raw.contentCopy || raw.content || '');
  const pic = String(raw.picUrls || '').split(',')[0].trim();
  const firstLine = (String(raw.content || '').split('\n').find(l => l.trim()) || '').trim();
  return {
    id: raw.itemIds || '',
    raw: txt,
    text: txt,
    pic,
    title: firstLine.slice(0, 40),
    price: '',
    tpwd: '',
    url: '',
    time: raw.createTime || '',
    sub: isSub(txt),
    converted: false,
  };
}

async function pullPage(pageId, ctx) {
  const r = await callApi(API_LIST, {
    version: 'v4.0.0',
    pageId: String(pageId),
    pageSize: '20',
  }, ctx.appKey, ctx.appSecret, 15000);
  const list = ((r && r.data && r.data.list) || []);
  return list.map(normItem);
}

async function store(env, items, added) {
  const KV = env.KEY_STORE;
  // 丢弃转链后仍无口令、无链接的失效条目（券过期/商品下架，接口返回空 data），
  // 保证缓存里只留能用的线报；这类条目重试也无法救回，留着只会让用户复制到空口令。
  const valid = (items || []).filter(x => x && (x.tpwd || x.url));
  items = valid;
  const ts = Date.now();
  // KV 每日写入有配额（免费版 1000 次/天，北京时间早 8 点重置）。
  // 写入失败不再抛异常（此前配额打满会导致整个接口 1101/500），返回 false 让调用方优雅降级。
  try {
    await KV.put(K_LATEST, JSON.stringify(items));
    await KV.put(K_META, JSON.stringify({ updatedAt: ts, count: items.length, added: added || 0 }));

    // 按天归档（只存当天新收的，供历史查询）
    const d = new Date(ts + 8 * 3600 * 1000); // 东八区
    const day = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
    const prev = (await KV.get(K_DAY + day, 'json')) || [];
    const have = new Set(prev.map(x => x.id));
    const merged = [...items.filter(x => !have.has(x.id)), ...prev].slice(0, 400);
    await KV.put(K_DAY + day, JSON.stringify(merged));
    return true;
  } catch (e) {
    return false;
  }
}

// 纯数字ID校验（淘宝商品ID一般是 9~14 位）
const isNumId = (s) => /^\d{6,}$/.test(String(s || ''));

// 从任意链接里抽 id=数字
function pickId(str) {
  const m = String(str || '').match(/[?&]id=(\d{6,})/);
  return m ? m[1] : '';
}

// goodsSign → 淘宝数字商品ID
// 主路：大淘客「万能解析」接口把 goodsSign 解析成完整商品链接，链接里直接带 id=<数字>，
//       接口返回的 goodsId 本身通常也已经是数字ID，两条都取，命中即用。
// 兜底：跟随 uland 跳转，从 Location / 正文 / 最终 URL 里取。
async function resolveNumIdByRedirect(gid, env, ms) {
  const key = 'line:num:' + gid;
  const KV = env.KEY_STORE;
  try {
    const hit = await KV.get(key);
    if (hit) return hit;
  } catch (_) {}

  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1';
  const url = 'https://uland.taobao.com/item/edetail?id=' + encodeURIComponent(gid);
  const ctrl = new AbortController();
  const timer = setTimeout(function () { try { ctrl.abort(); } catch (_) {} }, ms || 8000);
  let num = '';

  try {
    const r1 = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA } });
    const loc = r1.headers.get('location') || '';
    let mm = loc.match(/[?&]id=(\d{6,})/);

    if (!mm) {
      // 常见情况：200 + 一段 "Redirecting to https://item.taobao.com/item.htm?id=xxx."
      try {
        const body = await r1.text();
        const m2 = body.match(/item\.(?:taobao|tmall)\.com\/[^"'\s<>]*[?&]id=(\d{6,})/) || body.match(/[?&]id=(\d{6,})/);
        if (m2) mm = m2;
      } catch (_) {}
    }

    if (mm) {
      num = mm[1];
    } else {
      const r2 = await fetch(url, { redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': UA } });
      const m3 = String(r2.url || '').match(/[?&]id=(\d{6,})/);
      if (m3) num = m3[1];
    }
  } catch (_) {
  } finally {
    clearTimeout(timer);
  }

  if (num) {
    try { await KV.put(key, num); } catch (_) {}
  }
  return num;
}

async function resolveNumId(gid, ctx, env, ms) {
  if (!gid) return '';
  if (isNumId(gid)) return gid;          // 本身就是数字ID
  const key = 'line:num:' + gid;

  try {
    const hit = await env.KEY_STORE.get(key);
    if (hit) return hit;
  } catch (_) {}

  let num = '';
  try {
    const p = { appKey: ctx.appKey, version: 'v1.0.0', content: gid };
    p.sign = await signParams(p, ctx.appSecret);
    const r = await fetchJson(`${API_PARSE}?${new URLSearchParams(p).toString()}`, ms || 12000);
    const d = (r && r.code === 0 && r.data) || null;
    if (d) {
      const cands = [d.goodsId, d.cpsLongUrl, d.itemLink, d.shortUrl, d.couponLink];
      for (const c of cands) {
        if (isNumId(c)) { num = String(c); break; }
        const got = pickId(c);
        if (got) { num = got; break; }
      }
    }
  } catch (_) {}

  // 解析不到 → 退回 302 跟随那一套
  if (!num) num = await resolveNumIdByRedirect(gid, env, ms);

  if (num) {
    try { await env.KEY_STORE.put(key, num); } catch (_) {}
  }
  return num;
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response('', { headers: CORS });

  const KV = env.KEY_STORE;
  if (!KV) return json({ ok: false, error: '未绑定 KV（KEY_STORE）' }, 500);

  let appKey = env.DTK_APPKEY || '';
  let appSecret = env.DTK_APPSECRET || '';
  let pid = env.DTK_PID || '';
  if (!appKey || !appSecret || !pid) {
    const [k1, k2, k3] = await Promise.all([
      appKey ? Promise.resolve(appKey) : KV.get('dtk:appkey'),
      appSecret ? Promise.resolve(appSecret) : KV.get('dtk:appsecret'),
      pid ? Promise.resolve(pid) : KV.get('dtk:pid'),
    ]);
    appKey = appKey || k1 || '';
    appSecret = appSecret || k2 || '';
    pid = pid || k3 || '';
  }
  if (!appKey || !appSecret) return json({ ok: false, error: '未配置大淘客密钥' }, 500);
  if (!pid) return json({ ok: false, error: '未配置推广位 PID' }, 500);

  const ctx = { appKey, appSecret, pid };
  const sp = new URL(request.url).searchParams;
  const mode = (sp.get('mode') || 'view').toLowerCase();

  // 历史归档
  if (mode === 'history') {
    const day = (sp.get('date') || '').replace(/[^0-9]/g, '');
    if (!day) return json({ ok: false, error: '缺少 date=YYYYMMDD' }, 400);
    const arr = (await KV.get(K_DAY + day, 'json')) || [];
    return json({ ok: true, date: day, count: arr.length, items: arr });
  }

  // goodsSign → 淘宝数字商品ID
  if (mode === 'numid') {
    const gid = (sp.get('id') || '').trim();
    if (!/^[A-Za-z0-9_-]{10,}$/.test(gid)) return json({ ok: false, error: 'id 无效' }, 400);
    const num = await resolveNumId(gid, ctx, env, 12000);
    if (num) return json({ ok: true, numId: num });
    if (sp.get('debug') === '1') {
      const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1';
      const out = {};
      for (const [tag, u] of [
        ['h5', 'https://h5.m.taobao.com/awp/core/detail.htm?id=' + encodeURIComponent(gid)],
        ['item', 'https://item.taobao.com/item.htm?id=' + encodeURIComponent(gid)],
        ['click', (sp.get('s') || '').trim() || 'https://example.com/'],
      ]) {
        try {
          const r = await fetch(u, { redirect: 'follow', headers: { 'User-Agent': UA } });
          const b = await r.text();
          const nums = Array.from(new Set((b.match(/\b\d{9,14}\b/g) || []).slice(0, 8)));
          out[tag] = { status: r.status, url: String(r.url).slice(0, 120), len: b.length, nums };
        } catch (e) { out[tag] = 'ERR ' + String(e).slice(0, 60); }
      }
      return json({ ok: false, ...out });
    }
    return json({ ok: false, error: '未能解析出数字ID' });
  }

  // 批量补数字ID：一次处理 n 条（默认 20），供初始化/补偿调用
  if (mode === 'backfill') {
    const cached0 = (await KV.get(K_LATEST, 'json')) || [];
    const n = Math.max(1, Math.min(30, parseInt(sp.get('n') || '20', 10) || 20));
    const need = cached0.filter(x => !x.numId && x.id).slice(0, n);
    if (!need.length) return json({ ok: true, filled: 0, remain: 0 });

    let filled = 0;
    for (let i = 0; i < need.length; i += 5) {
      const chunk = need.slice(i, i + 5);
      const res = await Promise.all(chunk.map(x => resolveNumId(x.id, ctx, env, 9000)));
      res.forEach((v, k) => { if (v) { chunk[k].numId = v; filled++; } });
    }
    if (filled) await store(env, cached0, 0);
    const remain = cached0.filter(x => !x.numId && x.id).length;
    return json({ ok: true, filled, remain });
  }

  const [metaRaw, cachedRaw] = await Promise.all([
    KV.get(K_META, 'json'),
    KV.get(K_LATEST, 'json'),
  ]);
  const meta = metaRaw || { updatedAt: 0, count: 0 };
  const cached = cachedRaw || [];  const age = Math.floor((Date.now() - (meta.updatedAt || 0)) / 1000);

  // 直接读缓存
  if (mode === 'view') {
    // 边缘短缓存（20s）：多人/多次进入直接命中，不用每次读 KV；带 _r 的时间戳请求（手动刷新）绕过
    const edgeCache = (typeof caches !== 'undefined' && caches.default) ? caches.default : null;
    const edgeKey = edgeCache ? new Request(new URL('/api/line?mode=view&edge=v1', request.url).toString(), { method: 'GET' }) : null;
    const bypassEdge = sp.has('_r');
    if (edgeCache && !bypassEdge) {
      try {
        const hit = await edgeCache.match(edgeKey);
        if (hit) return hit;
      } catch (_) {}
    }
    // 缓存为空或过旧 → 后台补一次再返回，避免打开就是空列表
    if (!cached.length || age > VIEW_TTL) {
      try {
        const fresh = await pullPage(1, ctx);
        const conv = await convertAll(fresh, ctx);
        const mapped = new Map(cached.map(x => [x.id, x]));
        conv.forEach(x => mapped.set(x.id, x));
        const merged = Array.from(mapped.values())
          .sort((a, b) => String(b.time).localeCompare(String(a.time)))
          .slice(0, MAX_ITEMS);
        const okStore = await store(env, merged, fresh.length);
        return json(okStore
          ? { ok: true, source: 'live', updatedAt: Date.now(), count: merged.length, items: merged }
          : { ok: true, source: 'cache', updatedAt: meta.updatedAt, count: cached.length, items: cached, warn: 'KV写入受限（当日配额）' });
      } catch (e) {
        return json({ ok: true, source: 'cache', updatedAt: meta.updatedAt, count: cached.length, items: cached, warn: '拉取失败，展示缓存' });
      }
    }
    // 浏览器/边缘短缓存 20s（无 _r 的常规进入）；手动刷新带 _r 时返回 no-store 实时数据
    if (bypassEdge) {
      return json({ ok: true, source: 'cache', age, updatedAt: meta.updatedAt, count: cached.length, items: cached });
    }
    const resp = jsonCached({ ok: true, source: 'cache', age, updatedAt: meta.updatedAt, count: cached.length, items: cached }, 20);
    if (edgeCache) { try { context.waitUntil(edgeCache.put(edgeKey, resp.clone())); } catch (_) {} }
    return resp;
  }

  // 用户手动刷新 / 定时任务 / 回填
  if (mode === 'refresh' || mode === 'cron' || mode === 'seed') {
    // mode=cron&retry=1 手动全量重试未转链条目，跳过节流（一次性补偿用）
    const retryAll = mode === 'cron' && !!sp.get('retry');
    const gap = mode === 'cron' ? 240 : REFRESH_GAP;
    if (mode !== 'seed' && !retryAll && age < gap) {
      return json({ ok: true, source: 'cache', age, throttled: true, updatedAt: meta.updatedAt, count: cached.length, items: cached });
    }

    // seed 支持两种：page=N 回填指定页（推荐，单次约 5 秒）；pages=N 连续回填（易超时，仅小批量用）
    const singlePage = parseInt(sp.get('page') || '0', 10);
    let pages = [1];
    if (mode === 'seed') {
      if (singlePage > 0) pages = [singlePage];
      else {
        const want = Math.max(1, Math.min(3, parseInt(sp.get('pages') || '1', 10) || 1));
        pages = Array.from({ length: want }, (_, i) => i + 1);
      }
    }
    const mapped = new Map(cached.map(x => [x.id, x]));
    let added = 0;
    let oldUpdated = 0;

    for (const p of pages) {
      let batch = [];
      try { batch = await pullPage(p, ctx); } catch (_) { continue; }
      if (!batch.length) break;                       // 到头了
      // 已转过的不重复调接口
      const need = batch.filter(x => !mapped.has(x.id) || !mapped.get(x.id).converted);
      const conv = need.length ? await convertAll(need, ctx) : [];
      const convMap = new Map(conv.map(x => [x.id, x]));
      batch.forEach(x => {
        const old = mapped.get(x.id);
        const nv = convMap.get(x.id);
        if (nv) {
          mapped.set(x.id, nv);
          if (!old) added++;
          else if (nv.converted && !old.converted) oldUpdated++;   // 旧条目这次转链成功，也算真实变化
        }
        else if (old) { /* 保留旧的转链结果 */ }
        else { mapped.set(x.id, x); added++; }
      });
      if (mode !== 'seed') break;   // refresh/cron 只拉最新一页
    }

    // 定时任务重试「未转链的旧条目」：补上"首次转链失败后掉出最新页、永不重试"的缺口。
    // 每次修 6 条，多跑几轮即可把沉淀的空口令条目全部救回；成功才更新，失败保持原样。
    let retried = 0;
    if (mode === 'cron') {
      const staleAll = Array.from(mapped.values()).filter(x => !x.converted && x.id);
      const stale = staleAll.slice(0, retryAll ? 120 : 6);
      if (stale.length) {
        const conv = await convertAll(stale, ctx);
        conv.forEach(x => {
          const old = mapped.get(x.id);
          if (x.converted && old) { mapped.set(x.id, x); retried++; }
        });
      }
      if (retried) console.log('line-cron retried fixed:', retried);
    }

    const merged = Array.from(mapped.values())
      .sort((a, b) => String(b.time).localeCompare(String(a.time)))
      .slice(0, mode === 'seed' ? 240 : MAX_ITEMS);

    // KV 写配额节省：没有真实变化（无新增/无转链修复/无旧条目更新）时不落盘。
    // 此前空闲设备每 10 分钟的静默刷新即使 0 新增也强制写 3 次 KV，
    // 多设备挂机一天就把免费版 1000 次/天配额烧光，线报从此不再更新。
    let stored = false;
    let skipped = false;
    if (mode !== 'seed' && !added && !retried && !oldUpdated) {
      skipped = true;   // 数据没变，无需写入
    } else {
      stored = await store(env, merged, added);
    }

    // 定时任务顺带补齐数字ID，用户点二维码时就能秒出（3 条一批，避免打满出站连接）
    if (mode === 'cron' && stored) {
      const need = merged.filter(x => !x.numId && x.id).slice(0, 6);
      let any = false;
      for (let i = 0; i < need.length; i += 3) {
        const chunk = need.slice(i, i + 3);
        const got = await Promise.all(chunk.map(x => resolveNumId(x.id, ctx, env, 8000).then(n => { if (n) x.numId = n; return !!n; }).catch(() => false)));
        if (got.some(Boolean)) any = true;
      }
      if (any) await store(env, merged, 0);
    }

    if (stored && context.waitUntil) {
      // 预热最新缩略图的边缘缓存（后台执行，不阻塞响应、不写 KV）：
      // 让用户打开线报页时首屏缩略图大多直接命中 CF 缓存（冷图首载要 5~10 秒，命中后 <1 秒）。
      try {
        // 缩略图与预览同用原图代理地址，预热原图缓存即可（20 条，覆盖首屏与常见下滑范围）
        const warm = merged.filter(x => x && x.pic).slice(0, 20).map(x =>
          fetch(new URL('/api/img?u=' + encodeURIComponent(x.pic), request.url).toString()).catch(() => null)
        );
        context.waitUntil(Promise.all(warm));
      } catch (_) {}
    }

    if (skipped || !stored) {
      return json({ ok: true, source: 'cache', updatedAt: meta.updatedAt, count: merged.length, added, retried, items: merged, warn: skipped ? '数据无变化，未写入' : 'KV写入受限（当日配额），恢复后自动更新' });
    }
    return json({ ok: true, source: 'live', updatedAt: Date.now(), count: merged.length, added, retried, items: merged });
  }

  return json({ ok: false, error: 'unknown mode' }, 400);
}
