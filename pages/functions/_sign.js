// 中转链接 pid 绑定签名（HMAC-SHA256）
// 目的：二维码只暴露 /r/<key>?pid=..&ts=..&sig=..，pid 被签名绑定，
//       任何人改 pid（换成自己的商品蹭推广参数）都会因验签失败被拒绝。
// 密钥优先级：环境变量 SIGN_SECRET > 内置默认值。
// 建议在生产环境 CF Pages 里配置 SIGN_SECRET，增强对抗"读源码伪造签名"。

const DEFAULT_SECRET = 'huafei-pid-bind-2026-9f3a7c21e6b84d50';

export function getSecret(env) {
    return (env && env.SIGN_SECRET) || DEFAULT_SECRET;
}

function toHex(buf) {
    return Array.from(new Uint8Array(buf)).map(function (b) {
        return b.toString(16).padStart(2, '0');
    }).join('');
}

// 生成签名：payload = key|pid|ts
export async function makeSig(env, key, pid, ts) {
    const enc = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
        'raw',
        enc.encode(getSecret(env)),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );
    const payload = String(key) + '|' + String(pid) + '|' + String(ts);
    const sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(payload));
    return toHex(sig);
}

// 恒定时间比较，避免时序侧信道
function safeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

// 验签：校验 key/pid/ts 绑定关系 + 时间戳有效期
// maxAgeMs 默认 30 天（宽松，主要防改 pid；二维码可保存一段时间再用）
export async function verifySig(env, key, pid, ts, sig, maxAgeMs) {
    if (!pid || !ts || !sig) return false;
    const tsNum = Number(ts);
    if (!Number.isFinite(tsNum)) return false;
    const age = Date.now() - tsNum;
    const maxAge = maxAgeMs || 30 * 24 * 3600 * 1000;
    if (age < -60 * 1000 || age > maxAge) return false; // 允许 1 分钟时钟偏差
    const expect = await makeSig(env, key, pid, String(tsNum));
    return safeEqual(expect, String(sig).toLowerCase());
}
