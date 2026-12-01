// env-refresh-signsecret-1796094591
// 中转链接签名签发接口
// GET /api/sign?key=<按钮key>&pid=<商品id>
// 返回 { success:true, ts:<毫秒时间戳>, sig:<HMAC-SHA256十六进制> }
// 说明：GET 为简单请求，无 CORS 预检，WebView 内更稳。
import { makeSig } from '../_sign.js';

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8'
};

function json(data, status) {
    return new Response(JSON.stringify(data), { status: status || 200, headers: CORS });
}

export async function onRequest(context) {
    const { request, env } = context;
    if (request.method === 'OPTIONS') return new Response('', { headers: CORS });
    const url = new URL(request.url);
    const key = (url.searchParams.get('key') || '').trim();
    const pid = (url.searchParams.get('pid') || '').trim();

    if (!key) return json({ success: false, error: '缺少 key' }, 400);
    if (!pid) return json({ success: false, error: '缺少 pid' }, 400);
    if (!/^[\w.\-]+$/.test(key)) return json({ success: false, error: '非法 key' }, 400);
    if (!/^[\w.\-]+$/.test(pid)) return json({ success: false, error: '非法 pid' }, 400);

    try {
        const ts = Date.now();
        const sig = await makeSig(env, key, pid, ts);
        return json({ success: true, key, pid, ts, sig });
    } catch (e) {
        return json({ success: false, error: e.message }, 500);
    }
}
