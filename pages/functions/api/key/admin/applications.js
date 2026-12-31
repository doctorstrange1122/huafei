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

// ---- 列表 ----
export async function onRequestGet(context) {
    const { request, env } = context;
    const KV = env.KEY_STORE;
    const pwd = new URL(request.url).searchParams.get('password') || '';
    if (!checkAdmin(env, pwd)) return json({ success: false, error: '密码错误' }, 401);
    if (!KV) return json({ success: false, error: '服务未配置存储' }, 500);

    const items = [];
    const list = await KV.list({ prefix: 'apply:' });
    for (const k of list.keys) {
        const a = await KV.get(k.name, { type: 'json' });
        if (a) items.push(a);
    }
    items.sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
    return json({ success: true, items });
}

export async function onRequestPost(context) {
    const { request, env } = context;
    const KV = env.KEY_STORE;
    if (!checkAdmin(env, (await request.json().catch(() => ({}))).adminPassword)) {
        return json({ success: false, error: '密码错误' }, 401);
    }
    const body = await request.json().catch(() => ({}));
    const pwdOk = checkAdmin(env, body.adminPassword);
    if (!pwdOk) return json({ success: false, error: '密码错误' }, 401);
    if (!KV) return json({ success: false, error: '服务未配置存储' }, 500);

    const id = String(body.id || '').trim().toUpperCase();
    const action = body.action === 'reject' ? 'reject' : 'approve';
    if (!id) return json({ success: false, error: '缺少申请编号' }, 400);

    const a = await KV.get(`apply:${id}`, { type: 'json' });
    if (!a) return json({ success: false, error: '申请不存在' }, 404);
    if (a.status !== 'pending') return json({ success: false, error: '该申请已处理过' }, 400);

    const now = Date.now();
    a.processedAt = now;

    if (action === 'reject') {
        a.status = 'rejected';
        a.rejectReason = String(body.rejectReason || '暂未通过').slice(0, 100);
        await KV.put(`apply:${id}`, JSON.stringify(a));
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
            if (!(await KV.get(`key:${key}`, { type: 'json' }))) break;
            key = generateKey();
        }
        const keyData = {
            key, activated: true, revoked: false,
            deviceId: a.deviceId, activatedAt: now, createdAt: now,
            expireAt, durationDays: days, fromApply: id
        };
        await KV.put(`key:${key}`, JSON.stringify(keyData));
        a.status = 'approved';
        a.resultKey = key;
        a.days = days;
        a.expireAt = expireAt;
        await KV.put(`apply:${id}`, JSON.stringify(a));
        return json({ success: true, status: 'approved', type: 'new', key, days, expireAt });
    }

    // renew：对原密钥重设有效期（设备绑定不变）
    const kd = await KV.get(`key:${a.renewKey}`, { type: 'json' });
    if (!kd) return json({ success: false, error: '原密钥已不存在' }, 404);
    kd.expireAt = expireAt;
    kd.durationDays = days;
    await KV.put(`key:${a.renewKey}`, JSON.stringify(kd));
    a.status = 'approved';
    a.days = days;
    a.expireAt = expireAt;
    await KV.put(`apply:${id}`, JSON.stringify(a));
    return json({ success: true, status: 'approved', type: 'renew', key: a.renewKey, days, expireAt });
}

export async function onRequestOptions() {
    return new Response('', { status: 204, headers: CORS });
}
