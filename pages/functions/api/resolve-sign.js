// 合并接口：一次请求完成「解析商品 id + 生成签名 + 服务端存证」
// GET /api/resolve-sign?url=<分享文本>&key=<按钮key>
// 返回 { ok:true, pid } —— 签名只存服务端 KV，二维码不含 ts/sig，前端拿到 pid 即可秒出码
//
// 解决的问题：原流程前端要发两次公网请求（/api/resolve 解析 + /api/sign 取签名），
// 且签名暴露在二维码 URL 里。合并后一次往返，签名移到服务端，二维码只带 pid。
//
// 存证 key: sig:<key>:<pid> -> { ts, sig }，TTL 24h（与验签有效期一致）。
import { resolve } from './resolve.js';
import { makeSig } from '../_sign.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: CORS });
}
const SIG_TTL_MS = 24 * 3600 * 1000;          // 签名有效期 24h（与 verifySig 默认一致）
const KV_TTL_SEC = 24 * 3600 + 300;           // KV 存活略长于签名有效期，避免边界读不到

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const url = new URL(request.url);
  const target = url.searchParams.get('url');
  const key = (url.searchParams.get('key') || '').trim();

  if (!target) return json({ ok: false, error: 'Missing url' }, 400);
  if (!key) return json({ ok: false, error: 'Missing key' }, 400);
  if (!/^[\w.\-]+$/.test(key)) return json({ ok: false, error: 'Invalid key' }, 400);
  const kv = env.KEY_STORE;
  if (!kv) return json({ ok: false, error: 'Store unavailable' }, 500);

  // ① 解析 pid（复用 resolve.js 的解析逻辑，总超时 9s）
  let winner;
  try {
    winner = await Promise.race([
      resolve(target, env).then(r => ({ ...r, timedout: false })),
      new Promise(res => setTimeout(() => res({ ids: [], url: '', status: 0, body: '', timedout: true }), 9000))
    ]);
  } catch (e) {
    return json({ ok: false, error: 'resolve error: ' + (e && e.message || e) }, 500);
  }
  if (!winner.ids || winner.ids.length === 0) {
    return json({ ok: false, error: winner.timedout ? 'resolve timeout' : 'pid not found' }, 200);
  }
  // 多 id 时取第一个（二维码绑定单一商品；与现有 generateQRCodes 用 productId 全串的语义在单 id 场景一致）
  const pid = String(winner.ids[0]);

  // ② 复用未过期签名（剩余 >20h）或生成新签名并存 KV
  const storeKey = 'sig:' + key + ':' + pid;
  const now = Date.now();
  let ts, sig;
  try {
    const cached = await kv.get(storeKey, { type: 'json' });
    if (cached && cached.ts && cached.sig && (now - Number(cached.ts) < 4 * 3600 * 1000)) {
      // 签名已存在且还"年轻"（<4h），复用，省一次签名计算+KV写
      ts = cached.ts; sig = cached.sig;
    }
  } catch (e) { /* KV 读失败 → 走新签发 */ }
  if (!ts || !sig) {
    ts = now;
    try {
      sig = await makeSig(env, key, pid, String(ts));
      await kv.put(storeKey, JSON.stringify({ ts, sig }), { expirationTtl: KV_TTL_SEC });
    } catch (e) {
      return json({ ok: false, error: 'sign error: ' + (e && e.message || e) }, 500);
    }
  }

  // ③ 只返回 pid：签名留服务端，二维码里不出现 ts/sig
  return json({ ok: true, pid, via: winner.via || '' });
}
