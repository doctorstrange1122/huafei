// 密钥申请 API（用户端）
// POST /api/key/apply          body: { type: 'new'|'renew', renewKey?, nickname, note?, deviceId }
// 一码一设备：申请通过的新密钥直接绑定申请人 deviceId，不存在设备数量概念
// GET  /api/key/apply?id=AP-xxxx   用户凭申请编号查询审批状态；通过后直接拿到密钥/续期结果
//
// 存储（D1 key_data 表优先，KV KEY_STORE 镜像兜底）：apply:<id> → 申请记录。
// 流程：用户提交 → 管理后台（key-admin.html「申请审批」）批准/拒绝 → 用户凭编号查询拿结果。
// 批准（new）：生成新密钥并直接绑定申请人 deviceId —— 用户查到码后激活时「已激活+同设备」直接通过。
// 批准（renew）：对原密钥设置新有效期 —— 用户重输原码或点「我已续期，重新验证」即恢复。

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8'
};

function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), { status, headers: CORS });
}

function makeApplyId() {
    // AP-基36时间-4位随机：可复制、不可猜、唯一
    const t = Date.now().toString(36).toUpperCase();
    const r = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `AP-${t}-${r}`;
}

import { keyGet, keyPut, keyList } from './_store.js';

export async function onRequestPost(context) {
    const { request, env } = context;
    if (!env.KEY_STORE && !env.ACCOUNT_DB) return json({ success: false, error: '服务未配置存储' }, 500);

    try {
        const body = await request.json();
        const type = body.type === 'renew' ? 'renew' : 'new';
        const nickname = String(body.nickname || '').trim();
        const note = String(body.note || '').trim().slice(0, 200);
        const deviceId = String(body.deviceId || '').trim();
        const renewKey = String(body.renewKey || '').trim().toUpperCase();

        if (!nickname || nickname.length > 20) return json({ success: false, error: '请填写昵称（20 字以内）' }, 400);
        if (!deviceId || deviceId.length > 80) return json({ success: false, error: '参数不完整' }, 400);

        const apps = await keyList(env, 'apply:');
        const allApps = apps.map(x => x.obj).filter(Boolean);

        // 续期申请：原码必须真实存在
        if (type === 'renew') {
            if (!renewKey) return json({ success: false, error: '请填写要续期的密钥' }, 400);
            const kd = await keyGet(env, `key:${renewKey}`);
            if (!kd) return json({ success: false, error: '密钥不存在，请核对后重试' }, 400);
            if (kd.revoked) return json({ success: false, error: '该密钥已作废，无法续期' }, 400);

            // 同一密钥不允许重复提交续期：已有待审核的续期申请 → 返回该编号，前端直接带入查询
            const pendingRenew = allApps.find(x => x.type === 'renew' && x.status === 'pending' && String(x.renewKey || '').toUpperCase() === renewKey);
            if (pendingRenew) {
                return json({ success: false, error: `该密钥已有待审核的续期申请（编号 ${pendingRenew.id}），请勿重复提交`, existingId: pendingRenew.id }, 409);
            }
            // 已续期且仍在有效期内：不允许再次续期，避免反复刷新有效期
            if (kd.expireAt && kd.expireAt > Date.now()) {
                const renewed = allApps.some(x => x.type === 'renew' && x.status === 'approved' && String(x.renewKey || '').toUpperCase() === renewKey);
                if (renewed) {
                    return json({ success: false, error: '该密钥已续期并在有效期内，到期后再申请续期' }, 409);
                }
            }
        }

        // 限频：同一设备最多 2 条待审核申请，防刷
        const pendingOfDevice = allApps.filter(x => x.deviceId === deviceId && x.status === 'pending').length;
        if (pendingOfDevice >= 2) {
            return json({ success: false, error: '您已有待审核的申请，请等待处理后再提交' }, 429);
        }

        const id = makeApplyId();
        const record = {
            id, type, nickname, note, deviceId,
            renewKey: type === 'renew' ? renewKey : '',
            status: 'pending',
            createdAt: Date.now(),
            processedAt: 0, resultKey: '', days: 0, expireAt: 0, rejectReason: ''
        };
        await keyPut(env, `apply:${id}`, record);
        return json({ success: true, id });

    } catch (e) {
        return json({ success: false, error: e.message }, 500);
    }
}

export async function onRequestGet(context) {
    const { request, env } = context;
    if (!env.KEY_STORE && !env.ACCOUNT_DB) return json({ success: false, error: '服务未配置存储' }, 500);

    const id = (new URL(request.url).searchParams.get('id') || '').trim().toUpperCase();
    if (!id) return json({ success: false, error: '缺少申请编号' }, 400);

    const a = await keyGet(env, `apply:${id}`);
    if (!a) return json({ success: false, error: '申请编号不存在，请核对' }, 404);

    // 查询返回：状态 +（通过时的）结果。编号本身不可猜，无需再鉴权。
    const out = {
        success: true,
        id: a.id, type: a.type, nickname: a.nickname,
        status: a.status, createdAt: a.createdAt, processedAt: a.processedAt
    };
    if (a.status === 'approved') {
        out.days = a.days;
        out.expireAt = a.expireAt;
        if (a.type === 'new') {
            out.key = a.resultKey;               // 新码：查询即可拿码
        } else {
            out.key = a.renewKey;                // 续期：原码不变，提示重新验证
            out.renewed = true;
        }
    }
    if (a.status === 'rejected') out.rejectReason = a.rejectReason;
    return json(out);
}

export async function onRequestOptions() {
    return new Response('', { status: 204, headers: CORS });
}
