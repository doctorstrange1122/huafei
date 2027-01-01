// 管理端：申请列表 + 审批
// POST /api/key/admin/applications         body: { adminPassword }  → 全部申请（新→旧）
// POST /api/key/admin/application-approve  body: { adminPassword, id, action: 'approve'|'reject',
//                                                  days?: 有效期天数(0=永久，默认30), rejectReason? }
//
// approve + new   → 生成新密钥并直接绑定申请人 deviceId（用户查询即拿码，激活时同设备秒过）
// approve + renew → 对原密钥按 days 重设有效期（复用 set-expiry 口径：从当前时刻起算）
// reject          → 记录拒绝原因，用户查询可见

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8'
};

function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), { status, headers: CORS });
}

function checkAdmin(env, password) {
    const ADMIN_PASSWORD = env.ADMIN_PASSWORD || 'admin123456';
    return password === ADMIN_PASSWORD;
}

function generateKey() {
    const seg = () => {
        let s = '';
        for (let i = 0; i < 4; i++) s += '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 33)];
        return s;
    };
    return `DT-${seg()}-${seg()}-${seg()}`;
}

import { keyGet, keyPut, keyList } from '../_store.js';

// ---- 列表 ----
export async function onRequestGet(context) {
    const { request, env } = context;
    const pwd = new URL(request.url).searchParams.get('password') || '';
    if (!checkAdmin(env, pwd)) return json({ success: false, error: '密码错误' }, 401);
    if (!env.KEY_STORE && !env.ACCOUNT_DB) return json({ success: false, error: '服务未配置存储' }, 500);

    const items = (await keyList(env, 'apply:')).map(x => x.obj).filter(Boolean);
    items.sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
    return json({ success: true, items });
}

export async function onRequestPost(context) {
    const { request, env } = context;
    // body 只能读一次，先解析再鉴权
    const body = await request.json().catch(() => ({}));
    if (!checkAdmin(env, body.adminPassword)) {
        return json({ success: false, error: '密码错误' }, 401);
    }
    if (!env.KEY_STORE && !env.ACCOUNT_DB) return json({ success: false, error: '服务未配置存储' }, 500);

    const id = String(body.id || '').trim().toUpperCase();
    const action = body.action === 'reject' ? 'reject' : 'approve';
    if (!id) return json({ success: false, error: '缺少申请编号' }, 400);

    const a = await keyGet(env, `apply:${id}`);
    if (!a) return json({ success: false, error: '申请不存在' }, 404);
    if (a.status !== 'pending') return json({ success: false, error: '该申请已处理过' }, 400);

    const now = Date.now();
    a.processedAt = now;

    if (action === 'reject') {
        a.status = 'rejected';
        a.rejectReason = String(body.rejectReason || '暂未通过').slice(0, 100);
        await keyPut(env, `apply:${id}`, a);
        return json({ success: true, status: 'rejected' });
    }

    // 有效期：天数（0=永久），默认 30
    let days = 30;
    if (body.days !== undefined && body.days !== null && body.days !== '') {
        const p = parseInt(body.days);
        days = isNaN(p) ? 30 : Math.max(0, p);
    }
    const expireAt = days > 0 ? now + days * 86400000 : 0;

    if (a.type === 'new') {
        // 生成新码并直接绑定申请人设备（批准即激活，用户查码后激活秒过）
        let key = generateKey();
        // 极小概率撞码，重试几次
        for (let i = 0; i < 3; i++) {
            if (!(await keyGet(env, `key:${key}`))) break;
            key = generateKey();
        }
        const keyData = {
            key, activated: true, revoked: false,
            deviceId: a.deviceId, activatedAt: now, createdAt: now,
            expireAt, durationDays: days, fromApply: id,
            // 申请时填写的昵称直接作为该密钥的备注
            note: a.nickname || '', noteAt: a.nickname ? now : 0
        };
        await keyPut(env, `key:${key}`, keyData);
        a.status = 'approved';
        a.resultKey = key;
        a.days = days;
        a.expireAt = expireAt;
        await keyPut(env, `apply:${id}`, a);
        return json({ success: true, status: 'approved', type: 'new', key, days, expireAt });
    }

    // renew：对原密钥重设有效期（设备绑定不变）
    const kd = await keyGet(env, `key:${a.renewKey}`);
    if (!kd) return json({ success: false, error: '原密钥已不存在' }, 404);

    // 防重复续期：同一密钥已有其他续期申请通过且当前仍在有效期内，拒绝重复批准
    const allApps = (await keyList(env, 'apply:')).map(x => x.obj).filter(Boolean);
    const sameKeyApps = allApps.filter(x => x.type === 'renew' && x.id !== id &&
        String(x.renewKey || '').toUpperCase() === String(a.renewKey || '').toUpperCase());
    if (sameKeyApps.some(x => x.status === 'approved') && kd.expireAt && kd.expireAt > now) {
        return json({ success: false, error: '该密钥已由其他申请完成续期，请勿重复批准' }, 409);
    }

    kd.expireAt = expireAt;
    kd.durationDays = days;
    // 续期申请：原密钥没有备注时，用申请昵称补上（已有备注不覆盖）
    if (!kd.note && a.nickname) { kd.note = a.nickname; kd.noteAt = now; }
    await keyPut(env, `key:${a.renewKey}`, kd);
    a.status = 'approved';
    a.days = days;
    a.expireAt = expireAt;
    await keyPut(env, `apply:${id}`, a);

    // 同一密钥其他待审核的续期申请自动关闭，避免管理员再重复批准
    for (const other of sameKeyApps) {
        if (other.status === 'pending') {
            other.status = 'rejected';
            other.processedAt = now;
            other.rejectReason = '同一密钥已由其他申请完成续期，本条自动关闭';
            await keyPut(env, `apply:${other.id}`, other);
        }
    }
    return json({ success: true, status: 'approved', type: 'renew', key: a.renewKey, days, expireAt });
}

export async function onRequestOptions() {
    return new Response('', { status: 204, headers: CORS });
}
