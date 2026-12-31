// 密钥/申请统一存储模块：D1 优先 + KV 镜像兜底（双写过渡期）
//
// D1 表 key_data（建在 ACCOUNT_DB）：
//   k          TEXT PRIMARY KEY   —— 与原 KV 键名完全同构（'key:DT-...' / 'apply:AP-...'）
//   payload    TEXT NOT NULL      —— 与原 KV 值完全相同的 JSON 字符串
//   updated_at INTEGER NOT NULL
//
// 写入：D1 主写 + KV 镜像（KV 失败不阻塞业务）。
// 读取：D1 优先，无行/异常时回退 KV —— 保证任何时刻可回滚到纯 KV。
// 列表：D1 一条 substr 前缀查询替代 KV.list + N 次 get（不用 LIKE，避免 _/% 通配符歧义）。

function db(env) {
    return env.ACCOUNT_DB || null;
}

export async function keyGet(env, k) {
    // D1 优先；命中即返回
    const d1 = db(env);
    if (d1) {
        try {
            const row = await d1.prepare('SELECT payload FROM key_data WHERE k = ?1').bind(k).first();
            if (row && row.payload) return JSON.parse(row.payload);
            // D1 无此行：回退 KV（兼容 D1 导入后、双写部署前新增的键）
        } catch (e) {
            console.warn('keyGet D1 failed, fallback KV:', k, e && e.message);
        }
    }
    const KV = env.KEY_STORE;
    if (KV) {
        try { return await KV.get(k, { type: 'json' }); } catch (_) {}
    }
    return null;
}

export async function keyPut(env, k, obj) {
    const payload = JSON.stringify(obj);
    const now = Date.now();
    let d1ok = false;
    const d1 = db(env);
    if (d1) {
        try {
            await d1.prepare(
                'INSERT INTO key_data (k, payload, updated_at) VALUES (?1, ?2, ?3) ' +
                'ON CONFLICT(k) DO UPDATE SET payload = ?2, updated_at = ?3'
            ).bind(k, payload, now).run();
            d1ok = true;
        } catch (e) {
            console.warn('keyPut D1 failed:', k, e && e.message);
        }
    }
    // KV 镜像（双写过渡期；D1 已成功时也写，保证可随时回滚）
    const KV = env.KEY_STORE;
    if (KV) {
        try { await KV.put(k, payload); } catch (e) {
            console.warn('keyPut KV mirror failed:', k, e && e.message);
        }
    }
    return d1ok;
}

// 返回 [{ k, obj }]；prefix 形如 'key:' / 'apply:'
export async function keyList(env, prefix) {
    const d1 = db(env);
    if (d1) {
        try {
            const { results } = await d1
                .prepare('SELECT k, payload FROM key_data WHERE substr(k, 1, ?2) = ?1')
                .bind(prefix, prefix.length).all();
            if (results) {
                const out = [];
                for (const r of results) {
                    try { out.push({ k: r.k, obj: JSON.parse(r.payload) }); } catch (_) {}
                }
                return out;
            }
        } catch (e) {
            console.warn('keyList D1 failed, fallback KV:', prefix, e && e.message);
        }
    }
    const KV = env.KEY_STORE;
    const out = [];
    if (KV) {
        try {
            const list = await KV.list({ prefix });
            for (const item of list.keys) {
                try {
                    const obj = await KV.get(item.name, { type: 'json' });
                    if (obj) out.push({ k: item.name, obj });
                } catch (_) {}
            }
        } catch (_) {}
    }
    return out;
}
