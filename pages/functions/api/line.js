// 线报聚合端点：拉取大淘客线报 → 批量转链（带 PID）→ 替换淘口令占位符
// 存储：D1 单条存储（line_items 每条一行，强一致、增量写入）为主；KV 快照仅作降级兜底（节流镜像）。
// 实时：入库成功且有变化后，通过 Durable Object（SYNC_HUB 绑定的 huafei_line_feed 实例）广播给在线页面。
//
// 路由：GET /api/line
//   mode=view      直接读 D1 快照，秒开；快照为空/过旧时自动补拉一次（回退 KV）
//   mode=refresh   立即拉取最新一页 + 转链 + 合并入库（用户点刷新）
//   mode=cron      定时采集（DO alarm 每分钟触发 / GitHub Actions 兜底）
//   mode=seed      回填历史（page=N 回填指定页；pages=N 连续回填）
//   mode=history&date=YYYYMMDD  读某天的归档（D1 按时间范围查询，回退 KV 按天归档）
//   mode=migrate   把 KV 旧快照一次性导入 D1（迁移用，幂等）
//   mode=backfill  补数字商品ID
//   mode=numid     goodsSign → 数字商品ID
//
// 返回：{ ok, updatedAt, count, added, items:[{ id, text, pic, title, price, tpwd, url, time, sub, converted }] }

const API_LIST = 'https://openapi.dataoke.com/api/dels/spider/list-tip-off';
const API_LINK = 'https://openapi.dataoke.com/api/tb-service/get-privilege-link';
const API_PARSE = 'https://openapi.dataoke.com/api/tb-service/parse-content';

const K_LATEST = 'line:latest';
const K_META = 'line:meta';
const K_DAY = 'line:day:';
const MAX_ITEMS = 120;      // 对外展示条数上限（D1 内可保留更多历史）
const VIEW_TTL = 6 * 3600;  // 缓存超过 6 小时，下次打开自动补拉
const REFRESH_GAP = 10;     // 用户手动刷新最短间隔（秒）
const CRON_GAP_MS = 45000;  // cron 最短间隔（毫秒）：alarm 每分钟一次，留出余量防止重叠
const REFRESH_LOCK_MS = 8000;
const MIRROR_MIN_GAP = 10 * 60 * 1000; // KV 兜底镜像最短写入间隔（省 KV 写配额）
const AUX_GAP_MS = 5 * 60 * 1000;      // 重试未转链条目 / 补数字ID 等辅助任务间隔（避免每分钟都拖慢主采集）

const D1_META_K = 'latest';
const D1_LOCK_K = 'run';
const LINE_FEED_NAME = 'huafei_line_feed'; // DO 实例名（与账号同步实例隔离）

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
    }, ctx.appKey, ctx.appSecret, 8000);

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
  }, ctx.appKey, ctx.appSecret, 10000);
  const list = ((r && r.data && r.data.list) || []);
  return list.map(normItem);
}

// ============ 存储层：D1 单条存储为主，KV 快照兜底 ============

function normalizeMeta(m) {
  return {
    updatedAt: Number(m && m.updatedAt) || 0,
    rev: Number(m && m.rev) || 0,
    mirrorAt: Number(m && m.mirrorAt) || 0,
  };
}

function parsePayloads(results) {
  const out = [];
  for (const r of (results || [])) {
    try { const it = JSON.parse(r.payload); if (it && it.id) out.push(it); } catch (_) {}
  }
  return out;
}

// 读快照：D1 优先；D1 未迁移/异常时回退 KV
async function loadSnapshot(env) {
  const db = env.ACCOUNT_DB;
  if (db) {
    try {
      const [itemsRes, metaRow] = await Promise.all([
        db.prepare('SELECT payload FROM line_items ORDER BY time DESC, updated_at DESC LIMIT ?1').bind(MAX_ITEMS).all(),
        db.prepare('SELECT v FROM line_meta WHERE k = ?1').bind(D1_META_K).first(),
      ]);
      const items = parsePayloads(itemsRes && itemsRes.results);
      let meta = {};
      try { meta = metaRow && metaRow.v ? JSON.parse(metaRow.v) : {}; } catch (_) {}
      if (items.length || meta.updatedAt) {
        return { items, meta: normalizeMeta(meta), backend: 'd1' };
      }
    } catch (_) { /* 落回 KV */ }
  }
  const KV = env.KEY_STORE;
  let meta = {}, items = [];
  try {
    const [mRaw, cRaw] = await Promise.all([KV.get(K_META, 'json'), KV.get(K_LATEST, 'json')]);
    meta = mRaw || {};
    items = Array.isArray(cRaw) ? cRaw : [];
  } catch (_) {}
  return { items, meta: normalizeMeta(meta), backend: 'kv' };
}

// 对比快照，找出新增/内容有变化的条目（用于增量写 D1 与触发广播）
function diffChanged(prevItems, nextItems) {
  const old = new Map();
  (prevItems || []).forEach(x => { if (x && x.id) old.set(x.id, JSON.stringify(x)); });
  return (nextItems || []).filter(x => x && x.id && old.get(x.id) !== JSON.stringify(x));
}

// 旧式 KV 整包写（无 D1 或 D1 写入失败时的降级路径）
async function kvStoreLegacy(env, items, added, now) {
  const KV = env.KEY_STORE;
  const valid = (items || []).filter(x => x && (x.tpwd || x.url));
  try {
    await KV.put(K_LATEST, JSON.stringify(valid));
    await KV.put(K_META, JSON.stringify({ updatedAt: now, count: valid.length, added: added || 0 }));
    // 按天归档（仅旧 KV 模式保留；D1 模式可直接按时间范围查询历史，不再占 KV 写配额）
    try {
      const d = new Date(now + 8 * 3600 * 1000); // 东八区
      const day = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
      const prev = (await KV.get(K_DAY + day, 'json')) || [];
      const have = new Set(prev.map(x => x.id));
      const merged = [...valid.filter(x => !have.has(x.id)), ...prev].slice(0, 400);
      await KV.put(K_DAY + day, JSON.stringify(merged));
    } catch (_) {}
    return true;
  } catch (e) {
    return false;
  }
}

// 增量持久化：
//   changed      本次新增/修改的条目（会做有效过滤：必须有口令或链接）
//   meta         当前快照 meta
//   added        本次新增条数（写入 KV 镜像/响应展示用）
//   mergedForKv  供 KV 兜底镜像使用的完整快照列表
// 返回 { ok, skipped, contentChanged, meta, backend }
async function persist(env, changed, meta, added, mergedForKv) {
  const now = Date.now();
  const list = (changed || []).filter(x => x && x.id && (x.tpwd || x.url));
  const contentChanged = list.length > 0;
  const newMeta = {
    updatedAt: contentChanged ? now : (meta.updatedAt || 0),
    rev: (meta.rev || 0) + (contentChanged ? 1 : 0),
    mirrorAt: meta.mirrorAt || 0,
  };
  if (!contentChanged) {
    return { ok: true, skipped: true, contentChanged: false, meta: newMeta, backend: env.ACCOUNT_DB ? 'd1' : 'kv' };
  }

  // KV 兜底镜像：节流写入，避免把免费版每日 1000 次 KV 写配额打满
  if (mergedForKv && (now - (meta.mirrorAt || 0) > MIRROR_MIN_GAP)) {
    try {
      const valid = mergedForKv.filter(x => x && (x.tpwd || x.url)).slice(0, MAX_ITEMS);
      await env.KEY_STORE.put(K_LATEST, JSON.stringify(valid));
      await env.KEY_STORE.put(K_META, JSON.stringify({ updatedAt: newMeta.updatedAt, count: valid.length, added: added || 0 }));
      newMeta.mirrorAt = now;
    } catch (_) { /* KV 配额满等，忽略，D1 已保证数据 */ }
  }

  const db = env.ACCOUNT_DB;
  if (db) {
    try {
      const stmts = list.map(it => db.prepare(
        'INSERT INTO line_items(id, time, converted, num_id, payload, updated_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6) ' +
        'ON CONFLICT(id) DO UPDATE SET time=?2, converted=?3, num_id=?4, payload=?5, updated_at=?6'
      ).bind(String(it.id), String(it.time || ''), it.converted ? 1 : 0, String(it.numId || ''), JSON.stringify(it), now));
      for (let i = 0; i < stmts.length; i += 20) {
        await db.batch(stmts.slice(i, i + 20));
      }
      await db.prepare('INSERT INTO line_meta(k, v) VALUES(?1, ?2) ON CONFLICT(k) DO UPDATE SET v=?2')
        .bind(D1_META_K, JSON.stringify(newMeta)).run();
      return { ok: true, skipped: false, contentChanged: true, meta: newMeta, backend: 'd1' };
    } catch (_) { /* D1 写入失败 → 退化为 KV 整包写，保证服务可用 */ }
  }

  const kvOk = await kvStoreLegacy(env, mergedForKv || list, added, now);
  if (kvOk) newMeta.mirrorAt = now;
  return { ok: kvOk, skipped: false, contentChanged: true, meta: newMeta, backend: 'kv' };
}

// 原子占锁：D1 强一致，避免 cron / 手动刷新并发重复拉取
// gapMs 内已有一次运行则返回 false
async function claimRun(env, gapMs) {
  const db = env.ACCOUNT_DB;
  if (!db) return true; // 无 D1 时退回旧逻辑（仅按 age 节流）
  const now = Date.now();
  try {
    const r = await db.prepare(
      'INSERT INTO line_lock(k, started_at) VALUES(?1, ?2) ' +
      'ON CONFLICT(k) DO UPDATE SET started_at=excluded.started_at WHERE line_lock.started_at <= ?3'
    ).bind(D1_LOCK_K, now, now - gapMs).run();
    const ch = (r && r.meta && Number(r.meta.changes)) || 0;
    return ch > 0;
  } catch (_) {
    return true; // 锁异常不阻断主流程
  }
}

async function ensureLineAlarm(env) {
  try {
    if (!env.SYNC_HUB) return;
    const id = env.SYNC_HUB.idFromName(LINE_FEED_NAME);
    await env.SYNC_HUB.get(id).fetch('https://do/alarm/ensure', { method: 'POST' });
  } catch (_) {}
}

async function notifyLine(env, at, added, rev) {
  try {
    if (!env.SYNC_HUB) return;
    const id = env.SYNC_HUB.idFromName(LINE_FEED_NAME);
    const qs = new URLSearchParams({
      type: 'line',
      at: String(at || Date.now()),
      added: String(added || 0),
      rev: String(rev || 0),
    }).toString();
    await env.SYNC_HUB.get(id).fetch('https://do/notify?' + qs, { method: 'POST' });
  } catch (_) {}
}

// ============ 数字ID 解析（原逻辑保留） ============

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

function beijingDay(ts) {
  const d = new Date(ts + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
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
  const db = env.ACCOUNT_DB || null;

  // 历史归档：D1 按时间范围查；无 D1 或异常时回退 KV 按天归档
  if (mode === 'history') {
    const day = (sp.get('date') || '').replace(/[^0-9]/g, '');
    if (day.length !== 8) return json({ ok: false, error: '缺少 date=YYYYMMDD' }, 400);
    if (db) {
      try {
        const y = day.slice(0, 4), m = day.slice(4, 6), d = day.slice(6, 8);
        const start = `${y}-${m}-${d} 00:00:00`;
        const end = `${y}-${m}-${d} 23:59:59`;
        const res = await db.prepare(
          'SELECT payload FROM line_items WHERE time >= ?1 AND time <= ?2 ORDER BY time DESC, updated_at DESC LIMIT 500'
        ).bind(start, end).all();
        const items = parsePayloads(res && res.results);
        return json({ ok: true, date: day, count: items.length, items });
      } catch (_) { /* 回退 KV */ }
    }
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

  // 迁移：把 KV 旧快照（最新 120 + 当天归档）一次性导入 D1，幂等
  if (mode === 'migrate') {
    if (!db) return json({ ok: false, error: '未绑定 D1（ACCOUNT_DB）' }, 500);
    try {
      const kvMeta = (await KV.get(K_META, 'json')) || {};
      const kvLatest = (await KV.get(K_LATEST, 'json')) || [];
      let kvDay = [];
      try {
        kvDay = (await KV.get(K_DAY + beijingDay(Date.now()), 'json')) || [];
      } catch (_) {}
      const byId = new Map();
      for (const it of [...kvLatest, ...kvDay]) {
        if (it && it.id && !byId.has(it.id)) byId.set(it.id, it);
      }
      const items = Array.from(byId.values()).filter(x => x.tpwd || x.url);
      const now = Date.now();
      let inserted = 0;
      for (let i = 0; i < items.length; i += 20) {
        const chunk = items.slice(i, i + 20);
        const stmts = chunk.map(it => db.prepare(
          'INSERT OR IGNORE INTO line_items(id, time, converted, num_id, payload, updated_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6)'
        ).bind(String(it.id), String(it.time || ''), it.converted ? 1 : 0, String(it.numId || ''), JSON.stringify(it), now));
        const res = await db.batch(stmts);
        inserted += Array.isArray(res) ? res.length : 0;
      }
      const cur = await loadSnapshot(env);
      const metaRow = await db.prepare('SELECT v FROM line_meta WHERE k = ?1').bind(D1_META_K).first();
      if (!metaRow) {
        const meta = {
          updatedAt: Number(kvMeta.updatedAt) || now,
          rev: 1,
          mirrorAt: now,
        };
        await db.prepare('INSERT INTO line_meta(k, v) VALUES(?1, ?2) ON CONFLICT(k) DO UPDATE SET v=?2')
          .bind(D1_META_K, JSON.stringify(meta)).run();
      }
      return json({ ok: true, fromKv: items.length, inserted, d1Count: cur.items.length, backend: cur.backend });
    } catch (e) {
      return json({ ok: false, error: '迁移失败: ' + (e && e.message ? e.message : String(e)) }, 500);
    }
  }

  // 批量补数字ID：一次处理 n 条（默认 20），供初始化/补偿调用
  if (mode === 'backfill') {
    const snap0 = await loadSnapshot(env);
    const n = Math.max(1, Math.min(30, parseInt(sp.get('n') || '20', 10) || 20));
    const need = snap0.items.filter(x => !x.numId && x.id).slice(0, n);
    if (!need.length) return json({ ok: true, filled: 0, remain: 0 });

    let filled = 0;
    for (let i = 0; i < need.length; i += 5) {
      const chunk = need.slice(i, i + 5);
      const res = await Promise.all(chunk.map(x => resolveNumId(x.id, ctx, env, 9000)));
      res.forEach((v, k) => { if (v) { chunk[k].numId = v; filled++; } });
    }
    if (filled) {
      const changed = need.filter(x => x.numId);
      await persist(env, changed, snap0.meta, 0, snap0.items);
    }
    const remain = snap0.items.filter(x => !x.numId && x.id).length;
    return json({ ok: true, filled, remain });
  }

  const snap = await loadSnapshot(env);
  let cached = snap.items;
  let meta = snap.meta;
  const age = Math.floor((Date.now() - (meta.updatedAt || 0)) / 1000);

  // 直接读缓存
  if (mode === 'view') {
    // 边缘短缓存（20s）：多人/多次进入直接命中，不用每次读 D1/KV；带 _r 的时间戳请求（手动/推送刷新）绕过
    const edgeCache = (typeof caches !== 'undefined' && caches.default) ? caches.default : null;
    const edgeKey = edgeCache ? new Request(new URL('/api/line?mode=view&edge=v1', request.url).toString(), { method: 'GET' }) : null;
    const bypassEdge = sp.has('_r');
    if (edgeCache && !bypassEdge) {
      try {
        const hit = await edgeCache.match(edgeKey);
        if (hit) return hit;
      } catch (_) {}
    }
    // 缓存为空或过旧 → 立即补拉一次再返回，避免打开就是空列表
    if (!cached.length || age > VIEW_TTL) {
      try {
        const fresh = await pullPage(1, ctx);
        const conv = await convertAll(fresh, ctx);
        const mapped = new Map(cached.map(x => [x.id, x]));
        conv.forEach(x => mapped.set(x.id, x));
        const merged = Array.from(mapped.values())
          .sort((a, b) => String(b.time).localeCompare(String(a.time)))
          .slice(0, MAX_ITEMS);
        const changed = diffChanged(cached, merged);
        const stored = await persist(env, changed, meta, fresh.length, merged);
        if (stored.skipped) { meta = stored.meta; }
        else if (stored.contentChanged) {
          meta = stored.meta;
          if (context.waitUntil) context.waitUntil(notifyLine(env, meta.updatedAt, fresh.length, meta.rev));
          else await notifyLine(env, meta.updatedAt, fresh.length, meta.rev);
        }
        return json(stored.ok
          ? { ok: true, source: 'live', updatedAt: meta.updatedAt || Date.now(), count: merged.length, items: merged }
          : { ok: true, source: 'cache', updatedAt: meta.updatedAt, count: cached.length, items: cached, warn: '存储写入受限' });
      } catch (e) {
        return json({ ok: true, source: 'cache', updatedAt: meta.updatedAt, count: cached.length, items: cached, warn: '拉取失败，展示缓存' });
      }
    }
    // 浏览器/边缘短缓存 20s（无 _r 的常规进入）；手动刷新/推送触发带 _r 时返回 no-store 实时数据
    if (bypassEdge) {
      return json({ ok: true, source: 'cache', age, updatedAt: meta.updatedAt, count: cached.length, items: cached });
    }
    const resp = jsonCached({ ok: true, source: 'cache', age, updatedAt: meta.updatedAt, count: cached.length, items: cached }, 20);
    if (edgeCache) { try { context.waitUntil(edgeCache.put(edgeKey, resp.clone())); } catch (_) {} }
    return resp;
  }

  // 用户手动刷新 / 定时任务 / 回填
  if (mode === 'refresh' || mode === 'cron' || mode === 'seed') {
    // 保底：确保 DO 的每分钟 alarm 已挂上（由 alarm 自身触发时不再回调自己，避免自等待）
    if (mode !== 'seed' && sp.get('src') !== 'alarm') {
      if (context.waitUntil) context.waitUntil(ensureLineAlarm(env));
      else await ensureLineAlarm(env);
    }

    // mode=cron&retry=1 手动全量重试未转链条目，跳过节流（一次性补偿用）
    const retryAll = mode === 'cron' && !!sp.get('retry');
    if (mode !== 'seed' && !retryAll) {
      // 并发保护：D1 原子锁（强一致），避免 alarm / GitHub Actions / 手动刷新同时拉取
      const gap = mode === 'refresh' ? REFRESH_LOCK_MS : CRON_GAP_MS;
      const claimed = await claimRun(env, gap);
      if (!claimed) {
        return json({ ok: true, source: 'cache', age, throttled: true, updatedAt: meta.updatedAt, count: cached.length, items: cached });
      }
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

    // 辅助任务（重试未转链旧条目 / 补数字ID）耗时且确定性差，每 5 分钟才做一次，
    // 避免每分钟的 alarm 采集被大淘客慢响应拖到超时/重叠；retry=1 强制全套重试时不受此限。
    let auxDue = false;
    if (mode === 'cron') {
      if (!db) {
        auxDue = true;
      } else {
        try {
          const auxRow = await db.prepare('SELECT v FROM line_meta WHERE k = ?1').bind('aux').first();
          let lastAux = 0;
          try { lastAux = auxRow && auxRow.v ? (JSON.parse(auxRow.v).at || 0) : 0; } catch (_) {}
          auxDue = retryAll || !lastAux || (Date.now() - lastAux > AUX_GAP_MS);
          if (auxDue && !retryAll) {
            await db.prepare('INSERT INTO line_meta(k, v) VALUES(?1, ?2) ON CONFLICT(k) DO UPDATE SET v=?2')
              .bind('aux', JSON.stringify({ at: Date.now() })).run();
          }
        } catch (_) { auxDue = false; }
      }
    }

    // 定时任务重试「未转链的旧条目」：补上"首次转链失败后掉出最新页、永不重试"的缺口。
    // 每次修 6 条，多跑几轮即可把沉淀的空口令条目全部救回；成功才更新，失败保持原样。
    let retried = 0;
    if (mode === 'cron' && auxDue) {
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

    // 增量写入：D1 里只 upsert 有变化的行；没有任何变化时不写存储（省配额）
    const changed = diffChanged(cached, merged);
    const stored = (mode !== 'seed' && !added && !retried && !oldUpdated)
      ? { ok: true, skipped: true, contentChanged: false, meta, backend: snap.backend }
      : await persist(env, changed, meta, added, merged);
    meta = stored.meta || meta;

    // 有真实变化 → 广播给在线线报页（立即刷新，无需等轮询）
    if (stored.contentChanged) {
      if (context.waitUntil) context.waitUntil(notifyLine(env, meta.updatedAt, added, meta.rev));
      else await notifyLine(env, meta.updatedAt, added, meta.rev);
    }

    // 定时任务顺带补齐数字ID，用户点二维码时就能秒出（3 条一批，避免打满出站连接；随辅助任务 5 分钟一次）
    if (mode === 'cron' && stored.ok && auxDue) {
      const need = merged.filter(x => !x.numId && x.id).slice(0, retryAll ? 30 : 4);
      if (need.length) {
        let any = false;
        for (let i = 0; i < need.length; i += 3) {
          const chunk = need.slice(i, i + 3);
          const got = await Promise.all(chunk.map(x => resolveNumId(x.id, ctx, env, 6000).then(n => { if (n) x.numId = n; return !!n; }).catch(() => false)));
          if (got.some(Boolean)) any = true;
        }
        if (any) {
          // 补 numId 只更新 payload，不改变内容版本（不触发广播/不刷 updatedAt）
          if (db) {
            try {
              const stmts = need.filter(x => x.numId).map(it => db.prepare(
                'UPDATE line_items SET num_id = ?1, payload = ?2 WHERE id = ?3'
              ).bind(String(it.numId), JSON.stringify(it), String(it.id)));
              if (stmts.length) await db.batch(stmts);
            } catch (_) {}
          }
        }
      }
    }

    if (stored.ok && !stored.skipped && context.waitUntil) {
      // 预热最新缩略图的边缘缓存（后台执行，不阻塞响应、不写存储）：
      // 让用户打开线报页时首屏缩略图大多直接命中 CF 缓存（冷图首载要 5~10 秒，命中后 <1 秒）。
      try {
        const warm = merged.filter(x => x && x.pic).slice(0, 20).map(x =>
          fetch(new URL('/api/img?u=' + encodeURIComponent(x.pic), request.url).toString()).catch(() => null)
        );
        context.waitUntil(Promise.all(warm));
      } catch (_) {}
    }

    if (stored.skipped || !stored.ok) {
      return json({
        ok: true, source: 'cache', updatedAt: meta.updatedAt, count: merged.length, added, retried, items: merged,
        warn: stored.skipped ? '数据无变化，未写入' : '存储写入受限，恢复后自动更新',
      });
    }
    return json({ ok: true, source: 'live', updatedAt: meta.updatedAt, count: merged.length, added, retried, items: merged });
  }

  return json({ ok: false, error: 'unknown mode' }, 400);
}
