// GET /api/line/ws -> WebSocket 101（线报实时推送）
//
// 复用 Pages 项目已绑定的 SYNC_HUB（Durable Object，类 SyncHub），
// 固定实例名 huafei_line_feed —— 与账号同步的实例（huafei_u_<username>）完全隔离。
// 线报入库有新内容时，Pages Function line.js 通过绑定内部调用该实例 /notify，
// 实例向所有在线页面广播 {type:'line', at, rev, added}；页面收到后后台拉取最新 view，无需轮询。
//
// 走 Cloudflare 内部绑定调用，不经过公网 workers.dev；客户端始终访问同源
// wss://app.flshop.cn/api/line/ws。
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8',
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: CORS });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (!env.SYNC_HUB) {
    // 绑定未配置：前端据此自动降级为轮询，不影响线报查看
    return json({ ok: false, error: '实时服务未配置' }, 503);
  }

  const url = new URL(request.url);
  const id = env.SYNC_HUB.idFromName('huafei_line_feed');

  // 诊断：GET /api/line/ws?stat=1 查看线报频道在线连接数与采集闹钟时间（不升级 WebSocket）
  if (url.searchParams.get('stat') === '1') {
    try {
      return await env.SYNC_HUB.get(id).fetch('https://do/stat', { method: 'GET' });
    } catch (e) {
      return json({ ok: false, error: '实时服务暂不可用' }, 503);
    }
  }

  // 临时诊断：GET /api/line/ws?pushtest=1 手动触发一次线报频道广播（验证用）
  if (url.searchParams.get('pushtest') === '1') {
    try {
      const r = await env.SYNC_HUB.get(id).fetch('https://do/notify?type=line&at=' + Date.now() + '&added=0&rev=0', { method: 'POST' });
      return json({ ok: true, do: await r.text() });
    } catch (e) {
      return json({ ok: false, error: '实时服务暂不可用' }, 503);
    }
  }

  const upgrade = (request.headers.get('Upgrade') || '').toLowerCase();
  if (upgrade !== 'websocket') {
    return json({ ok: false, error: '需要 WebSocket 升级请求' }, 426);
  }

  try {
    return await env.SYNC_HUB.get(id).fetch(request);
  } catch (e) {
    return json({ ok: false, error: '实时服务暂不可用' }, 503);
  }
}
