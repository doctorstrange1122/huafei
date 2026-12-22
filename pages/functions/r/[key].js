import { getButtonMap, buildTransitHtml } from '../_lib.js';
import { verifySig } from '../_sign.js';

// ==== 签名服务临时开关（与前端 super/index.html 的 SIGN_SERVICE_ENABLED 保持同步）====
// false = 暂时关闭：扫码不读 KV 验签，/r/ 直接按 pid 跳转（存量码也不受影响）。
// true  = 恢复签名验签。
// 只改这一个值再发布即可，验签代码全部保留、未删除。
const SIGN_SERVICE_ENABLED = false;

export async function onRequestGet(context) {
  const { request, params, env } = context;
  const key = params.key;
  const url = new URL(request.url);
  const pid = url.searchParams.get('pid');
  const scheme = url.searchParams.get('scheme'); // 'taobao' 强制裸 scheme（仅安卓，鸿蒙不兼容）
  const ts = url.searchParams.get('ts');
  const sig = url.searchParams.get('sig');

  let map;
  try {
    map = await getButtonMap();
  } catch (e) {
    return new Response('中转服务暂不可用：无法读取在线文档', { status: 503 });
  }

  let entry = map[key];
  if (!entry) {
    // 可能命中了旧的内存缓存，强制刷新后再查一次
    try {
      map = await getButtonMap(true);
      entry = map[key];
    } catch (e) {
      // 刷新失败仍用旧 map，entry 保持 undefined
    }
  }
  if (!entry) {
    return new Response(
      '<!doctype html><meta charset="utf-8"><body style="font-family:-apple-system,BlinkMacSystemFont,\'PingFang SC\',sans-serif;text-align:center;padding:56px 16px;color:#333;background:#fff"><h3>该二维码已失效，请重新生成</h3></body>',
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  // pid 绑定验签：堵死"改 pid 蹭推广参数"。
  // 新模式：二维码只带 pid，签名由 /api/resolve-sign 存服务端 KV（sig:<key>:<pid>），这里读 KV 验签。
  // 兼容旧模式：存量二维码 URL 仍带 ts/sig，继续用 URL 里的签名验签，避免已发出的码突然失效。
  if (SIGN_SERVICE_ENABLED && env.SIGN_ENFORCE !== '0') {
    let vTs = ts, vSig = sig;
    if (!vTs || !vSig) {
      // 新二维码：从服务端 KV 读取存证（先刷新读，规避 KV 最终一致导致的短暂读不到）
      try {
        let rec = await env.KEY_STORE.get('sig:' + key + ':' + pid, { type: 'json' });
        if (!rec) {
          // KV 可能还没同步到当前边缘节点，稍等再读一次
          await new Promise(r => setTimeout(r, 150));
          rec = await env.KEY_STORE.get('sig:' + key + ':' + pid, { type: 'json', cacheTtl: 0 });
        }
        if (rec && rec.ts && rec.sig) { vTs = rec.ts; vSig = rec.sig; }
      } catch (e) { /* KV 不可用 → 下方按验签失败处理 */ }
    }
    const sigOk = (vTs && vSig) ? await verifySig(env, key, pid, vTs, vSig) : false;
    if (!sigOk) {
      return new Response(
        '<!doctype html><meta charset="utf-8"><body style="font-family:-apple-system,BlinkMacSystemFont,\'PingFang SC\',sans-serif;text-align:center;padding:56px 16px;color:#c53030;background:#fff"><h3>链接校验失败</h3><p>该二维码已被修改、尚未生效或已过期，请在软件内重新生成后再扫</p></body>',
        { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
  }

  let target = entry.url;
  if (pid) {
    target = target.replace(/itemIds=[^&]+/, 'itemIds=' + pid);
    // itemId=（单数，query 形式）：8点秒杀模板 tbms-limited-grad/detail 使用的参数
    target = target.replace(/([?&]itemId=)\d+/, '$1' + pid);
  }
  // batchId 前 8 位改为当天日期（中国时区 UTC+8；仅对含 batchId 的链接生效，如 8点秒杀模板，
  // 形如 batchId=202610172000 → 当天8位+2000）。无 batchId 的按钮链接不受影响。
  const nowCn = new Date(Date.now() + 8 * 3600 * 1000);
  const today8 = nowCn.toISOString().slice(0, 10).replace(/-/g, '');
  target = target.replace(/(batchId=)\d{8}/, '$1' + today8);

  // scheme=taobao 时直接返回裸 scheme 重定向（安卓兼容，鸿蒙不行）——默认走 HTML 中转页
  if (scheme === 'taobao') {
    const taobaoUrl = 'taobao://' + target.replace('https://', '');
    return Response.redirect(taobaoUrl, 302);
  }

  const html = buildTransitHtml(target);
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // 中转页逻辑更新频繁，禁止任何中间层/浏览器缓存旧版跳转代码
      'Cache-Control': 'no-store',
    },
  });
}
