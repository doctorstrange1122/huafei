// 全局变量
        let currentQRCodeCanvas = null;
        let currentQRCodeWithTextCanvas = null;

        // ====== 每日按钮使用次数统计 ======
        const USAGE_KEY = 'btn_daily_usage';

        function getTodayStr() {
            const d = new Date();
            return d.getFullYear() + '-' + (d.getMonth()+1) + '-' + d.getDate();
        }

        function getUsageData() {
            try {
                const raw = localStorage.getItem(USAGE_KEY);
                if (!raw) return { date: getTodayStr(), counts: {} };
                const data = JSON.parse(raw);
                // 日期变化则重置
                if (data.date !== getTodayStr()) {
                    return { date: getTodayStr(), counts: {} };
                }
                return data;
            } catch (e) {
                return { date: getTodayStr(), counts: {} };
            }
        }

        function saveUsageData(data) {
            try {
                localStorage.setItem(USAGE_KEY, JSON.stringify(data));
            } catch (e) {}
        }

        function getUsageCount(btnKey) {
            const data = getUsageData();
            return data.counts[btnKey] || 0;
        }

        // 从按钮 onclick 的淘宝链接中抽取 sceneId+deliveryId，作为“同名活动”关联键。
        // 两个参数任一缺失则返回空串（该按钮不参与跨板块共享计数）。
        function getBtnSceneDeliveryKey(btn) {
            const onclick = btn.getAttribute('onclick') || '';
            // 注意：参数值必须截止到引号为止，否则 sceneId/deliveryId 在 URL 末尾时
            // 会连带吞掉 onclick 的 '5.7万', '5.7wan') 等后续参数串，导致同组按钮提取出的键不一致、无法关联
            const s = (onclick.match(/[?&]sceneId=([^&'"]+)/) || [])[1] || '';
            const d = (onclick.match(/[?&]deliveryId=([^&'"]+)/) || [])[1] || '';
            if (!s || !d) return '';
            return s + '|' + d;
        }

        // 根据 btnKey 找出所有“同活动”（sceneId+deliveryId 相同）的按钮 key，用于跨板块共享次数
        function getLinkedBtnKeys(btnKey) {
            const src = document.querySelector('.button-group button[data-btn-key="' + btnKey + '"]');
            if (!src) return [btnKey];
            const key = getBtnSceneDeliveryKey(src);
            if (!key) return [btnKey];
            const keys = [];
            document.querySelectorAll('.button-group button[data-btn-key]').forEach(function(b) {
                if (getBtnSceneDeliveryKey(b) === key) {
                    keys.push(b.getAttribute('data-btn-key'));
                }
            });
            return keys.length ? keys : [btnKey];
        }

        // 点击某按钮时，所有同活动（sceneId+deliveryId 相同）按钮次数一起 +1
        function incrementUsageCount(btnKey) {
            const linked = getLinkedBtnKeys(btnKey);
            const data = getUsageData();
            linked.forEach(function(k) {
                data.counts[k] = (data.counts[k] || 0) + 1;
            });
            saveUsageData(data);
            linked.forEach(function(k) {
                updateBadgeDisplay(k, data.counts[k]);
            });
        }

        function resetAllUsageCounts() {
            if (!confirm('确定要清空今日所有按钮的使用次数统计吗？')) {
                return;
            }
            const data = getUsageData();
            data.counts = {};
            saveUsageData(data);
            // 更新所有角标显示
            const buttons = document.querySelectorAll('.button-group button[data-btn-key]');
            buttons.forEach(function(btn) {
                const key = btn.getAttribute('data-btn-key');
                updateBadgeDisplay(key, 0);
            });
            // 同步到悬浮窗
            syncUsageToFloat();
        }

        // 同步使用次数到悬浮窗
        function syncUsageToFloat() {
            if (window.NativeBridge && window.NativeBridge.onUsageUpdate) {
                const usageData = getUsageData();
                window.NativeBridge.onUsageUpdate(JSON.stringify(usageData.counts));
            }
        }

        function updateBadgeDisplay(btnKey, count) {
            const btn = document.querySelector('.button-group button[data-btn-key="' + btnKey + '"]');
            if (!btn) return;
            const badge = btn.querySelector('.usage-badge');
            if (!badge) return;
            badge.textContent = count;
            if (count > 0) {
                badge.classList.remove('zero');
            } else {
                badge.classList.add('zero');
            }
        }

        // 给含"待测"标签的按钮加/去 testing class（灰色背景），替代老设备不支持的 :has() 选择器
        function markTestingButtons() {
            document.querySelectorAll('.button-group button').forEach(function(btn) {
                if (btn.querySelector('.status-badge.testing')) btn.classList.add('testing');
                else btn.classList.remove('testing');
            });
        }

        function initAllBadges() {
            markTestingButtons();
            const buttons = document.querySelectorAll('.button-group button[data-btn-key]');
            const data = getUsageData();
            let changed = false;
            // 同活动组取最大次数，统一显示并写回，避免切换后新旧数据不一致
            const groupMax = {};
            buttons.forEach(function(btn) {
                const key = getBtnSceneDeliveryKey(btn);
                if (!key) return;
                const bk = btn.getAttribute('data-btn-key');
                const c = data.counts[bk] || 0;
                if (!(key in groupMax) || c > groupMax[key]) groupMax[key] = c;
            });
            buttons.forEach(function(btn) {
                const bk = btn.getAttribute('data-btn-key');
                const key = getBtnSceneDeliveryKey(btn);
                if (key && (key in groupMax) && data.counts[bk] !== groupMax[key]) {
                    data.counts[bk] = groupMax[key];
                    changed = true;
                }
                updateBadgeDisplay(bk, getUsageCount(bk));
            });
            if (changed) saveUsageData(data);
        }

        // DOM 变化兜底（自设按钮等动态渲染路径）：自动维护 testing class
        (function(){
            var mo = new MutationObserver(function(){ markTestingButtons(); });
            function start(){
                if (document.body) mo.observe(document.body, { childList: true, subtree: true });
                else document.addEventListener('DOMContentLoaded', function(){ mo.observe(document.body, { childList: true, subtree: true }); markTestingButtons(); });
            }
            start();
            markTestingButtons();
        })();

        // ====== 自动跳转复选框状态记忆（localStorage 持久化，退出后台重新打开软件仍保持上次选择）======
        const AUTOJUMP_KEY = 'autojump_check_states';
        const AUTOJUMP_CHECKS = ['autoJumpCheck', 'autoJumpTmallCheck'];

        // 保存当前复选框状态到 localStorage
        function saveAutoJumpStates() {
            try {
                const states = {};
                AUTOJUMP_CHECKS.forEach(function(id) {
                    const el = document.getElementById(id);
                    states[id] = el ? el.checked : false;
                });
                localStorage.setItem(AUTOJUMP_KEY, JSON.stringify(states));
            } catch (e) {}
        }

        // 从 localStorage 恢复复选框状态（互斥：仅保留第一个被选中的，避免脏数据导致多选）
        function restoreAutoJumpStates() {
            try {
                const raw = localStorage.getItem(AUTOJUMP_KEY);
                if (!raw) return;
                const states = JSON.parse(raw);
                let anyChecked = false;
                AUTOJUMP_CHECKS.forEach(function(id) {
                    const el = document.getElementById(id);
                    if (el) {
                        if (states[id] && !anyChecked) {
                            el.checked = true;
                            anyChecked = true;
                        } else {
                            el.checked = false;
                        }
                    }
                });
            } catch (e) {}
        }

        // 两个自动跳转复选框互斥：最多选中一个，勾选新的时自动取消另一个，并记忆
        function setupAutoJumpCheckboxMutex() {
            AUTOJUMP_CHECKS.forEach(function(id) {
                const el = document.getElementById(id);
                if (!el) return;
                el.addEventListener('change', function() {
                    if (this.checked) {
                        AUTOJUMP_CHECKS.forEach(function(otherId) {
                            if (otherId !== id) {
                                const other = document.getElementById(otherId);
                                if (other) other.checked = false;
                            }
                        });
                    }
                    saveAutoJumpStates();
                });
            });
        }

        // 是否自动跳转淘宝（读取复选框状态）
        function getAutoJumpEnabled() {
            const el = document.getElementById('autoJumpCheck');
            return el ? el.checked : false;
        }

        // 是否自动跳转天猫（读取复选框状态）
        function getAutoJumpTmallEnabled() {
            const el = document.getElementById('autoJumpTmallCheck');
            return el ? el.checked : false;
        }

        // 零点自动刷新角标：后台运行跨天后自动清零
        var _badgeCurrentDate = getTodayStr();
        function checkAndRefreshBadges() {
            var today = getTodayStr();
            if (today !== _badgeCurrentDate) {
                _badgeCurrentDate = today;
                initAllBadges();
                // APK 环境下同步通知悬浮窗更新角标
                if (typeof NativeBridge !== 'undefined' && NativeBridge.onUsageUpdate) {
                    try { NativeBridge.onUsageUpdate('{}'); } catch(e) {}
                }
            }
        }
        // 每分钟检查一次日期变化
        setInterval(checkAndRefreshBadges, 60000);
        // 页面从后台切回前台时也检查一次
        document.addEventListener('visibilitychange', function() {
            if (!document.hidden) checkAndRefreshBadges();
        });

        // 页面加载时初始化角标和复选框互斥
        function initPageFeatures() {
            initAllBadges();
            restoreAutoJumpStates();
            setupAutoJumpCheckboxMutex();
            renderCommonIdList();
            // 转码区默认展开（不参与互斥，可手动关闭）
            setFoldState('foldSecZhuanma', true);
            if (typeof scheduleFitButtonFonts === 'function') {
                scheduleFitButtonFonts();
                setTimeout(scheduleFitButtonFonts, 120);
            }
        }
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initPageFeatures);
        } else {
            initPageFeatures();
        }

        // 清空输入框功能
        function clearInput() {
            document.getElementById('productLink').value = '';
            document.getElementById('customText').value = '';
        }

        // ====== 常用 id 功能 ======
        const COMMON_IDS_KEY = 'common_ids';
        const COMMON_IDS_MAX = 50;

        function getCommonIds() {
            try {
                const raw = localStorage.getItem(COMMON_IDS_KEY);
                if (raw) {
                    const list = JSON.parse(raw);
                    if (Array.isArray(list)) return list;
                }
            } catch (e) {}
            return [];
        }

        function setCommonIds(list) {
            try {
                localStorage.setItem(COMMON_IDS_KEY, JSON.stringify(list));
            } catch (e) {}
            if (typeof scheduleSync === 'function') scheduleSync();
        }

        function renderCommonIdList() {
            const list = getCommonIds();
            const container = document.getElementById('commonIdList');
            if (!container) return;
            if (list.length === 0) {
                container.innerHTML = '<div class="common-id-empty">暂无常用 id</div>';
                return;
            }
            container.innerHTML = list.map(function(item, index) {
                const rawId = String(item.id || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const text = String(item.customText || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const ids = rawId.split(',').map(function(s) { return s.trim(); }).filter(Boolean);
                const idsHtml = ids.map(function(id) {
                    return '<span class="common-id-item-id">' + id + '</span>';
                }).join('');
                return '<div class="common-id-item" onclick="fillFromCommonId(' + index + ')">' +
                    '<div class="common-id-ids">' + idsHtml + '</div>' +
                    '<div class="common-id-meta">' +
                        (text ? '<span class="common-id-item-text">' + text + '</span>' : '') +
                        '<button type="button" class="common-id-delete" onclick="deleteCommonId(event, ' + index + ')" title="删除">🗑</button>' +
                    '</div>' +
                '</div>';
            }).join('');
        }

        function toggleCommonIdList() {
            const list = document.getElementById('commonIdList');
            if (!list) return;
            const isHidden = list.style.display === 'none';
            if (isHidden) {
                renderCommonIdList();
                list.style.display = 'block';
                document.getElementById('commonIdDisplay').classList.add('active');
            } else {
                closeCommonIdList();
            }
        }

        function closeCommonIdList() {
            const list = document.getElementById('commonIdList');
            if (list) list.style.display = 'none';
            const display = document.getElementById('commonIdDisplay');
            if (display) display.classList.remove('active');
        }

        function fillFromCommonId(index) {
            const list = getCommonIds();
            const item = list[index];
            if (!item) return;
            document.getElementById('productLink').value = item.id || '';
            document.getElementById('customText').value = item.customText || '';
            const placeholder = document.getElementById('commonIdPlaceholder');
            if (placeholder) {
                placeholder.textContent = '已填入';
                placeholder.classList.remove('common-id-placeholder');
                clearTimeout(commonIdRestoreTimer);
                commonIdRestoreTimer = setTimeout(function() {
                    placeholder.textContent = '常用id点击自动填入';
                    placeholder.classList.add('common-id-placeholder');
                }, 3000);
            }
            closeCommonIdList();
        }

        function clearCommonIdSelection() {
            clearTimeout(commonIdRestoreTimer);
            const placeholder = document.getElementById('commonIdPlaceholder');
            if (placeholder) {
                placeholder.textContent = '常用id点击自动填入';
                placeholder.classList.add('common-id-placeholder');
            }
        }

        function addCurrentToCommonIds() {
            let productId = window._lastGeneratedProductId || '';
            if (!productId) {
                productId = document.getElementById('productLink').value.trim();
            }
            if (!productId) {
                showToast('没有可保存的商品 id');
                return;
            }
            const customText = document.getElementById('customText').value.trim();
            if (!customText) {
                pendingCommonIds = productId;
                openCustomTextModal();
                return;
            }
            doAddCommonIds(productId, customText);
        }

        let pendingCommonIds = null;
        let commonIdRestoreTimer = null;

        function openCustomTextModal() {
            const modal = document.getElementById('customTextModal');
            const input = document.getElementById('customTextModalInput');
            if (!modal || !input) return;
            input.value = '';
            modal.style.display = 'flex';
            modal.classList.add('active');
            setTimeout(function() { input.focus(); }, 50);
        }

        function closeCustomTextModal() {
            const modal = document.getElementById('customTextModal');
            if (modal) {
                modal.classList.remove('active');
                modal.style.display = 'none';
            }
            pendingCommonIds = null;
        }

        function confirmCustomTextModal() {
            const input = document.getElementById('customTextModalInput');
            const text = input ? input.value.trim() : '';
            const ids = pendingCommonIds;
            closeCustomTextModal();
            if (ids) {
                doAddCommonIds(ids, text);
            }
        }

        function doAddCommonIds(ids, customText) {
            const rawId = String(ids || '').trim();
            if (!rawId) return;
            let list = getCommonIds();
            // 多 id 作为一条整体保存（不再按逗号拆分）；同 id + 同 customText 视为重复，移除旧项后插到头部
            list = list.filter(function(item) {
                return !(item.id === rawId && item.customText === customText);
            });
            list.unshift({ id: rawId, customText: customText, createdAt: Date.now() });
            if (list.length > COMMON_IDS_MAX) {
                list = list.slice(0, COMMON_IDS_MAX);
            }
            setCommonIds(list);
            renderCommonIdList();
            showToast('已保存到常用 id');
        }

        function deleteCommonId(event, index) {
            if (event) event.stopPropagation();
            const list = getCommonIds();
            if (index < 0 || index >= list.length) return;
            list.splice(index, 1);
            setCommonIds(list);
            renderCommonIdList();
        }

        // 点击页面其他区域收起常用 id 下拉
        document.addEventListener('click', function(event) {
            const section = document.querySelector('.common-id-section');
            if (!section) return;
            if (!section.contains(event.target)) {
                closeCommonIdList();
            }
        });

        // 粘贴剪贴板内容到输入框
        // APK 环境优先走原生剪贴板桥接（1.1.2 起原生实现已完整恢复，与原版一致：
        // 一键读取剪贴板并回填输入框，自动触发解析）。浏览器环境走网页剪贴板 API。
        function pasteFromClipboard() {
            var input = document.getElementById('productLink');
            if (!input) return;
            function notify(msg) {
                try { if (typeof showToast === 'function') showToast(msg, 3000); else alert(msg); } catch (e) {}
            }
            function applyText(text) {
                if (text && String(text).trim()) {
                    input.value = String(text).trim();
                    try { input.dispatchEvent(new Event('input')); } catch (e) {}
                } else {
                    notify('剪贴板为空');
                }
            }
            function manualPaste() {
                try { input.focus(); } catch (e) {}
                try {
                    if (document.execCommand('paste')) {
                        input.dispatchEvent(new Event('input'));
                        return;
                    }
                } catch (e) {}
                notify('请长按输入框选择「粘贴」');
            }
            // 原生一键粘贴：与旧版行为完全一致
            try {
                if (typeof NativeBridge !== 'undefined' && NativeBridge.readClipboard) {
                    NativeBridge.readClipboard();
                    return;
                }
            } catch (e) {}
            try {
                if (navigator.clipboard && navigator.clipboard.readText) {
                    navigator.clipboard.readText().then(applyText).catch(manualPaste);
                    return;
                }
            } catch (e) {}
            manualPaste();
        }

        // ====== 扫码功能（APK用原生拍照，浏览器用html5-qrcode浮窗） ======
        const isInApp = typeof NativeBridge !== 'undefined' && NativeBridge.startNativeScan;
        let html5QrCode = null;

        // ====== 悬浮窗控制 ======
        function toggleFloating() {
            if (isInApp && NativeBridge.toggleFloatingWindow) {
                NativeBridge.toggleFloatingWindow();
                setTimeout(updateFloatingBtnState, 500);
            } else {
                alert('悬浮窗功能仅在悬浮窗版APP中可用');
            }
        }

        function setFloatingOpacity(val) {
            document.getElementById('floatOpacityValue').textContent = val + '%';
            if (isInApp && NativeBridge.setFloatingOpacity) {
                NativeBridge.setFloatingOpacity(parseInt(val));
            }
        }

        function updateFloatingBtnState() {
            var btn = document.getElementById('floatingBtn');
            if (!btn) return;
            if (isInApp && NativeBridge.isFloatingServiceActive && NativeBridge.isFloatingServiceActive()) {
                btn.textContent = '🔘 关闭悬浮窗';
                btn.classList.add('active');
            } else {
                btn.textContent = '🔘 打开悬浮窗';
                btn.classList.remove('active');
            }
        }
        setTimeout(updateFloatingBtnState, 2000);

        async function startScan() {
            // APK 环境：调用系统相机拍照扫码（静态，不卡顿）
            if (isInApp) {
                window.onScanResult = function(result) {
                    if (result === 'CANCEL') return;
                    if (result === 'ERROR') {
                        alert('扫码解析失败，请重试或手动粘贴淘口令');
                    } else if (result === 'NOT_FOUND') {
                        alert('未识别到内容，请重新拍照');
                    } else {
                        document.getElementById('productLink').value = result;
                    }
                };

                // APK 接收外部分享的文本（如从淘宝分享直达），只填入不自动生成
                window.setInputAndGenerate = function(text) {
                    document.getElementById('productLink').value = text;
                };
                NativeBridge.startNativeScan();
                return;
            }

            // 浏览器环境：html5-qrcode 浮窗弹窗扫码
            const modal = document.getElementById('scanModal');
            modal.classList.add('active');

            try { await ensureHtml5Qrcode(); } catch (e) { alert('扫码组件加载失败，请检查网络后重试'); return; }

            if (!html5QrCode) {
                html5QrCode = new Html5Qrcode('scanViewport');
            }

            try {
                await html5QrCode.start(
                    { facingMode: 'environment' },
                    {
                        fps: 10,
                        qrbox: { width: 220, height: 220 },
                        aspectRatio: 1.0,
                        disableFlip: false
                    },
                    (decodedText) => {
                        document.getElementById('productLink').value = decodedText;
                        stopScan();
                    },
                    () => {}
                );

                setTimeout(() => tryApplyFocus(), 500);
            } catch (err) {
                console.error('扫码启动失败:', err);
                var camMsg = '无法打开相机，请检查相机权限。也可以手动粘贴淘口令。';
                if (_isIOSDevice()) camMsg = '无法打开相机：请在 iPhone「设置」中允许当前浏览器访问相机（Safari：设置 → Safari 浏览器 → 相机），也可以直接手动粘贴淘口令。';
                alert(camMsg);
                stopScan();
            }
        }

        function tryApplyFocus() {
            try {
                const video = document.querySelector('#scanViewport video');
                if (!video || !video.srcObject) return;
                const track = video.srcObject.getVideoTracks()[0];
                if (!track) return;
                const caps = track.getCapabilities ? track.getCapabilities() : {};
                const modes = ['continuous', 'manual', 'single-shot', 'auto'];
                const mode = modes.find(m => caps.focusMode && caps.focusMode.includes(m));
                if (mode) {
                    track.applyConstraints({ advanced: [{ focusMode: mode }] }).catch(() => {});
                }
            } catch (e) {}
        }

        async function stopScan() {
            document.getElementById('scanModal').classList.remove('active');
            if (html5QrCode && html5QrCode.isScanning) {
                try { await html5QrCode.stop(); } catch (e) {}
            }
        }
        // ====== 扫码功能结束 ======

        // 自建 CORS 代理
        const PROXY_URL = 'https://app.flshop.cn/api/proxy';

        // 从分享文本中提取短链
        function extractShortUrl(text) {
            // 仅提取合法 URL 字符，避免 tk 参数后混入空格、-、#、> 等杂质
            const m = text.match(/https?:\/\/[a-zA-Z0-9\-._~:\/\/?&=%+]+/);
            return m ? m[0] : null;
        }

        // 通过自建代理请求 URL，返回响应文本
        async function fetchWithProxy(targetUrl, timeoutMs = 15000) {
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
                const resp = await fetch(`${PROXY_URL}?url=${encodeURIComponent(targetUrl)}`, { signal: controller.signal });
                clearTimeout(timeoutId);
                if (!resp.ok) throw new Error('bad status');
                const data = await resp.json();
                // 兼容旧版代理（直接返回 body 字符串）与新版（返回 {url,body,ids}）
                const isObj = data && typeof data === 'object';
                return {
                    body: isObj ? (data.body || '') : (data || ''),
                    url: isObj ? (data.url || '') : '',
                    ids: isObj && Array.isArray(data.ids) ? data.ids : []
                };
            } catch (e) {
                console.error('代理请求失败:', e);
                return null;
            }
        }

        // 从 URL 中提取商品ID（零网络，毫秒级）
        function extractItemIdFromUrl(url) {
            // 优先匹配 itemIds=（支持逗号分隔的多个id）
            const itemIdsMatch = url.match(/[?&]itemIds=([^&\s]+)/);
            if (itemIdsMatch) {
                const ids = itemIdsMatch[1].split(',').filter(function(s) {
                    return /^\d{7,}$/.test(s.trim());
                }).join(',');
                if (ids) return ids;
            }
            // 淘宝分享落地页新格式：pages-fast.m.taobao.com 的 var url 里用
            // shareDetailItemId= 携带商品id（2026-10 发现，老格式 itemIds= 并存）
            const shareIdMatch = url.match(/[?&]shareDetailItemId=(\d{7,})/);
            if (shareIdMatch) return shareIdMatch[1];
            // itemId=（单数，query 形式）：2026-10-17 新变体，m.tb.cn/h.jcrMiTk 落地页 var url 为
            // .../tbms-limited-grad/detail?...&itemId=894516091577&...&skuId=5924516584641...
            // 注意：只写 id= 匹配不到它（id= 前是字母 m）；切勿把 skuId= 当商品id
            const itemIdMatch = url.match(/[?&]itemId=(\d{7,})/);
            if (itemIdMatch) return itemIdMatch[1];
            // 按最常见的格式优先匹配（id= 至少7位数字避免匹配短值如 YES）
            const m = url.match(/[?&]id=(\d{7,})/)          // id= 后至少7位数字
                || url.match(/topIds=(\d+)/)                 // 淘宝分享页的 topIds 参数
                || url.match(/\/i(\d+)\.htm/)
                || url.match(/\/(\d+)\.html?/);
            return m ? m[1] : null;
        }

        // 通过短链直接跟随重定向获取最终URL（快路径，不走代理）
        async function resolveShortUrl(shortUrl, timeoutMs = 9000) {
            // 两种方法并行，谁先成功返回用谁
            try {
                return await Promise.any([
                    // 方法1：标准 fetch + redirect follow + body 提取
                    (async () => {
                        const controller = new AbortController();
                        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
                        const resp = await fetch(shortUrl, {
                            redirect: 'follow',
                            signal: controller.signal,
                        });
                        clearTimeout(timeoutId);
                        if (resp.url && resp.url !== shortUrl) return resp.url;
                        const body = await resp.text();
                        if (body && body.length > 200) {
                            const urlMatch = body.match(/var\s+url\s*=\s*'([^']+)'/);
                            if (urlMatch) return urlMatch[1];
                            const topMatch = body.match(/topIds=(\d+)/);
                            if (topMatch) return 'https://item.taobao.com/item.htm?id=' + topMatch[1];
                        }
                        throw new Error('no redirect or body match');
                    })(),
                    // 方法2：XMLHttpRequest HEAD
                    new Promise((resolve, reject) => {
                        const xhr = new XMLHttpRequest();
                        xhr.timeout = 5000;
                        xhr.onreadystatechange = function() {
                            if (xhr.readyState === 4) {
                                if (xhr.responseURL && xhr.responseURL !== shortUrl) {
                                    resolve(xhr.responseURL);
                                } else {
                                    reject(new Error('xhr no redirect'));
                                }
                            }
                        };
                        xhr.onerror = () => reject(new Error('xhr error'));
                        xhr.ontimeout = () => reject(new Error('xhr timeout'));
                        xhr.open('HEAD', shortUrl, true);
                        xhr.send();
                    }),
                ]);
            } catch (e) {
                return null;
            }
        }

        // 服务端解析（方案A主路径）：把"展开淘宝短链+抽id"放到后端，4.2/低端设备不再自己追 e.tb.cn 重定向链，最稳最快
        // 接口：https://app.flshop.cn/api/resolve?url=<分享文本或链接>（跨域简单GET，无需预检）
        const RESOLVE_API = 'https://app.flshop.cn/api/resolve';
        async function resolveViaServer(inputText, timeoutMs = 15000) {
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
                const resp = await fetch(`${RESOLVE_API}?url=${encodeURIComponent(inputText)}`, { signal: controller.signal });
                clearTimeout(timeoutId);
                if (!resp.ok) return null;
                const data = await resp.json();
                if (data && data.ok && Array.isArray(data.ids) && data.ids.length) return data.ids.join(',');
                return null;
            } catch (e) {
                console.warn('服务端解析失败，回退本地解析:', e.message);
                return null;
            }
        }

        // 通过淘口令/分享文本解析获取商品ID（异步，需请求网络）
        const _parseCache = new Map();
        async function parseItemIdFromShareText(text) {
            // 解析结果缓存：成功的解析结果按输入文本缓存，重复粘贴同一淘口令/链接瞬时返回
            const _cacheKey = (text || '').trim();
            if (_parseCache.has(_cacheKey)) return _parseCache.get(_cacheKey);
            // 0. 极速路径：输入本身包含商品链接，直接本地提取（零网络）
            const directId = extractItemIdFromUrl(text);
            if (directId) { _parseCache.set(_cacheKey, directId); return directId; }

            // 1. 提取短链
            let shortUrl = extractShortUrl(text);
            if (!shortUrl) {
                const token = text.replace(/[^\w]/g, '');
                if (!token) return null;
                shortUrl = `https://m.tb.cn/h.${token}`;
            }
            console.log('解析短链:', shortUrl);

            // 2. 服务端解析（主路径）与本地/代理兜底并行竞速，谁先成功用谁
            //    - 服务端 /api/resolve 把"展开淘宝短链+抽id"放到后端，4.2等低端设备不再自己追 e.tb.cn 重定向链，最稳最快
            //    - 本地跟随重定向、CORS 代理作为兜底，任一路成功即返回
            // 竞速总预算：不再死等最慢的一路（原实现 Promise.any 要等三路全失败，固定耗掉 15s）
            const L1_BUDGET = 12000;
            const L2_TIMEOUT = 15000;   // 兜底单路超时（服务端与代理【并行】同时跑）
            let budgetTimer = null;
            const budgetExceeded = new Promise(function(_, reject){
                budgetTimer = setTimeout(function(){
                    reject(new Error('L1 竞速预算 ' + L1_BUDGET + 'ms 用尽'));
                }, L1_BUDGET + 500);
            });
            function clearBudget(){ if (budgetTimer) { clearTimeout(budgetTimer); budgetTimer = null; } }
            // 纯淘口令（文本里没有链接）→ 只走服务端淘口令解析，不再拼假短链。
            // 原逻辑会把口令码拼成 https://m.tb.cn/h.<token> 去追重定向，可能撞上真实短链而抽出无关商品 id；
            // 服务端 /api/resolve 已内置折淘客淘口令解析，这条路径更快也更准。
            if (!/https?:\/\//i.test(text) && (
                    /[￥¥][^￥¥\s]{6,}[￥¥]/.test(text) ||
                    /\bCZ[0-9A-Za-z]{2,}\s*[0-9A-Za-z]{6,}\s*\//.test(text) ||
                    /[₤₳₴]\s*[0-9A-Za-z]{8,}\s*[₤₳₴]/.test(text))) {
                try {
                    const tklId = await resolveViaServer(text, L1_BUDGET);
                    if (tklId) { clearBudget(); _parseCache.set(_cacheKey, tklId); return tklId; }
                } catch (e) { /* 解析失败则继续走下面的三路竞速 */ }
            }
            try {
                const id = await Promise.race([ Promise.any([
                    // 主路径：服务端解析
                    (async () => {
                        const serverId = await resolveViaServer(text, L1_BUDGET);
                        if (!serverId) throw new Error('server no id');
                        return serverId;
                    })(),
                    // 兜底1：浏览器直接跟随重定向
                    (async () => {
                        const resolvedUrl = await resolveShortUrl(shortUrl);
                        console.log('重定向结果:', resolvedUrl);
                        if (!resolvedUrl) throw new Error('resolve failed');
                        const id = extractItemIdFromUrl(resolvedUrl);
                        if (!id) throw new Error('no id in resolved url');
                        return id;
                    })(),
                    // 慢路径：CORS 代理解析（代理已内置自动UA轮换+重定向跟随+服务端抽id）
                    (async () => {
                        const res = await fetchWithProxy(shortUrl, L1_BUDGET);
                        if (!res) throw new Error('proxy failed');
                        console.log('代理返回: finalUrl=', res.url, '| ids=', res.ids, '| body长度=', res.body ? res.body.length : 0);
                        // 1) 优先用代理服务端已抽好的商品id（最稳，不依赖 body 正则）
                        if (res.ids && res.ids.length) return res.ids[0];
                        // 2) 其次用跟随重定向后的最终地址抽 id（淘宝短链多为JS跳转，finalUrl 常含真实商品页）
                        if (res.url) {
                            const id = extractItemIdFromUrl(res.url);
                            if (id) return id;
                        }
                        // 3) 兜底：从 HTML body 抠（var url / topIds / itemIds / id=）
                        const body = res.body || '';
                        const urlMatch = body.match(/var\s+url\s*=\s*'([^']+)'/);
                        if (urlMatch) {
                            const id = extractItemIdFromUrl(urlMatch[1]);
                            if (id) return id;
                        }
                        const m = body.match(/topIds=(\d+)/) || body.match(/itemIds=(\d+)/) || body.match(/[?&]id=(\d{7,})/);
                        if (m) return m[1];
                        throw new Error('no id in proxy body');
                    })(),
                ]), budgetExceeded ]);
                clearBudget();
                if (id) _parseCache.set(_cacheKey, id);
                return id;
            } catch (e) {
                clearBudget();
                // 竞速预算内未命中：服务端与代理改为【并行】各跑 L2_TIMEOUT，谁先成功用谁
                // （原实现为串行 22s + 22s = 44s，最坏总耗时 59s；并行后最坏降到约 27s）
                console.warn('竞速解析未命中（' + (e && e.message) + '），进入并行兜底');
                try {
                    const id = await Promise.any([
                        (async () => {
                            const serverId = await resolveViaServer(text, L2_TIMEOUT);
                            if (!serverId) throw new Error('server no id');
                            return serverId;
                        })(),
                        (async () => {
                            const res = await fetchWithProxy(shortUrl, L2_TIMEOUT);
                            if (!res) throw new Error('proxy failed');
                            if (res.ids && res.ids.length) return res.ids[0];
                            if (res.url) { const id = extractItemIdFromUrl(res.url); if (id) return id; }
                            const body = res.body || '';
                            const urlMatch = body.match(/var\s+url\s*=\s*'([^']+)'/);
                            if (urlMatch) { const id = extractItemIdFromUrl(urlMatch[1]); if (id) return id; }
                            const m = body.match(/topIds=(\d+)/) || body.match(/itemIds=(\d+)/) || body.match(/[?&]id=(\d{7,})/);
                            if (m) return m[1];
                            throw new Error('no id in proxy body');
                        })(),
                    ]);
                    if (id) { _parseCache.set(_cacheKey, id); return id; }
                } catch (e2) { console.error('并行兜底也失败:', e2 && e2.message); }
                console.error('所有解析路径均失败');
                return null;
            }
        }

        // 从商品链接中提取商品ID的函数（保留原逻辑，作为兜底）
        // 判断输入是否为“直接商品id”模式：纯数字串 / id=xxx / (id1,id2,...) 等
        function isDirectIdInput(text) {
            if (!text) return false;
            const t = text.trim();
            const cleaned = t.replace(/itemIds\s*=\s*/gi, '')
                             .replace(/\bid\s*=\s*/gi, '')
                             .replace(/[（）()]/g, '')
                             .replace(/[¥￥&\s]/g, '');
            // 含分隔符（逗号/分号/顿号/空格）时，要求每个片段均为纯数字
            if (/[,\s;；、]/.test(cleaned)) {
                const parts = cleaned.split(/[,\s;；、]+/).filter(Boolean);
                return parts.length > 0 && parts.every(p => /^\d{7,}$/.test(p));
            }
            // 单一长数字串（≥7位）视为直接id
            return /^\d{7,}$/.test(cleaned);
        }

        // 从“直接商品id”输入中提取全部商品id（支持多id，逗号/括号/空白分隔，自动去重）
        function extractAllProductIds(text) {
            if (!text) return [];
            let t = text.trim();
            // 去掉括号
            t = t.replace(/[（）()]/g, ' ');
            // 去掉 "id=" / "itemIds=" 前缀（保留后续数字串）
            t = t.replace(/\bid\s*=\s*/gi, ' ');
            t = t.replace(/\bitemIds\s*=\s*/gi, ' ');
            // 提取所有 ≥7 位连续数字
            const ids = (t.match(/\d{7,}/g) || []);
            const seen = new Set();
            const result = [];
            for (const id of ids) {
                if (!seen.has(id)) { seen.add(id); result.push(id); }
            }
            return result;
        }

        function extractProductId(productLink) {
            let productId = '';

            // 方法1：匹配 itemIds= 参数（支持逗号分隔的多个id）
            const itemIdsMatch = productLink.match(/itemIds=([^&\s]+)/);
            if (itemIdsMatch) {
                productId = itemIdsMatch[1];
                return productId;
            }
            // 方法2：匹配 id= 参数
            const idMatch = productLink.match(/id=(\d+)/);
            if (idMatch) {
                productId = idMatch[1];
                return productId;
            }

            // 方法3：匹配 /i数字.htm 格式
            const iMatch = productLink.match(/\/i(\d+)\.htm/);
            if (iMatch) {
                productId = iMatch[1];
                return productId;
            }
            // 如果以上方法都没有匹配到，尝试从URL中提取数字ID
            const numberMatch = productLink.match(/\/(\d+)\.html?/);
            if (numberMatch) {
                productId = numberMatch[1];
                return productId;
            }

            return null;
        }

        // Toast 提示
        function showToast(message, duration) {
            duration = duration || 2000;
            let toast = document.querySelector('.toast');
            if (!toast) {
                toast = document.createElement('div');
                toast.className = 'toast';
                document.body.appendChild(toast);
            }
            toast.textContent = message;
            toast.classList.add('show');
            clearTimeout(toast._timer);
            toast._timer = setTimeout(function() {
                toast.classList.remove('show');
            }, duration);
        }

        // 复制文本到剪贴板（兼容iOS Safari + Android WebView）
        function copyToClipboard(text) {
            // APK 环境：使用原生剪贴板（不受 file:// 协议限制）
            if (isInApp && NativeBridge.copyToClipboard) {
                NativeBridge.copyToClipboard(text);
                showToast('已复制');
                return;
            }

            // 浏览器环境：优先 Clipboard API；不可用或被拒时退回 execCommand 复制
            function afterFallback() {
                if (_copyFallback(text)) showToast('已复制');
                else showToast('复制失败，请长按手动复制', 3000);
            }
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(() => {
                    showToast('已复制');
                }).catch(afterFallback);
            } else {
                afterFallback();
            }
        }

        // 复制结果区展示的商品ID
        function copyProductId() {
            const id = window._lastGeneratedProductId;
            if (id) copyToClipboard(id);
        }

        // iOS Safari 兼容的复制方案
        function _copyFallback(text) {
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.position = 'fixed';
            textarea.style.top = '0';
            textarea.style.left = '0';
            textarea.style.width = '1px';
            textarea.style.height = '1px';
            textarea.style.opacity = '0';
            textarea.setAttribute('readonly', '');
            document.body.appendChild(textarea);

            // iOS 需要创建 Range 选区
            const range = document.createRange();
            range.selectNodeContents(textarea);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            textarea.setSelectionRange(0, text.length);

            var copied = false;
            try {
                copied = document.execCommand('copy');
            } catch (e) {
                console.error('复制失败:', e);
            }

            selection.removeAllRanges();
            document.body.removeChild(textarea);
            return copied;
        }

        // ====== iOS 浏览器保存图片 ======
        // iOS Safari 不支持 <a download> 把 dataURL 直接存进相册：优先调起系统分享（可「存储图像」到相册或「存储到文件」），
        // 老版本再退化为打开大图预览，提示用户长按图片保存到相册。
        function _iosDataUrlToFile(dataUrl, filename) {
            var parts = String(dataUrl).split(',');
            var mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
            var bin = atob(parts[1] || '');
            var u8 = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
            return new File([u8], filename, { type: mime });
        }
        function _iosPreviewForSave(dataUrl, tipText) {
            var lb = document.getElementById('qrLightbox');
            var img = document.getElementById('qrLightboxImg');
            var btn = document.getElementById('lbSaveBtn');
            if (!lb || !img) return;
            _previewPicSrc = ''; // 标记为 QR 预览，点按钮只提示长按
            img.alt = '二维码图片';
            img.src = dataUrl;
            if (btn) btn.textContent = '长按图片保存到相册';
            lb.classList.add('show-save');
            lb.classList.add('open');
            if (tipText) showToast(tipText, 3000);
        }
        function _iosShareOrPreview(dataUrl, filename) {
            try {
                if (navigator.canShare && typeof File === 'function') {
                    var file = _iosDataUrlToFile(dataUrl, filename);
                    if (navigator.canShare({ files: [file] })) {
                        navigator.share({ files: [file], title: filename }).then(function () {
                            showToast('请在系统面板选择「存储图像」或「存储到文件」', 2500);
                        }).catch(function (err) {
                            if (err && err.name === 'AbortError') return;
                            _iosPreviewForSave(dataUrl, '请长按图片，选择「存储到照片」');
                        });
                        return;
                    }
                }
            } catch (e) {}
            _iosPreviewForSave(dataUrl, '请长按图片，选择「存储到照片」');
        }

        // 下载图片函数（修复版）
        function downloadQRCode() {
            if (!currentQRCodeCanvas) {
                alert('请先生成图片');
                return;
            }
            var dataUrl = currentQRCodeCanvas.toDataURL('image/png');
            if (_isIOSDevice()) { _iosShareOrPreview(dataUrl, 'qrcode.png'); return; }

            try {
                const link = document.createElement('a');
                link.href = dataUrl;
                link.download = 'qrcode.png';
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                alert('图片已下载，请在手机「文件管理 → Download」文件夹中查看。若图库未显示，请将图片移动到 DCIM 文件夹。');
            } catch (error) {
                console.error('下载失败:', error);
                alert('下载失败，请长按图片选择「保存到相册」');
            }
        }

        // 下载带文字图片函数（修复版）
        function downloadQRCodeWithText() {
            if (!currentQRCodeWithTextCanvas) {
                alert('请先生成带文字图片');
                return;
            }
            var dataUrl = currentQRCodeWithTextCanvas.toDataURL('image/png');
            if (_isIOSDevice()) { _iosShareOrPreview(dataUrl, 'qrcode_with_text.png'); return; }

            try {
                const link = document.createElement('a');
                link.href = dataUrl;
                link.download = 'qrcode_with_text.png';
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                alert('图片已下载，请在手机「文件管理 → Download」文件夹中查看。若图库未显示，请将图片移动到 DCIM 文件夹。');
            } catch (error) {
                console.error('下载失败:', error);
                alert('下载失败，请长按图片选择「保存到相册」');
            }
        }

        // ====== iOS 适配（2026-10 修复：苹果设备结果区按钮/自动跳转复选框无法唤起淘宝）=====
        // 根因：Safari 中隐藏 iframe 加载自定义 scheme（tbopen://）会被静默忽略，无法唤起 App，
        // 必须用 window.location.href；且 Safari 禁止"无用户手势"的 scheme 唤起
        // （勾选自动跳转复选框后，生成完成时才触发跳转，已不在手势窗口内），需手势遮罩兜底。
        // iPadOS 14+ 的 UA 是 MacIntel，需结合触摸点判断。
        function _isIOSDevice() {
            return /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
                   (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        }
        var _lastUserGestureTime = 0;
        (function() {
            ['pointerdown', 'touchend', 'click', 'keydown'].forEach(function(evt) {
                document.addEventListener(evt, function() { _lastUserGestureTime = Date.now(); }, true);
            });
        })();
        // iOS 手势遮罩：无手势上下文时展示，用户点一下即完成 scheme 跳转
        function _showIOSGestureMask(onTap) {
            var mask = document.getElementById('iosGestureMask');
            if (!mask) {
                mask = document.createElement('div');
                mask.id = 'iosGestureMask';
                var big = document.createElement('div');
                big.className = 'igm-big';
                big.textContent = '点击打开淘宝 App';
                var sub = document.createElement('div');
                sub.className = 'igm-sub';
                sub.textContent = '如已安装将自动跳转';
                mask.appendChild(big);
                mask.appendChild(sub);
                document.body.appendChild(mask);
            }
            mask.onclick = function() {
                mask.style.display = 'none';
                onTap();
            };
            mask.style.display = 'flex';
        }
        // 统一的 scheme 唤起：iOS/APK/鸿蒙(含卓易通) 用 location.href，普通安卓浏览器用隐藏 iframe
        // 鸿蒙兼容层（卓易通）里隐藏 iframe 加载 tbopen:// 会被"双层处理"：iframe 唤起淘宝的同时，
        // 浏览器自身也被导航/拉回首页 → 每次点击都出现"淘宝界面 + 浏览器首页"两次切换（冷/热启动都复现）。
        // 故鸿蒙环境改顶层 location.href 唤起，并在全局加 3 秒去重，防御兼容层对 scheme 的重复处理。
        var _lastSchemeUrl = '', _lastSchemeTs = 0;
        function _isHarmonyEnv() {
            return /HarmonyOS|OpenHarmony|HuaweiBrowser|zhuoyi/i.test(navigator.userAgent);
        }
        function _fireScheme(schemeUrl, isIOS, isAPK) {
            // 去重：3 秒内同一 scheme 不重复发起，防御兼容层对 iframe scheme 的双层处理造成双跳转
            var _now = Date.now();
            if (schemeUrl === _lastSchemeUrl && _now - _lastSchemeTs < 3000) return;
            _lastSchemeUrl = schemeUrl; _lastSchemeTs = _now;

            if (isIOS || isAPK || _isHarmonyEnv()) {
                // iOS Safari / APK / 鸿蒙(卓易通)：隐藏 iframe 无法唤起或会被双层处理，必须顶层 location.href
                window.location.href = schemeUrl;
            } else {
                // 普通安卓浏览器用隐藏 iframe，避免页面导航错误
                const iframe = document.createElement('iframe');
                iframe.style.display = 'none';
                iframe.src = schemeUrl;
                document.body.appendChild(iframe);
                setTimeout(function() {
                    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
                }, 3000);
            }
        }

        // 跳转淘宝APP（兼容 Android / iOS / 鸿蒙系统）
        // tbopen:// 是淘宝官方 Deep Link，鸿蒙兼容性最好——唯一自动唤起协议。
        // 曾用裸 taobao:// 做兜底，但淘宝冷启动（用户清过后台）时 2.5s 内收不到"已打开"信号，
        // 兜底被误发，淘宝接单后弹"为你推荐了一个新的页面"降级页并压在活动页下方；
        // 且鸿蒙安卓兼容层的 UA 不含 HarmonyOS，靠 UA 禁兜底不可靠。故彻底移除兜底：
        // 只发 tbopen，活动页打开即终止，不再补发任何其他协议。
        function openTaobaoApp(url, btnKey, fromAutoJump) {
            // 动态日期占位符：__TODAY_MMDD__ → 当天月日（如 10-28 → "1028"），
            // 用于"20点红包"等链接中 from 参数每天变化的情况
            if (url && url.indexOf('__TODAY_MMDD__') !== -1) {
                var _nd = new Date();
                var _mmdd = ('0' + (_nd.getMonth() + 1)).slice(-2) + ('0' + _nd.getDate()).slice(-2);
                url = url.replace(/__TODAY_MMDD__/g, _mmdd);
            }
            // 入口区按钮点击时计入使用次数（btnKey 为空则不计数，如结果区一键跳转）
            if (btnKey) {
                incrementUsageCount(btnKey);
                syncUsageToFloat();
            }
            const tbopenUrl = `tbopen://m.taobao.com/tbopen/index.html?action=ali.open.nav&h5Url=${encodeURIComponent(url)}`;
            const isIOS = _isIOSDevice();
            const isAPK = !!window.NativeBridge || (window.Android && typeof window.Android !== 'undefined');

            // 唯一自动唤起：tbopen://，不补发任何其他协议
            _fireScheme(tbopenUrl, isIOS, isAPK);

            // iOS：若本次调用不在用户手势窗口内（如勾选"自动跳转淘宝"后生成完成时触发），
            // Safari 会拦截 scheme 跳转，弹手势遮罩兜底，用户点一下即可完成跳转。
            // fromAutoJump=true 时无视手势新鲜度直接弹遮罩，保证自动跳转必有兜底
            if (isIOS && !isAPK && (fromAutoJump || (Date.now() - _lastUserGestureTime) > 1500)) {
                _showIOSGestureMask(function() { _fireScheme(tbopenUrl, isIOS, isAPK); });
            }
        }
        /* ==================== 入口区"自设"子分区（用户自建按钮） ==================== */
        // 存储：localStorage self_buttons_v1 = [{id, name, url}]，url 为空表示空白按钮
        // 行为：空白按钮灰色，单击提示长按；已配置按钮蓝灰色，单击 openTaobaoApp 隐式跳转；
        //       长按 500ms 弹出操作菜单（插入/编辑/删除），删除有二次确认。
        var SELF_STORAGE_KEY = 'self_buttons_v1';

        function selfNewId() {
            return 'sb_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        }

        function selfLoadButtons() {
            try {
                var raw = localStorage.getItem(SELF_STORAGE_KEY);
                if (raw) {
                    var arr = JSON.parse(raw);
                    if (Array.isArray(arr) && arr.length) {
                        return arr.filter(function (b) { return b && b.id; }).map(function (b) {
                            return { id: String(b.id), name: String(b.name || ''), url: String(b.url || ''), kind: selfDetectKind(String(b.url || '')) };
                        });
                    }
                }
            } catch (e) {}
            // 首次使用：三个空白按钮
            var init3 = [];
            for (var i = 0; i < 3; i++) init3.push({ id: selfNewId(), name: '', url: '' });
            return init3;
        }

        // 识别链接类型：'short'=淘宝短链(m/e.tb.cn，tbopen 直接跳，由淘宝 App 内落地)；
        // 'cmd'=淘口令/分享文本(点击复制并唤起淘宝)；'url'=普通链接
        function selfDetectKind(url) {
            if (/^https?:\/\/(m|e)\.tb\.cn\//i.test(url || '')) return 'short';
            return 'url';
        }

        // 京东链接识别：命中京东域名（jd.com / jd.hk 各级子域，含 u.jd.com、item.jd.com 等）即视为京东链接
        function isJDUrl(url) {
            return /https?:\/\/(?:[\w-]+\.)*jd\.(?:com|hk)(?:[\/?#]|$)/i.test(url || '');
        }

        // 构建京东官方 Deep Link（openapp.jdmobile://）
        // 商品详情页优先取 skuId 用 productDetail；其余京东链接用 web 落地
        function buildJDScheme(url) {
            var u = String(url || '');
            var sku = null;
            var m = u.match(/item\.(m\.)?jd\.(com|hk)\/(\d+)\.html/i);
            if (m && m[3]) sku = m[3];
            else {
                var s = u.match(/[?&]skuId=(\d+)/i);
                if (s && s[1]) sku = s[1];
            }
            var params = sku
                ? { category: 'jump', des: 'productDetail', skuId: sku }
                // 京东 H5 活动页/非商品页：官方路由用 des:"m"（移动端 H5），
                // 旧值 des:"web" 不被京东识别，会直接落到京东首页
                : { category: 'jump', des: 'm', url: u };
            return 'openapp.jdmobile://virtual?params=' + encodeURIComponent(JSON.stringify(params));
        }

        // 解析链接输入框内容：干净URL / 含短链的分享文本 / 纯口令，无法识别返回 null
        function selfParseLinkInput(raw) {
            if (!raw) return null;
            // 1. 本身就是干净 URL（无空白）
            if (/^https?:\/\//i.test(raw) && !/\s/.test(raw)) {
                return { kind: selfDetectKind(raw), url: raw };
            }
            // 2. 分享文本（如"【淘宝】98xx https://m.tb.cn/h.xxx 我分享了..."）：提取其中的短链
            var short = (typeof extractShortUrl === 'function') ? extractShortUrl(raw) : null;
            if (short && /^https?:\/\//i.test(short)) {
                return { kind: selfDetectKind(short), url: short };
            }
            // 3. 纯口令（无链接）：淘口令形如 "98🔐XQngTEgWEdP£"，可带中文描述，整段存原文
            var compact = raw.replace(/\s+/g, '');
            if (compact.length >= 5 && compact.length <= 200 && /[a-zA-Z0-9]{4,}/.test(compact)) {
                return { kind: 'cmd', url: raw };
            }
            return null;
        }

        function selfSaveButtons(list) {
            try { localStorage.setItem(SELF_STORAGE_KEY, JSON.stringify(list)); } catch (e) {}
            if (typeof scheduleSync === 'function') scheduleSync();
        }

        var selfButtons = selfLoadButtons();
        selfSaveButtons(selfButtons); // 首次即落库，保证 id 稳定

        function selfRender() {
            var group = document.getElementById('selfBtnGroup');
            if (!group) return;
            group.innerHTML = '';
            selfButtons.forEach(function (btn) {
                var el = document.createElement('button');
                el.type = 'button';
                el.className = 'self-btn ' + (btn.url ? 'configured' : 'blank');
                el.setAttribute('data-self-id', btn.id);
                var label = document.createElement('span');
                label.className = 'btn-label';
                label.textContent = btn.url ? (btn.name || '未命名') : '空白';
                el.appendChild(label);
                selfBindButton(el, btn.id);
                group.appendChild(el);
            });
            // 自设按钮数量/文字变化后重新适配字号
            if (typeof scheduleFitButtonFonts === 'function') scheduleFitButtonFonts();
        }

        // 长按检测（500ms）+ 点击行为
        function selfBindButton(el, id) {
            var pressTimer = null;
            var longFired = false;
            function clearPress() { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } }
            el.addEventListener('pointerdown', function (e) {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                longFired = false;
                clearPress();
                pressTimer = setTimeout(function () {
                    longFired = true;
                    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (err) {} }
                    selfOpenMenu(el, id);
                }, 500);
            });
            ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
                el.addEventListener(ev, clearPress);
            });
            // iOS 12 及更早 Safari 不支持 Pointer Events：补触摸事件，保证长按编辑菜单可用
            if (!window.PointerEvent) {
                el.addEventListener('touchstart', function () {
                    longFired = false;
                    clearPress();
                    pressTimer = setTimeout(function () {
                        longFired = true;
                        if (navigator.vibrate) { try { navigator.vibrate(12); } catch (err) {} }
                        selfOpenMenu(el, id);
                    }, 500);
                }, { passive: true });
                ['touchend', 'touchcancel', 'touchmove'].forEach(function (ev) {
                    el.addEventListener(ev, clearPress, { passive: true });
                });
            }
            // 阻止系统长按菜单 / 文本选择
            el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
            el.addEventListener('click', function () {
                if (longFired) { longFired = false; return; } // 长按已处理，抑制本次 click
                var item = selfButtons.find(function (b) { return b.id === id; });
                if (!item) return;
                if (!item.url) { showToast('长按编辑按钮内容'); return; }
                // 链接里不含任何「可修改参数」：不弹修改提示，直接跳转
                if (!selfHasEditableParams(item.url)) { selfDirectJump(item); return; }
                // 含任一可修改参数：才弹出「直接跳转 / 修改参数」确认层
                selfShowJumpConfirm(item);
            });
        }

        // 长按操作菜单（插入/编辑/删除）
        var selfMenuTargetId = null;

        function selfOpenMenu(el, id) {
            var menu = document.getElementById('selfMenu');
            if (!menu) return;
            selfMenuTargetId = id;
            menu.classList.add('show');
            var rect = el.getBoundingClientRect();
            var mh = menu.offsetHeight, mw = menu.offsetWidth;
            var top = rect.top - mh - 6;
            if (top < 8) top = rect.bottom + 6;
            var left = rect.left + rect.width / 2 - mw / 2;
            left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
            menu.style.top = top + 'px';
            menu.style.left = left + 'px';
        }

        function selfCloseMenu() {
            var menu = document.getElementById('selfMenu');
            if (menu) menu.classList.remove('show');
            selfMenuTargetId = null;
        }

        // 点菜单以外的区域关闭菜单（pointerdown 先行，避开长按结束时的 click）
        document.addEventListener('pointerdown', function (e) {
            var menu = document.getElementById('selfMenu');
            if (!menu || !menu.classList.contains('show')) return;
            if (menu.contains(e.target)) return;
            selfCloseMenu();
        }, true);
        if (!window.PointerEvent) {
            document.addEventListener('touchstart', function (e) {
                var menu = document.getElementById('selfMenu');
                if (!menu || !menu.classList.contains('show')) return;
                if (menu.contains(e.target)) return;
                selfCloseMenu();
            }, true);
        }

        function selfBindMenu() {
            document.getElementById('selfMenuInsert').addEventListener('click', function () {
                var id = selfMenuTargetId;
                selfCloseMenu();
                if (!id) return;
                var idx = selfButtons.findIndex(function (b) { return b.id === id; });
                if (idx < 0) return;
                // 在长按那个按钮的「后方」新增，而不是插到它前面
                selfButtons.splice(idx + 1, 0, { id: selfNewId(), name: '', url: '' });
                selfSaveButtons(selfButtons);
                selfRender();
                showToast('已新增空白按钮');
            });
            document.getElementById('selfMenuEdit').addEventListener('click', function () {
                var id = selfMenuTargetId;
                selfCloseMenu();
                if (!id) return;
                selfOpenEditModal(id);
            });
            document.getElementById('selfMenuDelete').addEventListener('click', function () {
                var id = selfMenuTargetId;
                selfCloseMenu();
                if (!id) return;
                selfOpenDeleteModal(id);
            });
        }

        // 编辑弹窗（按钮名称 + 跳转链接）
        var selfEditingId = null;

        function selfOpenEditModal(id) {
            var item = selfButtons.find(function (b) { return b.id === id; });
            if (!item) return;
            selfEditingId = id;
            document.getElementById('selfEditName').value = item.name || '';
            document.getElementById('selfEditUrl').value = item.url || '';
            var modal = document.getElementById('selfEditModal');
            modal.style.display = 'flex';
            modal.classList.add('active');
        }

        function closeSelfEditModal() {
            document.getElementById('selfEditModal').style.display = 'none';
            selfEditingId = null;
        }

        function confirmSelfEditModal() {
            if (!selfEditingId) return;
            var name = document.getElementById('selfEditName').value.trim();
            var raw = document.getElementById('selfEditUrl').value.trim();
            if (!name) { showToast('请输入按钮名称'); return; }
            // 支持：干净链接 / 含短链的分享文本 / 纯淘口令
            var parsed = selfParseLinkInput(raw);
            if (!parsed) { showToast('无法识别：请粘贴链接、淘口令或整段分享文本'); return; }
            var item = selfButtons.find(function (b) { return b.id === selfEditingId; });
            if (item) { item.name = name; item.url = parsed.url; item.kind = parsed.kind; }
            selfSaveButtons(selfButtons);
            closeSelfEditModal();
            selfRender();
            showToast(parsed.kind === 'cmd' ? '已保存（口令类：点击将复制并唤起淘宝）'
                : (isJDUrl(parsed.url) ? '已保存（京东：点击将以京东 App 打开）' : '已保存'));
        }

        // 删除二次确认
        var selfDeletingId = null;

        function selfOpenDeleteModal(id) {
            var item = selfButtons.find(function (b) { return b.id === id; });
            if (!item) return;
            selfDeletingId = id;
            document.getElementById('selfDeleteTitle').textContent = item.url
                ? ('确定删除按钮「' + (item.name || '未命名') + '」？')
                : '确定删除该空白按钮？';
            var modal = document.getElementById('selfDeleteModal');
            modal.style.display = 'flex';
            modal.classList.add('active');
        }

        function closeSelfDeleteModal() {
            document.getElementById('selfDeleteModal').style.display = 'none';
            selfDeletingId = null;
        }

        function confirmSelfDeleteModal() {
            if (!selfDeletingId) return;
            selfButtons = selfButtons.filter(function (b) { return b.id !== selfDeletingId; });
            if (!selfButtons.length) {
                // 删光后补一个空白，避免子分区消失
                selfButtons.push({ id: selfNewId(), name: '', url: '' });
            }
            selfSaveButtons(selfButtons);
            closeSelfDeleteModal();
            selfRender();
            showToast('已删除');
        }

        /* ==================== 自设按钮：点击跳转确认层 + 参数修改层（复刻二维码工具页快捷跳转） ==================== */
        var selfJumpTarget = null;

        function selfShowJumpConfirm(item) {
            selfJumpTarget = item;
            document.getElementById('selfConfirmBox').style.display = 'block';
            document.getElementById('selfPanelBox').style.display = 'none';
            document.getElementById('selfJumpOverlay').classList.add('show');
        }
        function selfCloseJumpOverlay() {
            document.getElementById('selfJumpOverlay').classList.remove('show');
            selfJumpTarget = null;
        }
        // 直接跳转：保留口令 / 京东 / 普通链接原有行为
        function selfDirectJump(item) {
            selfCloseJumpOverlay();
            if (!item || !item.url) return;
            var kind = item.kind || 'url';
            if (kind === 'cmd') {
                copyToClipboard(item.url);
                var isIOS = _isIOSDevice();
                var isAPK = !!window.NativeBridge || (window.Android && typeof window.Android !== 'undefined');
                setTimeout(function () {
                    showToast('已复制分享内容，打开淘宝即可识别', 2500);
                    _fireScheme('taobao://m.taobao.com', isIOS, isAPK);
                }, 350);
            } else if (isJDUrl(item.url)) {
                // 京东链接：把网页构造好的官方 deep link（商品页 productDetail / 其他 web）
                // 交给原生通用 ACTION_VIEW 执行，避免原生层丢掉 scheme 写死 des:"web" 只开首页
                var jdScheme = buildJDScheme(item.url);
                if (window.NativeBridge && window.NativeBridge.openDownload) {
                    window.NativeBridge.openDownload(jdScheme);
                    showToast('正在打开京东...', 2000);
                } else if (window.NativeBridge && window.NativeBridge.openApp) {
                    window.NativeBridge.openApp('com.jingdong.app.mall', item.url);
                } else {
                    var isIOS2 = _isIOSDevice();
                    var isAPK2 = !!window.NativeBridge || (window.Android && typeof window.Android !== 'undefined');
                    _fireScheme(buildJDScheme(item.url), isIOS2, isAPK2);
                }
            } else {
                openTaobaoApp(item.url, '');
            }
        }
        // 修改参数后跳转：复用 openTaobaoApp（tbopen 唤起，空 btnKey 不计次数）
        function selfJumpParam(url) {
            selfCloseJumpOverlay();
            if (!url) return;
            openTaobaoApp(url, '');
        }
        function selfGetParam(url, key) {
            var m = url.match(new RegExp('[?&]' + key + '=([^&#]*)', 'i'));
            return m ? decodeURIComponent(m[1]) : '';
        }
        function selfSetParam(url, key, val) {
            var re = new RegExp('([?&]' + key + '=)[^&#]*', 'i');
            if (re.test(url)) return url.replace(re, '$1' + encodeURIComponent(val));
            // 原链接没有这个参数、新值又为空时，绝不凭空追加一个空的 key=（例如 &spmb=）
            if (val === '') return url;
            var sep = url.indexOf('?') >= 0 ? '&' : '?';
            return url + sep + key + '=' + encodeURIComponent(val);
        }
        var SELF_PARAMS = [
            { key: 'spmb',        ghost: 'selfGhostSpmb',     input: 'selfParamSpmb' },
            { key: 'prismTrace',  ghost: 'selfGhostPrism',    input: 'selfParamPrism' },
            { key: 'sceneId',     ghost: 'selfGhostScene',    input: 'selfParamScene' },
            { key: 'deliveryId',  ghost: 'selfGhostDelivery', input: 'selfParamDelivery' },
            { key: 'itemIds',     ghost: 'selfGhostItem',     input: 'selfParamItem' }
        ];

        // 判断链接里是否含有任一「可修改参数」：参数名出现即算（值可以为空）。
        // 淘口令/分享文本（非 http 链接）、京东链接、以及不含这些参数的普通链接 → false，
        // 点击时直接跳转，不再弹「是否修改链接中的参数」提示层。
        function selfHasEditableParams(url) {
            var u = String(url || '');
            if (!/^https?:\/\//i.test(u)) return false;
            if (typeof isJDUrl === 'function' && isJDUrl(u)) return false;  // 京东链接直接跳，不弹淘宝参数层
            for (var i = 0; i < SELF_PARAMS.length; i++) {
                if (new RegExp('[?&]' + SELF_PARAMS[i].key + '=', 'i').test(u)) return true;
            }
            return false;
        }
        var selfOriginals = {};
        document.getElementById('selfDirectBtn').addEventListener('click', function () {
            if (!selfJumpTarget) return;
            selfDirectJump(selfJumpTarget);
        });
        document.getElementById('selfModifyBtn').addEventListener('click', function () {
            if (!selfJumpTarget) return;
            var url = selfJumpTarget.url;
            SELF_PARAMS.forEach(function (p) {
                var v = selfGetParam(url, p.key);
                selfOriginals[p.key] = v;
                var ghost = document.getElementById(p.ghost);
                ghost.textContent = v;
                ghost.style.display = v ? 'block' : 'none';
                document.getElementById(p.input).value = '';
            });
            document.getElementById('selfConfirmBox').style.display = 'none';
            document.getElementById('selfPanelBox').style.display = 'block';
        });
        SELF_PARAMS.forEach(function (p) {
            var inp = document.getElementById(p.input);
            var ghost = document.getElementById(p.ghost);
            inp.addEventListener('input', function () {
                ghost.style.display = inp.value.trim() ? 'none' : 'block';
            });
        });
        // 依据弹窗输入构造「替换参数后的完整链接」，供「替换并跳转」与「替换并复制」共用
        // 以原始链接为准：只改其中确实存在的参数；原链接没有的参数，只有用户主动填了值
        // 才追加，留空则完全不碰，避免复制/跳转结果里多出 &spmb= 这类空参数。
        function selfBuildReplacedUrl() {
            if (!selfJumpTarget) return '';
            var src = selfJumpTarget.url;
            var url = src;
            SELF_PARAMS.forEach(function (p) {
                var inp = document.getElementById(p.input);
                var typed = inp.value.trim();
                var existed = new RegExp('[?&]' + p.key + '=', 'i').test(src);
                if (!existed && typed === '') return;   // 原来没有、也没主动填 → 不加
                var v = typed !== '' ? typed : (selfOriginals[p.key] || '');
                url = selfSetParam(url, p.key, v);
            });
            return url;
        }
        document.getElementById('selfParamCancel').addEventListener('click', selfCloseJumpOverlay);
        document.getElementById('selfParamCopy').addEventListener('click', function () {
            var url = selfBuildReplacedUrl();
            if (!url) return;
            copyToClipboard(url);   // 复制替换后的完整链接，不跳转
            selfCloseJumpOverlay();
        });
        document.getElementById('selfParamGo').addEventListener('click', function () {
            var url = selfBuildReplacedUrl();
            if (!url) return;
            selfJumpParam(url);
        });
        document.getElementById('selfJumpOverlay').addEventListener('click', function (e) {
            if (e.target === document.getElementById('selfJumpOverlay')) selfCloseJumpOverlay();
        });

        selfRender();
        selfBindMenu();

        /* ============ 按钮字号自适应（实测按钮宽度反算，保证五个字完整显示） ============
           老 WebView（荣耀 V20 / EMUI）有两个坑，之前的实现因此失效：
             a) text-overflow:ellipsis + overflow:hidden 的元素，scrollWidth 会被钳制成
                clientWidth，"检测溢出再缩字号" 的循环永远不触发；
             b) window.innerWidth 可能返回物理像素(1080)而非 CSS 像素(360)，
                按屏宽算出的基准字号反而偏大。
           本实现改为：用一个离屏测量元素（不带 ellipsis/overflow）实测文字真实宽度，
           再用按钮自身的 clientWidth 减去 padding 得到可用宽度，反算出「能让所有按钮
           文字都放下」的统一字号。全程不依赖 innerWidth，也不依赖 scrollWidth。 */
        var BTN_FONT_MIN = 9, BTN_FONT_MAX = 15;
        var _btnFitProbe = null;
        function getBtnFitProbe() {
            if (_btnFitProbe && _btnFitProbe.parentNode) return _btnFitProbe;
            _btnFitProbe = document.createElement('span');
            _btnFitProbe.setAttribute('aria-hidden', 'true');
            _btnFitProbe.style.cssText =
                'position:absolute;left:-99999px;top:0;visibility:hidden;' +
                'display:inline-block;white-space:pre;max-width:none;' +
                'overflow:visible;text-overflow:clip;padding:0;margin:0;border:0;' +
                '-webkit-text-size-adjust:100% !important;text-size-adjust:100% !important;';
            (document.body || document.documentElement).appendChild(_btnFitProbe);
            return _btnFitProbe;
        }
        function fitButtonFonts() {
            var btns = document.querySelectorAll('.button-group button');
            if (!btns || !btns.length) return;
            var probe = getBtnFitProbe();
            var REF = 16;                 // 用 16px 作为测量基准字号
            probe.style.fontSize = REF + 'px';
            var unified = BTN_FONT_MAX, measured = false;
            var info = [];
            for (var i = 0; i < btns.length; i++) {
                var btn = btns[i], label = btn.querySelector('.btn-label');
                if (!label) continue;
                var text = label.textContent || '';
                var avail = btn.clientWidth;
                if (!text || avail <= 4) continue;   // 折叠未展开（宽 0）时跳过，展开后重算
                var cs = null;
                try { cs = window.getComputedStyle(btn); } catch (e) {}
                var padL = cs ? (parseFloat(cs.paddingLeft) || 0) : 10;
                var padR = cs ? (parseFloat(cs.paddingRight) || 0) : 10;
                var usable = avail - padL - padR - 2;   // 留 2px 余量
                if (usable <= 4) continue;
                if (cs) {
                    probe.style.fontFamily = cs.fontFamily;
                    probe.style.fontWeight = cs.fontWeight;
                    probe.style.fontStyle = cs.fontStyle;
                    probe.style.letterSpacing = cs.letterSpacing;
                }
                probe.textContent = text;
                var need = 0;
                try { need = probe.getBoundingClientRect().width; } catch (e) {}
                if (!need || need <= 0) need = probe.offsetWidth;
                if (!need || need <= 0) continue;
                var allowed = REF * usable / need;    // 该按钮能容纳的最大字号
                if (allowed < unified) unified = allowed;
                info.push({ btn: btn, label: label, allowed: allowed });
                measured = true;
            }
            if (!measured) return;       // 全部隐藏时保留默认字号，展开后再算
            var size = Math.floor(unified * 10) / 10;
            if (size > BTN_FONT_MAX) size = BTN_FONT_MAX;
            if (size < BTN_FONT_MIN) size = BTN_FONT_MIN;
            // 统一字号直接写成内联样式（不依赖 CSS 变量，兼容老 WebView）
            try { document.documentElement.style.setProperty('--btn-font', size.toFixed(1) + 'px'); } catch (e) {}
            for (var j = 0; j < btns.length; j++) {
                btns[j].style.fontSize = size.toFixed(1) + 'px';
                var lb = btns[j].querySelector('.btn-label');
                if (lb) lb.style.letterSpacing = '';
            }
            // 二次校正：新型 WebView 上 scrollWidth 可靠，对个别超长文字再单独收紧
            for (var k = 0; k < info.length; k++) {
                var it = info[k], sz = size, guard = 0;
                while (guard++ < 20 && sz > BTN_FONT_MIN &&
                       it.label.scrollWidth > it.label.clientWidth + 1) {
                    sz -= 0.5;
                    it.btn.style.fontSize = sz.toFixed(1) + 'px';
                }
                // 极端窄屏 / 字体被强制放大：字号到底仍溢出时压缩字间距兜底
                if (it.label.scrollWidth > it.label.clientWidth + 1) {
                    it.label.style.letterSpacing = '-0.8px';
                    if (it.label.scrollWidth > it.label.clientWidth + 1) it.label.style.letterSpacing = '-1.2px';
                }
            }
        }
        function scheduleFitButtonFonts() {
            try { window.requestAnimationFrame(fitButtonFonts); }
            catch (e) { fitButtonFonts(); }
        }
        window.addEventListener('resize', scheduleFitButtonFonts);
        window.addEventListener('orientationchange', function () { setTimeout(scheduleFitButtonFonts, 150); });
        window.addEventListener('pageshow', scheduleFitButtonFonts);
        window.addEventListener('load', scheduleFitButtonFonts);
        try {
            if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
                document.fonts.ready.then(scheduleFitButtonFonts).catch(function () {});
            }
        } catch (e) {}
        // 老 WebView 首帧布局可能滞后，补几次重算；折叠区展开时也会触发
        [120, 400, 1000].forEach(function (d) { setTimeout(scheduleFitButtonFonts, d); });
        scheduleFitButtonFonts();

        /* ==================== 问题反馈 ==================== */
        var FEEDBACK_API = 'https://app.flshop.cn/api/feedback';

        document.getElementById('feedbackLink').addEventListener('click', function () {
            document.getElementById('feedbackInput').value = '';
            var btn = document.getElementById('feedbackSubmitBtn');
            btn.disabled = false;
            btn.textContent = '提交';
            var modal = document.getElementById('feedbackModal');
            modal.style.display = 'flex';
            modal.classList.add('active');
        });

        function closeFeedbackModal() {
            document.getElementById('feedbackModal').style.display = 'none';
        }

        function submitFeedback() {
            var text = (document.getElementById('feedbackInput').value || '').trim();
            if (!text) { showToast('请先输入反馈内容'); return; }
            if (text.length > 500) { showToast('反馈内容不能超过500字'); return; }
            var btn = document.getElementById('feedbackSubmitBtn');
            btn.disabled = true;
            btn.textContent = '提交中…';
            // GET 方式提交（与 huafei-save 一致：WebView 内 POST JSON 的 CORS 预检偶发失败，GET 更稳）
            fetch(FEEDBACK_API + '?text=' + encodeURIComponent(text), { method: 'GET' })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    btn.disabled = false;
                    btn.textContent = '提交';
                    if (d && d.success) {
                        closeFeedbackModal();
                        showToast('已收到反馈，谢谢！');
                    } else {
                        showToast((d && d.message) ? String(d.message) : '提交失败，请稍后重试');
                    }
                })
                .catch(function () {
                    btn.disabled = false;
                    btn.textContent = '提交';
                    showToast('提交失败，请稍后重试');
                });
        }

        /* ==================== 版本号与检查更新 ==================== */
        // 本地 App 版本：优先取原生桥接的真实版本；旧包(1.1.1)没有该桥接，
        // 用能力探测降级（openDownload 是 1.1.1 才加入的下载桥接）；普通浏览器按 1.0.0 以便提示下载安装包
        function detectAppVersion() {
            try {
                var NB = window.NativeBridge;
                if (NB) {
                    if (typeof NB.getAppVersion === 'function') {
                        var v = NB.getAppVersion();
                        if (v && /^\d+(\.\d+)*$/.test(String(v))) return String(v);
                    }
                    if (typeof NB.openDownload === 'function') return '1.1.1';
                    return '1.0.0';
                }
            } catch (e) {}
            return '1.0.0';
        }
        var APP_VERSION = detectAppVersion();
        // 页面加载即显示真实版本，不必等点击"检查更新"
        (function () {
            var vt = document.getElementById('versionText');
            if (vt) vt.textContent = '版本 v' + APP_VERSION;
        })();
        function compareVersion(a, b) {
            var pa = String(a).split('.').map(function (x) { return parseInt(x, 10) || 0; });
            var pb = String(b).split('.').map(function (x) { return parseInt(x, 10) || 0; });
            var n = Math.max(pa.length, pb.length);
            for (var i = 0; i < n; i++) {
                if ((pa[i] || 0) > (pb[i] || 0)) return 1;
                if ((pa[i] || 0) < (pb[i] || 0)) return -1;
            }
            return 0;
        }
        // 点击"立即下载"：新包用原生桥接调起系统浏览器/下载器；旧包降级为复制链接；普通浏览器直接下载
        function triggerAppDownload(url) {
            if (!url || url === '#' || url === '') { return false; }
            try {
                if (typeof NativeBridge !== 'undefined' && typeof NativeBridge.openDownload === 'function') {
                    NativeBridge.openDownload(url);
                    showToast('正在打开下载，请在浏览器/下载器中完成', 3000);
                    return false; // 阻止 WebView 内部跳转
                }
            } catch (e) {}
            // 旧版 App：无下载桥接，复制下载链接兜底
            if (typeof isInApp !== 'undefined' && isInApp) {
                try { copyToClipboard(url); } catch (e) {}
                showToast('下载链接已复制，请粘贴到浏览器打开下载', 4000);
                return false;
            }
            return true; // 普通浏览器：走 a 标签 target=_blank 默认下载
        }
        // 1.1.3+：软件内 toast 样式下载框（不跳浏览器，可看进度、点此安装）；旧包自动回退浏览器
        function triggerInAppDownload(url, fb) {
            if (!url || url === '#' || url === '') { return false; }
            try {
                if (typeof NativeBridge !== 'undefined' && typeof NativeBridge.downloadApk === 'function') {
                    NativeBridge.downloadApk(url, (fb && fb !== '#' && fb !== 'undefined') ? fb : '');
                    showToast('正在软件内下载，完成后点提示框安装', 3000);
                    return false;
                }
            } catch (e) {}
            return triggerAppDownload(url);
        }
        var versionStatusTimer = null;
        function showVersionStatus(content, opts) {
            opts = opts || {};
            var status = document.getElementById('versionStatus');
            if (!status) return;
            status.className = 'version-status' + (opts.hasUpdate ? ' has-update' : '');
            if (opts.html) status.innerHTML = content || ''; else status.textContent = content || '';
            if (versionStatusTimer) { clearTimeout(versionStatusTimer); versionStatusTimer = null; }
            if (opts.transient) {
                versionStatusTimer = setTimeout(function () {
                    if (status) status.textContent = '';
                    versionStatusTimer = null;
                }, 3000);
            }
        }
        function checkAppUpdate() {
            var btn = document.getElementById('checkUpdateBtn');
            var text = document.getElementById('versionText');
            if (text) text.textContent = '版本 v' + APP_VERSION;
            if (btn) { btn.disabled = true; btn.textContent = '检查中...'; }
            showVersionStatus('', {});
            fetch('../version.json?t=' + Date.now(), { cache: 'no-store' })
                .then(function (r) { if (!r.ok) throw new Error('net'); return r.json(); })
                .then(function (info) {
                    if (btn) { btn.disabled = false; btn.textContent = '检查更新'; }
                    if (!info || !info.version) { showVersionStatus('暂无版本信息', {transient:true}); return; }
                    if (compareVersion(info.version, APP_VERSION) > 0) {
                        var msg = '发现新版本 v' + info.version;
                        // 主源走软件内下载框；备用下载保留浏览器/下载器方式
                        var _fb = info.fallbackUrl || '';
                        var dlHtml = ' <a class="dl-link" href="' + (info.downloadUrl || '#') + '" target="_blank" rel="noopener" data-fb="' + _fb + '" onclick="return triggerInAppDownload(this.href, this.getAttribute(\'data-fb\'))">立即下载</a>';
                        if (info.fallbackUrl) {
                            dlHtml += ' <a class="dl-link" href="' + info.fallbackUrl + '" target="_blank" rel="noopener" onclick="return triggerAppDownload(this.href)">备用下载</a>';
                        }
                        showVersionStatus(msg + dlHtml, {hasUpdate:true, html:true});
                    } else {
                        showVersionStatus('已是最新版本', {transient:true});
                    }
                })
                .catch(function () {
                    if (btn) { btn.disabled = false; btn.textContent = '检查更新'; }
                    showVersionStatus('检查失败，请稍后重试', {transient:true});
                });
        }

        // 跳转支付宝APP（com.eg.android.AlipayGphone）
        function openAlipayApp(url) {
            const isIOS = _isIOSDevice();
            const isAPK = !!window.NativeBridge || (window.Android && typeof window.Android !== 'undefined');

            // APK环境：直接通过 NativeBridge 调用 Java 层跳转
            if (isAPK && window.NativeBridge && window.NativeBridge.openApp) {
                window.NativeBridge.openApp('com.eg.android.AlipayGphone', url);
                return;
            }

            // alipays://platformapi/startapp?appId=20000067&url= 支付宝内置浏览器打开H5
            const alipayScheme = 'alipays://platformapi/startapp?appId=20000067&url=' + encodeURIComponent(url);

            function tryScheme(schemeUrl) {
                if (isAPK) {
                    window.location.href = schemeUrl;
                } else if (isIOS) {
                    // iOS Safari 必须用 window.location.href，iframe 方式无效
                    window.location.href = schemeUrl;
                } else {
                    // 安卓浏览器用 iframe 方式，避免页面跳转
                    const iframe = document.createElement('iframe');
                    iframe.style.display = 'none';
                    iframe.src = schemeUrl;
                    document.body.appendChild(iframe);
                    setTimeout(function() {
                        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
                    }, 3000);
                }
            }

            tryScheme(alipayScheme);
        }

        // 跳转天猫APP（com.tmall.wireless）
        function openTmallApp(url, fromAutoJump) {
            const isIOS = _isIOSDevice();
            const isAPK = !!window.NativeBridge || (window.Android && typeof window.Android !== 'undefined');

            if (isAPK) {
                // APK环境：通过 NativeBridge 调用 Java 层跳转天猫
                if (window.NativeBridge && window.NativeBridge.openApp) {
                    window.NativeBridge.openApp('com.tmall.wireless', url);
                    return;
                }
                _fireScheme('tmall://tmallclient/', isIOS, isAPK);
                showToast('正在打开天猫...');
            } else if (isIOS) {
                // iOS：用淘宝官方 tbopen:// Deep Link（天猫 App 同样注册该协议；若同时安装了
                // 淘宝/天猫，iOS 会弹出应用选择框，选天猫即可，且保留目标页面）。
                // 曾用 tmall:// + 网址拼接的方案，天猫并不识别该格式，静默失败——已废弃。
                const tbopenUrl = 'tbopen://m.taobao.com/tbopen/index.html?action=ali.open.nav&h5Url=' + encodeURIComponent(url);
                _fireScheme(tbopenUrl, isIOS, isAPK);
                // 无手势上下文（如勾选"自动跳转天猫"后生成完成时触发）时 Safari 会拦截，弹手势遮罩兜底。
                // fromAutoJump=true 时无视手势新鲜度直接弹遮罩
                if (fromAutoJump || (Date.now() - _lastUserGestureTime) > 1500) {
                    _showIOSGestureMask(function() { _fireScheme(tbopenUrl, isIOS, isAPK); });
                }
                showToast('正在打开天猫...');
            } else {
                try {
                    var urlObj = new URL(url);
                    var intentUrl = 'intent://' + urlObj.host + urlObj.pathname + urlObj.search +
                        '#Intent;scheme=https;package=com.tmall.wireless;S.browser_fallback_url=' +
                        encodeURIComponent(url) + ';end';
                    _fireScheme(intentUrl, isIOS, isAPK);
                } catch(e) {
                    _fireScheme('tmall://tmallclient/', isIOS, isAPK);
                    showToast('正在打开天猫...');
                }
            }
        }
        function createQRCodeWithText(qrCodeDataURL, customText) {
            return new Promise((resolve) => {
                const qrCodeImg = new Image();
                qrCodeImg.src = qrCodeDataURL;

                qrCodeImg.onload = function() {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');

                    const qrSize = 256;
                    const padding = 14;
                    const fontSize = 18;
                    const lineHeight = fontSize + 4;
                    const maxCharsPerLine = 12;

                    // 文字换行处理
                    const lines = [];
                    let currentLine = '';
                    for (let i = 0; i < customText.length; i++) {
                        currentLine += customText[i];
                        if (currentLine.length >= maxCharsPerLine || i === customText.length - 1) {
                            lines.push(currentLine);
                            currentLine = '';
                        }
                    }

                    const textAreaHeight = lines.length * lineHeight + padding;
                    canvas.width = qrSize + padding * 2;
                    canvas.height = qrSize + textAreaHeight + padding;

                    // 绘制白色背景
                    ctx.fillStyle = 'white';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);

                    // 绘制文字
                    ctx.fillStyle = '#333';
                    ctx.font = `bold ${fontSize}px Arial`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';

                    lines.forEach((line, index) => {
                        ctx.fillText(line, canvas.width / 2, padding + lineHeight * (index + 0.5));
                    });

                    // 绘制二维码
                    ctx.drawImage(qrCodeImg, padding, textAreaHeight, qrSize, qrSize);
                    resolve(canvas);
                };

                qrCodeImg.onerror = function() {
                    console.error('二维码图片加载失败');
                    resolve(document.createElement('canvas')); // 返回空canvas避免错误
                };
            });
        }

        // 点击放大预览二维码（显示高清原图）
        function openQRPreview(dataUrl) {
            const lb = document.getElementById('qrLightbox');
            const img = document.getElementById('qrLightboxImg');
            if (!lb || !img) return;
            _previewPicSrc = '';
            var saveBtn = document.getElementById('lbSaveBtn');
            if (saveBtn) saveBtn.textContent = '保存到图库';
            lb.classList.remove('show-save'); // 二维码预览不显示保存按钮（它本身有独立保存入口）
            img.src = dataUrl;
            lb.classList.add('open');
        }
        function closeQRPreview(e) {
            // 点击图片本身或保存按钮不关闭，点击遮罩空白处才关闭
            if (e && e.target && (e.target.id === 'qrLightboxImg' || e.target.id === 'lbSaveBtn')) return;
            const lb = document.getElementById('qrLightbox');
            if (lb) { lb.classList.remove('open'); lb.classList.remove('lb-loading'); }
        }

        // 当前放大预览的图片地址（仅线报配图有值，用于保存到图库）
        var _previewPicSrc = '';

        // 点击放大线报配图（复用同一遮罩，仅改图片地址与说明文字）
        // 缩略图与预览使用同一地址（原图代理）：列表加载过的图必在浏览器缓存，点开秒出且清晰
        function openPicPreview(src) {
            const lb = document.getElementById('qrLightbox');
            const img = document.getElementById('qrLightboxImg');
            if (!lb || !img || !src) return;
            _previewPicSrc = src;
            img.alt = '线报配图';
            // 直连图源失败时回退到同源图片代理，保证大图能显示、也能保存
            img.onerror = function () {
                var fb = img.getAttribute('data-fb');
                if (fb) {
                    img.removeAttribute('data-fb');
                    _previewPicSrc = fb;
                    img.src = fb;
                }
            };
            if (src.indexOf('/api/img') === -1) img.setAttribute('data-fb', liPicUrl(src));
            else img.removeAttribute('data-fb');
            img.src = src;
            var saveBtn = document.getElementById('lbSaveBtn');
            if (saveBtn) saveBtn.textContent = _isIOSDevice() ? '长按图片保存到相册' : '保存到图库';
            lb.classList.add('show-save'); // 线报配图显示「保存到图库」
            lb.classList.add('open');
        }

        // 把跨域图片 URL 转成 base64（fetch→blob→FileReader），供原生保存到图库
        function imgUrlToBase64(url) {
            return new Promise(function (resolve, reject) {
                fetch(url, { mode: 'cors', cache: 'force-cache' })
                    .then(function (r) {
                        if (!r.ok) throw new Error('HTTP ' + r.status);
                        return r.blob();
                    })
                    .then(function (blob) {
                        var fr = new FileReader();
                        fr.onload = function () { resolve(fr.result); };
                        fr.onerror = function () { reject(new Error('读取失败')); };
                        fr.readAsDataURL(blob);
                    })
                    .catch(reject);
            });
        }

        // 保存放大预览的线报配图到图库（APK 内走原生桥接；普通浏览器走下载兜底）
        async function savePreviewPic(e) {
            if (e) e.stopPropagation();
            var src = _previewPicSrc;
            var btn = document.getElementById('lbSaveBtn');
            // iOS：跨域图无法 fetch 转 base64，直接长按页面上已显示的图片保存到相册最稳
            if (_isIOSDevice()) {
                if (btn) btn.textContent = '长按图片保存到相册';
                showToast('请长按图片，选择「存储到照片」', 3000);
                return;
            }
            if (!src) return;
            var isInApp = !!(window.NativeBridge && typeof window.NativeBridge.saveImage === 'function');
            try {
                var base64 = await imgUrlToBase64(src);
                if (isInApp) {
                    window.NativeBridge.saveImage(base64);
                } else {
                    // 普通浏览器：用 <a download> 触发下载
                    var a = document.createElement('a');
                    a.href = base64;
                    a.download = '线报配图_' + Date.now() + '.jpg';
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                }
                if (btn) { var old = btn.textContent; btn.textContent = '已保存 ✓'; setTimeout(function () { btn.textContent = old; }, 1500); }
            } catch (err) {
                if (btn) { var old2 = btn.textContent; btn.textContent = '保存失败，长按图片保存'; setTimeout(function () { btn.textContent = old2; }, 2200); }
            }
        }

        // 生成普通二维码图片（无文字）
        function createQRCodeOnly(qrCodeDataURL) {
            return new Promise((resolve) => {
                const qrCodeImg = new Image();
                qrCodeImg.src = qrCodeDataURL;

                qrCodeImg.onload = function() {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');

                    // 设置画布尺寸与二维码相同
                    canvas.width = 256;
                    canvas.height = 256;

                    // 绘制白色背景
                    ctx.fillStyle = 'white';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    // 绘制二维码
                    ctx.drawImage(qrCodeImg, 0, 0, 256, 256);

                    resolve(canvas);
                };

                qrCodeImg.onerror = function() {
                    console.error('二维码图片加载失败');
                    resolve(document.createElement('canvas'));
                };
            });
        }

        // 从完整URL生成短链
        function generateShortUrl(fullUrl) {
            // 提取参数
            function getParam(url, name) {
                const regex = new RegExp('[?&]' + name + '=([^&]+)');
                const match = url.match(regex);
                return match ? decodeURIComponent(match[1]) : '';
            }
            const i = getParam(fullUrl, 'itemIds');
            const d = getParam(fullUrl, 'deliveryId');
            const s = getParam(fullUrl, 'sceneId');
            const p = getParam(fullUrl, 'prismTrace');
            const b = getParam(fullUrl, 'spmb');
            
            if (!i || !d || !s) return fullUrl;
            
            let shortUrl = 'https://app.flshop.cn/r?i=' + i + '&d=' + d + '&s=' + s;
            if (p) shortUrl += '&p=' + p;
            if (b && b !== '46023237') shortUrl += '&b=' + b;
            
            return shortUrl;
        }

        // 二级大区下拉互斥：同一时刻最多展开一个（秒杀区/百补区/入口区）。
        // 转码区不参与互斥：默认展开，可手动开合，不影响也不受其他下拉栏影响
        var FOLD_EXCLUSIVE = { foldSecMiaosha: 1, foldSecBaibu: 1, foldSecRukou: 1 };

        // 统一设置某个折叠面板的展开状态（含标题箭头），避免各处重复操作 class
        function setFoldState(id, isOpen) {
            var el = document.getElementById(id);
            if (el) {
                if (isOpen) el.classList.add('show'); else el.classList.remove('show');
            }
            var btn = document.querySelector('button[onclick*="' + id + '"]');
            if (btn) {
                var arrow = btn.querySelector('.fold-arrow');
                if (arrow) {
                    if (isOpen) arrow.classList.add('open'); else arrow.classList.remove('open');
                }
            }
        }

        function toggleFold(id) {
            var el = document.getElementById(id);
            if (!el) return;
            var willShow = !el.classList.contains('show');

            // 展开某个二级大区时，自动收起互斥组内的其他两个
            if (willShow && FOLD_EXCLUSIVE[id]) {
                for (var other in FOLD_EXCLUSIVE) {
                    if (other === id) continue;
                    var oEl = document.getElementById(other);
                    if (oEl && oEl.classList.contains('show')) setFoldState(other, false);
                }
            }

            setFoldState(id, willShow);

            // 展开后按钮才有真实宽度，需重新适配字号
            if (willShow && typeof scheduleFitButtonFonts === 'function') {
                scheduleFitButtonFonts();
                setTimeout(scheduleFitButtonFonts, 120);
            }
        }

        // 当天日期 YYYYMMDD（本地时区）
        function today8() {
            const d = new Date();
            const p = function(n) { return String(n).padStart(2, '0'); };
            return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
        }

        // 显示结果卡片并平滑滚动到可视区。
        // display:none→block 后移动端浏览器布局还未完全提交，单帧内 scrollIntoView（且 smooth）
        // 常被静默吞掉，导致解析（结果区内容短）不滚动。改为：强制同步回流 + 双 rAF 等布局落地，
        // 再用 window.scrollTo 显式计算目标位置滚动，不依赖 scrollIntoView 对最近滚动祖先的判定（仅滚一次，避免抖动）。
        function scrollResultIntoView() {
            const card = document.getElementById('resultCard');
            if (!card) return;
            card.style.display = 'block';
            // 强制同步回流，确保 display 切换后的新布局已生效
            void card.offsetHeight;
            const doScroll = function() {
                const rect = card.getBoundingClientRect();
                const top = rect.top + (window.pageYOffset || document.documentElement.scrollTop || 0) - 12;
                window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
            };
            // 双 rAF：等浏览器完成布局提交后再滚动，移动端切换 display 后才稳触发
            requestAnimationFrame(function() { requestAnimationFrame(doScroll); });
        }

        // 专用区按钮（如"8点秒杀"）：解析id → 替换模板链接 itemId= 参数 → batchId 前8位改为当天日期
        // → 用最终链接生成二维码。不传 btnKey：不计使用次数，二维码直接编码最终真实链接。
        async function generateSpecialQR(label, templateUrl) {
            const productLink = document.getElementById('productLink').value.trim();
            if (!productLink) {
                alert('请先输入淘口令或分享文本');
                return;
            }

            const resultArea = document.getElementById('resultArea');
            scrollResultIntoView();
            resultArea.innerHTML = '<p class="loading-hint"><span class="spinner"></span>正在解析并生成，请稍候...</p>';

            const parseStart = Date.now();
            const productId = await resolveProductId(productLink);
            const elapsed = Date.now() - parseStart;
            // 提速③：最短展示 500ms→200ms，避免秒解析时白等 300ms（仍保证提示可见）
            if (elapsed < 200) {
                await new Promise(function(r) { setTimeout(r, 200 - elapsed); });
            }
            if (!productId) {
                resultArea.innerHTML = '<p style="color: var(--error-text);">解析失败：无法获取商品ID</p><p style="font-size:12px;color:#999;">可能原因：① 网络不稳定，代理请求失败；② 输入的不是有效的淘口令或商品链接；③ 淘宝短链已失效。请检查网络后重试。</p>';
                return;
            }

            // 复用主生成流程：二维码走中转加密（key=zhuanYong8dian），
            // 真实链接由中转服务端查表拼回（替换 itemId= 为 pid + batchId 前8位改为当天日期）。
            // 第5参 skipCount=true：不计使用次数（保持“不计数”要求）。
            //
            // ⚠️ 下面 generateQRCodes 调用中的模板 URL 必须保持字面量内联：
            // 中转服务后端通过正则解析本文件中的 generateQRCodes(数量,'模板URL','标签','key')
            // 构建 key→URL 映射表；若改用变量（如 templateUrl）传递，后端将查不到该 key，
            // 扫码会命中 404“该二维码已失效”。
            await generateQRCodes(1, 'https://pages-fast.m.taobao.com/wow/z/app/ltao-fe/tbms-limited-grad/detail?x-ssr=true&disableNav=YES&disableProgress=true&status_bar_transparent=true&itemId=894516091577&batchId=202610172000&umpChannel=tbmsxsfq&skuId=6186475538163&forceThemis=true&spmb=appointmentpage&spm=mspd.xscd', '8点秒杀', 'zhuanYong8dian', true);
        }

        // 与现有 itemIds= 替换一致；兼容 id=；二者都没有则末尾追加 &itemIds=解析到的id
        function replaceIdInUrl(url, productId) {
            // 含 batchId 的链接（如 8点秒杀模板）：前 8 位改为当天日期，保留后续数字
            // （如 batchId=202610172000 → 当天8位+2000）。无 batchId 的链接不受影响。
            if (/batchId=\d{8}/.test(url)) {
                url = url.replace(/(batchId=)\d{8}/, '$1' + today8());
            }
            const ids = String(productId);
            if (/itemIds=[^&]*/.test(url)) {
                return url.replace(/itemIds=[^&]+/, 'itemIds=' + ids);
            }
            // itemId=（单数，query 形式）：2026-10-17 起 tbms-limited-grad/detail 等落地页使用的新参数
            if (/[?&]itemId=\d+/.test(url)) {
                return url.replace(/([?&]itemId=)\d+/, '$1' + ids);
            }
            if (/[?&]id=\d+/.test(url)) {
                return url.replace(/([?&]id=)\d+/, '$1' + ids);
            }
            // topIds=（如淘金币 town/home 落地页 openHalfDetail 场景）：与 itemIds 同义，替换 topIds 参数
            if (/topIds=[^&]*/.test(url)) {
                return url.replace(/topIds=[^&]+/, 'topIds=' + ids);
            }
            // 兜底：自动在末尾追加（用户确认行为）
            return url + '&itemIds=' + ids;
        }

        // 抽取商品ID解析逻辑（直接id / 淘口令解析 / 链接提取），支持多id逗号拼接
        // 解析结果缓存：同一分享链接在同一页面会话内只解析一次，
// 避免重复生成多个二维码时反复走网络解析（短链展开/代理）浪费时间
const _parsedIdCache = new Map();

async function resolveProductId(productLink) {
            const cacheKey = (productLink || '').trim();
            if (cacheKey && _parsedIdCache.has(cacheKey)) {
                console.log('命中解析缓存，跳过重复解析:', cacheKey.slice(0, 40));
                return _parsedIdCache.get(cacheKey);
            }
            let result = null;
            if (isDirectIdInput(productLink)) {
                const ids = extractAllProductIds(productLink);
                if (ids.length > 0) {
                    result = ids.join(',');
                }
            }
            if (!result) {
                try {
                    const p = await parseItemIdFromShareText(productLink);
                    if (p) result = p;
                } catch (e) {
                    console.warn('淘口令解析异常:', e.message);
                }
            }
            if (!result) result = extractProductId(productLink);
            // 仅缓存成功结果，失败不缓存以便后续重试
            if (result) _parsedIdCache.set(cacheKey, result);
            return result;
        }

        // 仅解析：点击"解析"按钮 → 解析淘口令/分享文本 → 滚动到结果区展示商品ID（不生成二维码、不计次数）
        async function parseOnly() {
            const productLink = document.getElementById('productLink').value.trim();
            if (!productLink) {
                alert('请先输入淘口令或分享文本');
                return;
            }

            const resultArea = document.getElementById('resultArea');
            scrollResultIntoView();
            resultArea.innerHTML = '<p class="loading-hint"><span class="spinner"></span>正在解析，请稍候...</p>';

            // 复用统一解析入口（直接id / 淘口令 / 链接提取，支持多id；带缓存）
            const parseStart = Date.now();
            const productId = await resolveProductId(productLink);
            const elapsed = Date.now() - parseStart;
            // 提速③：最短展示 500ms→200ms
            if (elapsed < 200) {
                await new Promise(function(r) { setTimeout(r, 200 - elapsed); });
            }

            if (!productId) {
                resultArea.innerHTML = '<p style="color: var(--error-text);">解析失败：无法获取商品ID</p><p style="font-size:12px;color:#999;">可能原因：① 网络不稳定，代理请求失败；② 输入的不是有效的淘口令或商品链接；③ 淘宝短链已失效。请检查网络后重试。</p>';
                return;
            }

            // 保存解析结果，供"复制ID"与后续生成流程复用
            window._lastGeneratedProductId = productId;

            // 结果区展示：解析出的商品ID（多id 为逗号分隔）+ 复制按钮
            const wrap = document.createElement('div');
            const info = document.createElement('div');
            info.className = 'result-info';
            const label = document.createElement('div');
            label.className = 'info-label';
            label.textContent = '解析结果（商品ID）';
            const value = document.createElement('div');
            value.className = 'info-value';
            value.textContent = productId;
            value.style.wordBreak = 'break-all';
            const copyBtn = document.createElement('button');
            copyBtn.textContent = '复制ID';
            copyBtn.style.cssText = 'margin-top:8px;padding:6px 18px;font-size:13px;font-weight:600;border:none;border-radius:8px;background:linear-gradient(135deg,#7a93ac,#6b82a0);color:#fff;cursor:pointer;';
            copyBtn.onclick = function() { copyProductId(); };
            // “+常用”按钮：与生成流程结果区一致，把当前解析出的 id 存入常用 id
            const addCommonBtn = document.createElement('button');
            addCommonBtn.textContent = '+常用';
            addCommonBtn.title = '保存到常用 id';
            addCommonBtn.style.cssText = 'margin-top:8px;margin-left:8px;padding:6px 18px;font-size:13px;font-weight:600;border:none;border-radius:8px;background:linear-gradient(135deg,#7a93ac,#6b82a0);color:#fff;cursor:pointer;';
            addCommonBtn.onclick = function() { addCurrentToCommonIds(); };
            info.appendChild(label);
            info.appendChild(value);
            info.appendChild(copyBtn);
            info.appendChild(addCommonBtn);
            wrap.appendChild(info);
            const tip = document.createElement('p');
            tip.style.cssText = 'font-size:12px;color:#999;margin-top:8px;';
            tip.textContent = '解析完成，未生成二维码。可直接使用该ID，或点击功能区按钮生成奖励链接。';
            wrap.appendChild(tip);
            resultArea.innerHTML = '';
            resultArea.appendChild(wrap);
        }

        /* ==================== 查优惠（大淘客带券转链） ==================== */
        // 复用顶部输入框：商品链接 / 淘口令 / 商品ID
        // 后端 /api/dtlink → 大淘客 parse-content（带 PID 归因）+ 商品详情（券后价/券额/月销）
        // 结果：券后价 + 带券推广二维码（shortUrl，已带归因）+ 券后淘口令
        async function lookupCoupon() {
            const inputEl = document.getElementById('productLink');
            const raw = (inputEl && inputEl.value ? inputEl.value : '').trim();
            if (!raw) { alert('请先输入商品链接、淘口令或商品ID'); return; }

            const resultArea = document.getElementById('resultArea');
            scrollResultIntoView();
            resultArea.innerHTML = '<p class="loading-hint"><span class="spinner"></span>正在查询优惠并转链，请稍候...</p>';

            // 第一步：先把输入转成「商品ID」再转链。
            // 实测大淘客 parse-content 对 e.tb.cn 短链/整段分享文本经常挂起（成功率仅 40%），
            // 而对 item.htm?id= 形式的商品链接 100% 稳定。
            // 明文ID（item.htm?id= / itemIds= / 纯数字）直接用；短链/口令走 /api/resolve 服务端解析
            // （实测 1~2s）；解析失败时兜底仍传原文，保持旧行为不变。
            let content = raw;
            try {
                let localId = '';
                const m = raw.match(/[\?&]id=(\d{6,})/) || raw.match(/itemIds=(\d{6,})/) ||
                          raw.match(/[\?&]itemId=(\d{6,})/) || raw.match(/[\?&]topIds=(\d{6,})/);
                if (m) localId = m[1];
                else if (/^\d{6,}$/.test(raw)) localId = raw;
                if (localId) {
                    content = localId;
                } else {
                    const rr = await fetch('https://app.flshop.cn/api/resolve?url=' + encodeURIComponent(raw), { cache: 'no-store' });
                    const rd = await rr.json();
                    if (rd && rd.ok && Array.isArray(rd.ids) && rd.ids.length) content = rd.ids[0];
                }
            } catch (e) { /* 解析失败：content 仍为原文，走旧路径兜底 */ }

            let d = null;
            try {
                const resp = await fetch('https://app.flshop.cn/api/dtlink?content=' + encodeURIComponent(content), { cache: 'no-store' });
                d = await resp.json();
            } catch (e) {
                resultArea.innerHTML = '<p style="color: var(--error-text);">查询失败：网络异常或接口超时，请稍后重试。</p>';
                return;
            }

            if (!d || !d.ok) {
                const msg = escapeHtml((d && (d.error || d.hint)) || '未查询到优惠');
                resultArea.innerHTML = '<p style="color: var(--error-text);">' + msg + '</p>' +
                    '<p style="font-size:12px;color:#999;">请检查输入的商品链接或口令是否正确，稍后再试。</p>';
                return;
            }

            const qrUrl = d.shortUrl || d.cpsLongUrl || '';
            const priceText = '查优惠';
            let mergedCanvas = null;
            try {
                if (qrUrl) {
                    await ensureQRCode();
                    const qrDataUrl = await QRCode.toDataURL(qrUrl, {
                        width: 256, height: 256, errorCorrectionLevel: 'M',
                        colorDark: '#000000', colorLight: '#FFFFFF'
                    });
                    mergedCanvas = await createQRCodeWithText(qrDataUrl, priceText);
                }
            } catch (e) { console.error('二维码生成失败', e); }

            const container = document.createElement('div');
            container.className = 'qr-code-container';

            // 左侧：二维码
            const left = document.createElement('div');
            left.className = 'qr-code-left';
            left.style.textAlign = 'center';
            if (mergedCanvas) {
                const img = document.createElement('img');
                img.className = 'qr-thumb';
                img.src = mergedCanvas.toDataURL('image/png');
                img.alt = priceText;
                img.style.webkitTouchCallout = 'none';
                img.addEventListener('click', function () { openQRPreview(mergedCanvas.toDataURL('image/png')); });
                let lpTimer;
                img.addEventListener('touchstart', function () {
                    lpTimer = setTimeout(function () {
                        if (isInApp && NativeBridge.saveImage && confirm('是否保存图片到图库？')) {
                            NativeBridge.saveImage(mergedCanvas.toDataURL('image/png'));
                        }
                    }, 600);
                });
                img.addEventListener('touchend', function () { clearTimeout(lpTimer); });
                img.addEventListener('touchmove', function () { clearTimeout(lpTimer); });
                left.appendChild(img);
                const tip = document.createElement('div');
                tip.className = 'long-press-tip';
                tip.textContent = '点击放大，长按保存';
                left.appendChild(tip);
            }

            // 右侧：与其他按钮一致的标准结果卡（当前商品id + 复制/+常用 + 一键跳转淘宝/天猫）
            const right = document.createElement('div');
            right.className = 'qr-code-right';

            // 供 copyProductId()/addCurrentToCommonIds() 复用的商品id
            window._lastGeneratedProductId = d.goodsId || d.itemId || '';
            window._lastGeneratedLink = qrUrl;

            const escapedPid = String(window._lastGeneratedProductId).replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const pidHtml = escapedPid.split(',').map(function (s) { return '<span class="pid-item">' + s.trim() + '</span>'; }).join('');

            right.innerHTML =
                '<div class="product-id-panel">' +
                    '<span class="pid-label">当前商品id</span>' +
                    '<span class="pid-value">' + pidHtml + '</span>' +
                    '<div class="pid-btn-group">' +
                        '<button type="button" class="copy-id-btn" onclick="copyProductId()">复制</button>' +
                        '<button type="button" class="add-common-btn" onclick="addCurrentToCommonIds()" title="保存到常用 id">+常用</button>' +
                    '</div>' +
                '</div>' +
                '<div class="action-buttons">' +
                    (qrUrl ? '<button class="btn-taobao" onclick="openTaobaoApp(\'' + qrUrl + '\')">一键跳转淘宝</button>' : '') +
                    (qrUrl ? '<button class="btn-tmall" onclick="openTmallApp(\'' + qrUrl + '\')">一键跳转天猫</button>' : '') +
                '</div>';

            container.appendChild(left);
            container.appendChild(right);
            resultArea.innerHTML = '';
            resultArea.appendChild(container);
        }

        // ===== 通用结果卡：二维码 + 当前商品id + 复制/+常用 + 一键跳转 =====
        async function renderQrResultCard(target, qrUrl, label, productId, lineMode) {
            const resultArea = (target && target.nodeType === 1) ? target : document.getElementById('resultArea');
            if (!target || target.nodeType !== 1) scrollResultIntoView();

            let mergedCanvas = null;
            try {
                await ensureQRCode();
                    const qrDataUrl = await QRCode.toDataURL(qrUrl, {
                    width: 256, height: 256, errorCorrectionLevel: 'M',
                    colorDark: '#000000', colorLight: '#FFFFFF'
                });
                mergedCanvas = await createQRCodeWithText(qrDataUrl, label);
            } catch (e) { console.error('二维码生成失败', e); }

            const container = document.createElement('div');
            container.className = 'qr-code-container';

            const left = document.createElement('div');
            left.className = 'qr-code-left';
            left.style.textAlign = 'center';
            if (mergedCanvas) {
                const img = document.createElement('img');
                img.className = 'qr-thumb';
                img.src = mergedCanvas.toDataURL('image/png');
                img.alt = label;
                img.style.webkitTouchCallout = 'none';
                img.addEventListener('click', function () { openQRPreview(mergedCanvas.toDataURL('image/png')); });
                let lpTimer;
                img.addEventListener('touchstart', function () {
                    lpTimer = setTimeout(function () {
                        if (isInApp && NativeBridge.saveImage && confirm('是否保存图片到图库？')) {
                            NativeBridge.saveImage(mergedCanvas.toDataURL('image/png'));
                        }
                    }, 600);
                });
                img.addEventListener('touchend', function () { clearTimeout(lpTimer); });
                img.addEventListener('touchmove', function () { clearTimeout(lpTimer); });
                left.appendChild(img);
                const tip = document.createElement('div');
                tip.className = 'long-press-tip';
                tip.textContent = '点击放大，长按保存';
                left.appendChild(tip);
            }

            const right = document.createElement('div');
            right.className = 'qr-code-right';
            window._lastGeneratedProductId = String(productId || '');
            window._lastGeneratedLink = qrUrl;

            const escapedPid = window._lastGeneratedProductId.replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const pidHtml = escapedPid.split(',').map(function (s) { return '<span class="pid-item">' + s.trim() + '</span>'; }).join('');

            const pidPanelHtml = lineMode ? '' :
                '<div class="product-id-panel">' +
                    '<span class="pid-label">当前商品id</span>' +
                    '<span class="pid-value">' + pidHtml + '</span>' +
                    '<div class="pid-btn-group">' +
                        '<button type="button" class="copy-id-btn" onclick="copyProductId()">复制</button>' +
                        '<button type="button" class="add-common-btn" onclick="addCurrentToCommonIds()" title="保存到常用 id">+常用</button>' +
                    '</div>' +
                '</div>';
            if (!lineMode) {
                right.innerHTML = pidPanelHtml +
                    '<div class="action-buttons">' +
                        (qrUrl ? '<button class="btn-taobao" onclick="openTaobaoApp(\'' + qrUrl + '\')">一键跳转淘宝</button>' : '') +
                        (qrUrl ? '<button class="btn-tmall" onclick="openTmallApp(\'' + qrUrl + '\')">一键跳转天猫</button>' : '') +
                    '</div>';
            }

            container.appendChild(left);
            if (!lineMode) container.appendChild(right);
            resultArea.innerHTML = '';
            resultArea.appendChild(container);
        }

        // ===== 主界面 tab：奖励页 / 线报页 =====
        var LINE_API = 'https://app.flshop.cn/api/line';
        var LINE_CACHE_KEY = 'huafei_line_cache_v1';
        var _lineItems = [];
        var _lineLoaded = false;
        var _lineKeyword = '';
        var _lineSearchTimer = null;
        var _lineInfo = {};
        var _lineBusyMode = null;   // null | 'manual' | 'silent'：手动刷新与静默刷新分开标记
        var _lineSilentCtrl = null; // 当前静默刷新的 AbortController，供手动点击打断接管

        // 本地缓存：线报 10 分钟才更新一次，缓存到手机本地，打开秒显示、断网也能看
        function readLineCache() {
            try {
                var raw = localStorage.getItem(LINE_CACHE_KEY);
                if (!raw) return null;
                var c = JSON.parse(raw);
                if (c && Array.isArray(c.items) && c.items.length) return c;
            } catch (e) { }
            return null;
        }
        function writeLineCache(items, info) {
            try {
                localStorage.setItem(LINE_CACHE_KEY, JSON.stringify({
                    items: items,
                    updatedAt: (info && info.updatedAt) || 0
                }));
            } catch (e) { }
        }

        function initMainTabs() {
            if (document.getElementById('tabReward')) return;
            var wrapper = document.querySelector('.wrapper');
            var tabs = document.getElementById('mainTabs');
            if (!wrapper || !tabs) return;

            var reward = document.createElement('div');
            reward.id = 'tabReward';
            reward.className = 'tab-page active';

            var node = tabs.nextElementSibling;
            var moving = [];
            while (node) { moving.push(node); node = node.nextElementSibling; }
            moving.forEach(function (n) { reward.appendChild(n); });

            var line = document.createElement('div');
            line.id = 'tabLine';
            line.className = 'tab-page';
            line.innerHTML =
                '<div class="line-search">' +
                    '<input type="search" id="lineSearch" placeholder="搜索关键词，如 纸巾 / 洗衣液" autocomplete="off" oninput="onLineSearch()">' +
                    '<button type="button" class="ls-clear" id="lineSearchClear" onclick="clearLineSearch()">×</button>' +
                '</div>' +
                '<div class="line-toolbar">' +
                    '<span class="lt-sub" id="lineSub"></span>' +
                    '<button type="button" class="line-refresh" id="lineRefreshBtn" onclick="loadLine(true)">刷新</button>' +
                '</div>' +
                '<div id="lineBody"></div>' +
                '<button type="button" class="line-new-pill" id="lineNewPill" onclick="lineShowPending()"></button>';

            wrapper.appendChild(reward);
            wrapper.appendChild(line);

            // 先用本地缓存秒开：有缓存就立即渲染，不等待网络
            var cached = readLineCache();
            if (cached) {
                _lineItems = (cached.items || []).filter(function (it) { return it && (it.tpwd || it.url); });
                _lineInfo = { updatedAt: cached.updatedAt, source: 'cache' };
                if (_lineItems.length) renderLineList();
            }
        }

        function switchMainTab(name) {
            initMainTabs();
            Array.prototype.forEach.call(document.querySelectorAll('.main-tab'), function (b) {
                b.classList.toggle('active', b.getAttribute('data-tab') === name);
            });
            var r = document.getElementById('tabReward'), l = document.getElementById('tabLine');
            if (r) r.classList.toggle('active', name === 'reward');
            if (l) l.classList.toggle('active', name === 'line');
            if (name === 'line') {
                connectLineRealtime();
                if (_linePending) lineShowPending();
                if (!_lineLoaded) {
                    _lineLoaded = true;
                    // 有本地缓存：先显示缓存（已在 initMainTabs 渲染），后台静默刷新；无缓存才等待
                    if (_lineItems.length) { loadLine(false, true); }
                    else { loadLine(false, false); }
                }
            } else {
                disconnectLineRealtime();
            }
            try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
        }

        function lineTimeText(ts) {
            if (!ts) return '';
            var d = new Date(ts), p = function (n) { return String(n).padStart(2, '0'); };
            return p(d.getHours()) + ':' + p(d.getMinutes()) + ' 更新';
        }

        // 从线报文案里提取作者标注的「到手价」。
        // 作者文案的写法很杂：💰25 / 25💰 / 到手25 / 到手25元 / 付13.8返2🧧=💰11.8 等。
        // 原则：优先取明确标注的「到手价」，其次取商品名后紧跟的 💰 价；
        //       排除单价（X/斤、X/件、X/盒）和凑单子项的价格（接口价反而更可信）。
        function extractLinePrice(it) {
            var t = (it && (it.text || it.raw)) || '';
            // 去掉淘口令占位和换行，避免干扰
            t = t.replace(/\[淘口令请转链\]/g, ' ').replace(/[\r\n]+/g, ' ');
            var m;

            // 1) 明确「到手价」：到手💰X / 到手=X元 / 到手X元 / 到手X💰 / 到手=X💰
            m = t.match(/到手\s*[=]?\s*[💰💲🤑]?\s*(\d+(?:\.\d+)?)\s*(?:元|💰|💲|🤑)?/);
            if (m && Number(m[1]) > 0) return m[1];

            // 2) 算式结果：付X-返Y🧧=💰Z / 付X送Y卡=Z元 —— 取等号后的最终价
            m = t.match(/[=＝]\s*[💰💲🤑]?\s*(\d+(?:\.\d+)?)\s*(?:元)?/);
            if (m && Number(m[1]) > 0) return m[1];

            // 3) 💰 紧跟数字（图标在前）：💰25 —— 排除单价「💰1.7/斤」「💰11.3元/支」
            //    先完整取出数字（含小数），再判断其后是否跟单价单位（元/斤、/件 等）。
            var unitRe = /^\s*(?:元)?\s*[\/／]\s*(?:斤|件|盒|条|包|袋|支|桶|瓶|个)/;
            var re = /[💰💲🤑]\s*(\d+(?:\.\d+)?)/g;
            var found = null, mm, tail, before;
            while ((mm = re.exec(t)) !== null) {
                before = t.slice(0, mm.index);
                if (/\d\s*$/.test(before)) continue;        // 💰前紧跟数字→后置图标（如 135.9💰2J级），不当作"图标在前"
                tail = t.slice(mm.index + mm[0].length);
                if (!unitRe.test(tail)) found = mm[1];      // 非单价才计入
            }
            if (found && Number(found) > 0) return found;

            // 4) 数字紧跟💰（图标在后）：87💰 / 2.9💰 —— 排除「0~2💰」这类区间/规格价
            m = t.match(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*[💰💲🤑]/);
            if (m && Number(m[1]) > 0) return m[1];

            // 5) 「X元」写法：到手13.5元 / 11元 —— 排除单价「X元/斤」和门槛「满90元」
            var reYuan = /(\d+(?:\.\d+)?)\s*元(?![/\／](?:斤|件|盒|条|包|袋|支|桶|瓶|个)|减)/g;
            var fy = null;
            while ((mm = reYuan.exec(t)) !== null) { fy = mm[1]; }
            if (fy && Number(fy) > 0) return fy;

            return '';
        }

        // 决定线报最终显示的价格：文案到手价优先；接口价仅作兜底且过滤负数（原价−券额可能为负）。
        // 凑单子项（"加购一起拍"）用接口价更可信；其余一律优先信作者文案。
        function displayLinePrice(it) {
            var textPrice = extractLinePrice(it);
            var t = (it && (it.text || it.raw)) || '';
            var isSubItem = /凑[単单]商品|加购一起拍/.test(t.slice(0, 30));
            // 多规格商品（如"108.9💰J级 135.9💰2J级"多个档位）：文案价只代表某一档，回退接口价更稳妥
            var priceTags = (t.match(/[💰💲🤑]/g) || []).length;
            var multiSpec = priceTags >= 3 && /\d+\s*[💰]\s*\d|级|规格|起/.test(t);
            if (textPrice && !isSubItem && !multiSpec) return textPrice;
            var api = it && it.price != null ? String(it.price).trim() : '';
            if (api && /^-?\d/.test(api) && Number(api) > 0) return api;   // 接口正数兜底
            return textPrice || '';                                        // 接口负价 → 退回文案价，再无则空
        }

        // 线报每条的发布时间：接口给的是 "YYYY-MM-DD HH:MM:SS"
        // 当天只显示 HH:MM，非当天显示 MM-DD HH:MM，紧凑且不跨天混淆
        function formatLineTime(str) {
            if (!str) return '';
            var m = String(str).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
            if (!m) return String(str);
            var y = +m[1], mo = m[2], d = m[3], hh = m[4], mm = m[5];
            var now = new Date();
            var p = function (n) { return String(n).padStart(2, '0'); };
            var today = now.getFullYear() + '-' + p(now.getMonth() + 1) + '-' + p(now.getDate());
            if ((y + '-' + mo + '-' + d) === today) return hh + ':' + mm;
            return mo + '-' + d + ' ' + hh + ':' + mm;
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initMainTabs);
        } else {
            initMainTabs();
        }

        async function loadLine(force, silent) {
            var body = document.getElementById('lineBody');
            var btn = document.getElementById('lineRefreshBtn');
            var sub = document.getElementById('lineSub');
            if (!body) return;
            // 修复「点刷新没反应」：静默刷新（切页/10分钟定时器触发，期间按钮仍显示可点）占锁时，
            // 手动点击不再被静默吞掉——打断静默请求并立即接管；手动刷新进行中按钮已是禁用态，不会产生点击
            if (_lineBusyMode) {
                if (silent || _lineBusyMode !== 'silent' || !_lineSilentCtrl) return;
                try { _lineSilentCtrl.abort(); } catch (e) { }
                // 等静默那次跑完 finally 释放锁（通常一帧内完成）
                for (var w = 0; w < 20 && _lineBusyMode; w++) await new Promise(function (r) { setTimeout(r, 25); });
                if (_lineBusyMode) return;
            }
            _lineBusyMode = silent ? 'silent' : 'manual';
            if (!silent) {
                if (btn) { btn.disabled = true; btn.textContent = force ? '刷新中' : '加载中'; }
                if (!_lineItems.length) body.innerHTML = '<div class="line-empty"><span class="spinner"></span>正在获取线报…</div>';
            }

            // 展示永远走 view（读 KV 快照，快），超时放宽到 15 秒，给弱网留余量
            var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            if (silent) _lineSilentCtrl = ctrl;
            var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { } }, 15000) : null;
            try {
                // 手动刷新：后台「发后即忘」触发真实拉取+转链（约 10 秒，后端写回 KV），
                // 绝不 await 它——否则必然撞上前端超时，误报「网络不稳」。
                if (force) {
                    fetch(LINE_API + '?mode=refresh&_r=' + Date.now(), { cache: 'no-store' })
                        .then(function (r) { return r.json(); })
                        .then(function (d) {
                            // 后台拉取完成后，把最新数据静默刷新到页面上（用户无需退出重进）
                            if (d && d.ok && Array.isArray(d.items)) {
                                var fresh = d.items.filter(function (it) { return it && (it.tpwd || it.url); });
                                if (fresh.length) {
                                    clearLinePending();
                                    _lineItems = fresh;
                                    _lineInfo = { updatedAt: d.updatedAt, source: d.source };
                                    writeLineCache(_lineItems, _lineInfo);
                                    renderLineList();
                                }
                            }
                        })
                        .catch(function () { }); // 后台失败不影响当前展示
                }

                // 非手动刷新：不带时间戳，允许浏览器/边缘短缓存（20s）命中，重复进入秒开；
                // 手动刷新：加时间戳并 no-store 绕过缓存，保证拿到最新。
                var viewUrl = LINE_API + '?mode=view' + (force ? '&_r=' + Date.now() : '');
                var resp = await fetch(viewUrl, force
                    ? { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined }
                    : { signal: ctrl ? ctrl.signal : undefined });
                var d = await resp.json();
                if (!d || !d.ok) throw new Error((d && d.error) || '接口异常');
                // 兜底过滤：券过期/下架的失效条目没有口令也没有链接，直接不显示（后端入库也会清）
                clearLinePending();
                _lineItems = (d.items || []).filter(function (it) { return it && (it.tpwd || it.url); });
                _lineInfo = { updatedAt: d.updatedAt, source: d.source };
                writeLineCache(_lineItems, _lineInfo); // 写入本地缓存，下次秒开
                renderLineList();
                if (force && !silent && sub && _lineInfo.source === 'cache') sub.textContent = '后台同步中，稍后自动更新';
            } catch (e) {
                if (!_lineItems.length) {
                    // 完全没有缓存：给中文提示，不暴露英文 Failed to fetch
                    body.innerHTML = '<div class="line-empty">暂时连不上线报<br><span style="font-size:12px;">请检查网络后点「刷新」重试</span></div>';
                } else if (sub && !silent) {
                    sub.textContent = '网络不稳，显示上次的线报';
                }
            } finally {
                if (timer) clearTimeout(timer);
                _lineBusyMode = null;
                _lineSilentCtrl = null;
                if (btn && !silent) { btn.disabled = false; btn.textContent = '刷新'; }
            }
        }

        // ===== 线报实时推送（WebSocket，复用 SYNC_HUB 的 huafei_line_feed 频道） =====
        // 后端线报入库有新内容时广播 {type:'line', at, added, rev}，收到后后台拉一次 view 并更新；
        // WS 不可用（老 WebView / 网络受限）时自动退回每 60 秒检查一次版本（仅线报页可见时）。
        var _lineWs = null, _lineWsActive = false, _lineWsRetry = 0;
        var _lineWsRetryTimer = null, _lineWsPingTimer = null, _lineWsLastPong = 0;
        var _lineWsPullTimer = null;
        var _linePushBusy = false;
        var _linePending = null;   // {items, updatedAt, source, added}：用户下滑阅读时暂存，点提示条再应用

        function lineWsUrl() {
            var h = location.host || 'app.flshop.cn';
            var proto = (location.protocol === 'http:') ? 'ws://' : 'wss://';
            return proto + h + '/api/line/ws';
        }

        function clearLinePending() {
            _linePending = null;
            var pill = document.getElementById('lineNewPill');
            if (pill) pill.classList.remove('show');
        }

        function applyLineData(items, info, added) {
            _lineItems = items || [];
            _lineInfo = { updatedAt: (info && info.updatedAt) || 0, source: (info && info.source) || 'cache' };
            writeLineCache(_lineItems, _lineInfo);
            clearLinePending();
            if (_lineLoaded) renderLineList();
            if (added > 0) showToast('已更新 ' + added + ' 条新线报', 2000);
            else showToast('线报已更新', 1600);
        }

        function lineShowPending() {
            if (!_linePending) return;
            var p = _linePending;
            _linePending = null;
            _lineItems = p.items;
            _lineInfo = { updatedAt: p.updatedAt || 0, source: p.source || 'cache' };
            writeLineCache(_lineItems, _lineInfo);
            var pill = document.getElementById('lineNewPill');
            if (pill) pill.classList.remove('show');
            renderLineList();
            try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
        }

        async function fetchLineLatest(bypassEdge) {
            if (_linePushBusy) return;
            var body = document.getElementById('lineBody');
            if (!body) return;
            _linePushBusy = true;
            try {
                // 推送/回前台对齐时带 _r 绕过 20s 边缘缓存，保证拿到刚写入的最新数据
                var url = LINE_API + '?mode=view' + (bypassEdge ? '&_r=' + Date.now() : '');
                var resp = await fetch(url, bypassEdge ? { cache: 'no-store' } : {});
                var d = await resp.json();
                if (!d || !d.ok) return;
                var fresh = (d.items || []).filter(function (it) { return it && (it.tpwd || it.url); });
                if (!fresh.length) return;
                var prevAt = Number(_lineInfo && _lineInfo.updatedAt) || 0;
                var nextAt = Number(d.updatedAt) || 0;
                var prevTop = (_lineItems[0] && _lineItems[0].id) || '';
                var nextTop = (fresh[0] && fresh[0].id) || '';
                if (nextAt <= prevAt && nextTop === prevTop && fresh.length === _lineItems.length) return; // 没有变化
                var added = (d.added != null) ? d.added : 0;
                // 用户正在下滑阅读：不打断，显示顶部提示条；在顶部则直接刷新列表
                var scrolled = (window.pageYOffset || document.documentElement.scrollTop || 0) > 140;
                if (scrolled && _lineItems.length) {
                    _linePending = { items: fresh, updatedAt: nextAt, source: d.source, added: added };
                    var pill = document.getElementById('lineNewPill');
                    if (pill) {
                        pill.textContent = (added > 0 ? '有 ' + added + ' 条新线报' : '线报有更新') + '，点击查看';
                        pill.classList.add('show');
                    }
                } else {
                    applyLineData(fresh, { updatedAt: nextAt, source: d.source }, added);
                }
            } catch (e) {
            } finally {
                _linePushBusy = false;
            }
        }

        function onLinePushed(m) {
            if (_lineWsPullTimer) clearTimeout(_lineWsPullTimer);
            // 后端可能连续入库多条，合并成一次拉取
            _lineWsPullTimer = setTimeout(function () {
                _lineWsPullTimer = null;
                fetchLineLatest(true);
            }, 350);
        }

        function connectLineRealtime() {
            if (typeof WebSocket === 'undefined') return;
            var tab = document.getElementById('tabLine');
            if (!tab || !tab.classList.contains('active')) return;
            if (document.visibilityState === 'hidden') return;
            if (_lineWs && (_lineWs.readyState === 0 || _lineWs.readyState === 1)) return;
            if (_lineWsRetryTimer) { clearTimeout(_lineWsRetryTimer); _lineWsRetryTimer = null; }
            var ws;
            try { ws = new WebSocket(lineWsUrl()); } catch (e) { scheduleLineWsRetry(); return; }
            _lineWs = ws;
            ws.onopen = function () {
                if (_lineWs !== ws) return;
                _lineWsActive = true;
                _lineWsRetry = 0;
                _lineWsLastPong = Date.now();
                if (_lineWsPingTimer) clearInterval(_lineWsPingTimer);
                _lineWsPingTimer = setInterval(function () {
                    try { if (_lineWs && _lineWs.readyState === 1) _lineWs.send('{"type":"ping"}'); } catch (e) {}
                    // 死连接看门狗：切网/休眠时浏览器常不触发 onclose
                    if (Date.now() - _lineWsLastPong > 75000) {
                        _lineWsRetry = 0;
                        try { _lineWs && _lineWs.close(); } catch (e) {}
                        fetchLineLatest(true);
                    }
                }, 25000);
                // 建连期间可能错过广播，对齐一次
                fetchLineLatest(true);
            };
            ws.onmessage = function (ev) {
                if (_lineWs !== ws) return;
                try {
                    var m = JSON.parse(ev.data || '{}');
                    if (!m) return;
                    if (m.type === 'pong') { _lineWsLastPong = Date.now(); return; }
                    if (m.type === 'line') { _lineWsLastPong = Date.now(); onLinePushed(m); }
                } catch (e) {}
            };
            ws.onclose = function () {
                if (_lineWs === ws) {
                    _lineWs = null;
                    _lineWsActive = false;
                    if (_lineWsPingTimer) { clearInterval(_lineWsPingTimer); _lineWsPingTimer = null; }
                    scheduleLineWsRetry();
                }
            };
            ws.onerror = function () {};
        }

        function scheduleLineWsRetry() {
            var tab = document.getElementById('tabLine');
            if (!tab || !tab.classList.contains('active')) return;
            if (document.visibilityState === 'hidden') return;
            if (_lineWsRetryTimer) clearTimeout(_lineWsRetryTimer);
            var delay = Math.min(30000, 1000 * Math.pow(2, Math.min(_lineWsRetry, 5)));
            _lineWsRetry++;
            _lineWsRetryTimer = setTimeout(function () {
                _lineWsRetryTimer = null;
                connectLineRealtime();
            }, delay);
        }

        function disconnectLineRealtime() {
            if (_lineWsRetryTimer) { clearTimeout(_lineWsRetryTimer); _lineWsRetryTimer = null; }
            if (_lineWsPingTimer) { clearInterval(_lineWsPingTimer); _lineWsPingTimer = null; }
            if (_lineWsPullTimer) { clearTimeout(_lineWsPullTimer); _lineWsPullTimer = null; }
            var ws = _lineWs;
            _lineWs = null;
            _lineWsActive = false;
            if (ws) {
                try { ws.onclose = null; ws.onmessage = null; ws.close(); } catch (e) {}
            }
        }

        // 兜底：WS 不可用/断开时，线报页可见状态下每 60 秒检查一次版本（只读 view，不触发后端采集）
        setInterval(function () {
            var l = document.getElementById('tabLine');
            if (!l || !l.classList.contains('active')) return;
            if (document.visibilityState !== 'visible') return;
            if (_lineWs && _lineWs.readyState === 1) return;
            fetchLineLatest(true);
        }, 60 * 1000);

        // 切回前台：重连推送并立即对齐一次最新数据
        document.addEventListener('visibilitychange', function () {
            var l = document.getElementById('tabLine');
            var active = l && l.classList.contains('active');
            if (document.hidden) {
                disconnectLineRealtime();
            } else if (active) {
                connectLineRealtime();
                if (_lineLoaded) fetchLineLatest(true);
            }
        });

        // 关键词过滤：空格分词，命中全部关键词才算（不区分大小写）
        function lineView() {
            var all = _lineItems.map(function (it, i) { return { it: it, i: i }; });
            var kw = (_lineKeyword || '').trim().toLowerCase();
            if (!kw) return all;
            var words = kw.split(/\s+/).filter(Boolean);
            return all.filter(function (o) {
                var hay = ((o.it.text || '') + ' ' + (o.it.title || '') + ' ' + (o.it.tpwd || '')).toLowerCase();
                return words.every(function (w) { return hay.indexOf(w) >= 0; });
            });
        }

        function onLineSearch() {
            clearTimeout(_lineSearchTimer);
            _lineSearchTimer = setTimeout(function () {
                var el = document.getElementById('lineSearch');
                _lineKeyword = el ? el.value : '';
                renderLineList();
            }, 150);
        }

        function clearLineSearch() {
            var el = document.getElementById('lineSearch');
            if (el) { el.value = ''; el.focus(); }
            _lineKeyword = '';
            renderLineList();
        }

        function updateLineSub(hit) {
            var sub = document.getElementById('lineSub');
            if (!sub) return;
            var parts = [];
            var kw = (_lineKeyword || '').trim();
            parts.push(kw ? '命中 ' + hit + ' / 共 ' + _lineItems.length + ' 条' : _lineItems.length + ' 条');
            if (_lineInfo.updatedAt) parts.push(lineTimeText(_lineInfo.updatedAt));
            if (_lineInfo.source === 'cache') parts.push('缓存');
            sub.textContent = parts.join(' · ');
        }

        // 线报图代理：走自有 CF 域名，绕开图源小厂 CDN 在部分网络下的加载失败。
        // w=缩略图宽度：缩略图只要 200px（≈4KB），点开放大才拉原图（≈70KB），首屏快 16 倍。
        function liPicUrl(u, w) {
            return 'https://app.flshop.cn/api/img?u=' + encodeURIComponent(String(u || '')) + (w ? '&w=' + w : '');
        }

        function renderLineList() {
            var body = document.getElementById('lineBody');
            if (!body) return;
            if (!_lineItems.length) {
                body.innerHTML = '<div class="line-empty">暂无线报<br><span style="font-size:12px;">点「刷新」再试一次</span></div>';
                updateLineSub(0);
                return;
            }

            var list = lineView();
            if (!list.length) {
                body.innerHTML = '<div class="line-empty">没有找到含「' + escapeHtml(_lineKeyword.trim()) + '」的线报<br><span style="font-size:12px;">换个关键词试试</span></div>';
                updateLineSub(0);
                return;
            }

            body.innerHTML = list.map(function (o) {
                var it = o.it, i = o.i;
                // 图源直连为主（实测 0.1-0.3s，CORS 全开，可保存图库）；部分网络加载失败时
                // onerror 自动回退同源图片代理 /api/img?w=200（CF 边缘缓存），代理也失败才隐藏占位。
                var pic = it.pic
                    ? '<img class="li-pic li-pic-zoom" src="' + escapeHtml(it.pic) + '" data-pic="' + escapeHtml(it.pic) + '" data-fb="' + escapeHtml(liPicUrl(it.pic, 200)) + '" alt="线报配图" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="if(this.dataset.fb){this.src=this.dataset.fb;this.dataset.fb=\'\';}else{this.style.visibility=\'hidden\'}">'
                    : '<div class="li-pic"></div>';
                return '<div class="line-item" data-i="' + i + '">' +
                    pic +
                    '<div class="li-main">' +
                        '<div class="line-text">' + escapeHtml(it.text || '') + '</div>' +
                        '<div class="line-meta">' +
                            (displayLinePrice(it) ? '<span class="line-price">¥' + escapeHtml(displayLinePrice(it)) + '</span>' : '') +
                            (it.tpwd ? '<span class="line-tpwd">' + escapeHtml(it.tpwd) + '</span>' : '') +
                            (it.sub ? '<span class="line-badge">凑单</span>' : '') +
                            (it.time ? '<span class="line-time">' + escapeHtml(formatLineTime(it.time)) + '</span>' : '') +
                        '</div>' +
                    '</div>' +
                    '<div class="line-acts">' +
                        (it.tpwd ? '<button type="button" class="la-copy" onclick="copyLineItem(' + i + ')">复制</button>' : '') +
                        (it.url ? '<button type="button" class="la-tb" onclick="lineItemJumpTB(' + i + ')">跳转TB</button>' : '') +
                        (it.url ? '<button type="button" class="la-qr" onclick="lineItemToQR(' + i + ')">二维码</button>' : '') +
                    '</div>' +
                '</div>';
            }).join('');
            updateLineSub(list.length);

            Array.prototype.forEach.call(body.querySelectorAll('.line-item'), function (el) {
                var i = parseInt(el.getAttribute('data-i'), 10);
                var timer = null, moved = false;
                el.addEventListener('touchstart', function (e) {
                    if (e.target.closest('.li-pic-zoom')) return; // 缩略图不触发长按复制
                    moved = false; timer = setTimeout(function () { if (!moved) copyLineItem(i); }, 600);
                }, { passive: true });
                el.addEventListener('touchmove', function () { moved = true; clearTimeout(timer); }, { passive: true });
                el.addEventListener('touchend', function () { clearTimeout(timer); });
                el.addEventListener('click', function (e) {
                    if (e.target.closest('button')) return;
                    var zp = e.target.closest('.li-pic-zoom');
                    if (zp) { openPicPreview(zp.getAttribute('data-pic') || zp.src); return; } // 点缩略图只放大
                    el.classList.toggle('expanded');
                });
            });
        }

        function copyLineItem(i) {
            var it = _lineItems[i];
            if (!it) return;
            copyToClipboard(it.text || '');
        }

        function closeLineToast() {
            var t = document.getElementById('lineToast');
            if (t) t.classList.remove('show');
        }

        function lineItemJumpTB(i) {
            var it = _lineItems[i];
            if (!it || !it.url) { alert('这一条没有转链成功，可以复制文案手动处理'); return; }
            openTaobaoApp(it.url);
        }

        async function lineItemToQR(i) {
            var it = _lineItems[i];
            if (!it || !it.url) { alert('这一条没有转链成功，可以长按复制文案手动处理'); return; }
            var toast = document.getElementById('lineToast');
            var body = document.getElementById('toastBody');
            body.innerHTML = '<p class="loading-hint"><span class="spinner"></span>正在生成二维码…</p>';
            toast.classList.add('show');

            // 线报弹窗：不解析数字ID，不显示商品id面板，也不放跳转按钮（跳转已移到列表页）
            body.innerHTML = '';
            await renderQrResultCard(body, it.url, '线报', '', true);
        }

        // ===== 签名高可用：自动重试 + 本地缓存兜底 =====
        // 同一 key+pid 的签名在服务端 24h 内验签有效；缓存条目按 ts 判 20h 内可用，留足余量。
        // 接口偶发不可用（网络抖动/CDN 抖动）时重试覆盖；连挂 3 次时用缓存兜底（签名仍合法，不泄露密钥）。
        var SIGN_CACHE_KEY = 'app_sign_cache';
        function _readSignCache(key, pid) {
            try {
                var raw = JSON.parse(localStorage.getItem(SIGN_CACHE_KEY) || '{}') || {};
                var it = raw[key + ':' + pid];
                if (it && it.ts && it.sig && (Date.now() - Number(it.ts)) < 20 * 3600 * 1000) return it;
            } catch (e) {}
            return null;
        }
        function _writeSignCache(key, pid, ts, sig) {
            try {
                var raw = {};
                try { raw = JSON.parse(localStorage.getItem(SIGN_CACHE_KEY) || '{}') || {}; } catch (e) {}
                raw[key + ':' + pid] = { ts: String(ts), sig: sig };
                var ks = Object.keys(raw);
                if (ks.length > 80) {   // 控制体积：超出删最旧的
                    ks.sort(function(a, b) { return Number(raw[a].ts || 0) - Number(raw[b].ts || 0); });
                    while (ks.length > 80) { delete raw[ks.shift()]; }
                }
                localStorage.setItem(SIGN_CACHE_KEY, JSON.stringify(raw));
            } catch (e) {}
        }
        // ==== 签名服务临时开关 ====
        // false = 暂时关闭：生成二维码不再请求签名服务（解析走本地通道，秒出），
        //         扫码中转端 /r/ 同步不验签（后端 r/[key].js 里同名开关一起关）。
        // true  = 恢复签名：回到「合并请求签名 + 扫码验签」原流程。
        // 只改这一个值再发布即可，签名相关代码全部保留、未删除。
        var SIGN_SERVICE_ENABLED = false;

        async function getSignWithRetry(key, pid) {
            // 提速①：缓存前置。同 key+pid 的签名 24h 内有效、缓存按 20h 判定，
            // 命中即直接返回，跳过公网往返（同一商品重复生成时瞬时完成）。
            var cached = _readSignCache(key, pid);
            if (cached) return cached;
            // 提速②：单次超时 6s→3s、重试间隔 600/1200ms→300/600ms。
            // CF Pages 正常响应 <500ms，3s 足够宽松；全部失败仍用缓存兜底。
            for (var attempt = 0; attempt < 3; attempt++) {
                const ctl = new AbortController();
                const timer = setTimeout(function() { ctl.abort(); }, 3000);
                try {
                    const resp = await fetch('https://app.flshop.cn/api/sign?key=' + encodeURIComponent(key) + '&pid=' + encodeURIComponent(pid), { cache: 'no-store', signal: ctl.signal });
                    const d = await resp.json();
                    if (d && d.success && d.ts && d.sig) {
                        _writeSignCache(key, pid, d.ts, d.sig);
                        return d;
                    }
                } catch (e) { /* 网络异常 → 重试 */ }
                finally { clearTimeout(timer); }
                if (attempt < 2) await new Promise(function(r) { setTimeout(r, 300 * (attempt + 1)); });
            }
            return _readSignCache(key, pid);   // 三次全失败 → 本地缓存兜底
        }

        // 合并请求：一次往返完成「解析 pid + 服务端签名存证」，返回 pid。
        // 二维码只带 pid（不含 ts/sig），签名留在服务端 KV，扫码时由中转服务读取验签。
        async function resolveAndSign(btnKey, productLink) {
            // 解析结果本地缓存命中时，仍需走一次合并接口以确保服务端存证存在；
            // 但可用缓存给服务端做 pid 提示，减少重复解析成本（服务端会复用近期签名）。
            for (var attempt = 0; attempt < 3; attempt++) {
                const ctl = new AbortController();
                const timer = setTimeout(function() { ctl.abort(); }, 12000);
                try {
                    const resp = await fetch('https://app.flshop.cn/api/resolve-sign?url=' + encodeURIComponent(productLink) + '&key=' + encodeURIComponent(btnKey), { cache: 'no-store', signal: ctl.signal });
                    const d = await resp.json();
                    if (d && d.ok && d.pid) {
                        return { ok: true, pid: String(d.pid) };
                    }
                    // 明确解析失败（pid not found / timeout）：不重试解析无意义，直接失败
                    if (d && d.ok === false && /not found|timeout|Missing/i.test(d.error || '')) {
                        return { ok: false, error: d.error || '解析失败' };
                    }
                } catch (e) { /* 网络异常 → 重试 */ }
                finally { clearTimeout(timer); }
                if (attempt < 2) await new Promise(function(r) { setTimeout(r, 500 * (attempt + 1)); });
            }
            return { ok: false, error: '签名服务暂不可用' };
        }

        async function generateQRCodes(quantity, baseUrl, autoLabel, btnKey, skipCount, plain) {
            // 获取用户输入的淘口令/分享文本和自定义文字
            const productLink = document.getElementById('productLink').value.trim();
            const userCustomText = document.getElementById('customText').value.trim();

            // 检查输入是否为空
            if (!productLink) {
                alert('请先输入淘口令或分享文本');
                return;
            }

            const resultArea = document.getElementById('resultArea');
            scrollResultIntoView();
            resultArea.innerHTML = '<p class="loading-hint"><span class="spinner"></span>正在解析淘口令并生成，请稍候...</p>';

            // 是否走「需签名」的中转模式：入口区/秒杀区/百补区等 /r/ 按钮。
            // self_ 老中转(/h/)、plain、无 btnKey 都不需要签名，沿用原解析。
            // 签名服务临时关闭时（SIGN_SERVICE_ENABLED=false）一律走无签名解析通道。
            const needSign = SIGN_SERVICE_ENABLED && !!(btnKey && btnKey.indexOf('self_') !== 0 && !plain);
            const parseStart = Date.now();
            let productId;
            if (needSign) {
                // 合并请求：一次往返完成「解析 pid + 服务端签名存证」，二维码只带 pid
                const rs = await resolveAndSign(btnKey, productLink);
                if (!rs.ok) {
                    resultArea.innerHTML = '<p style="color: var(--error-text);">生成失败：' + escapeHtml(rs.error || '无法获取商品ID') + '</p><p style="font-size:12px;color:#999;">可能原因：① 网络不稳定；② 输入的不是有效的淘口令或商品链接；③ 签名服务暂不可用。请检查网络后重试。</p>';
                    return;
                }
                productId = rs.pid;
            } else {
                // 无需签名的场景：直接 id / 淘口令解析 / 链接提取
                productId = await resolveProductId(productLink);
            }
            // 提速③：若解析过快（如直接输入商品id），保证“正在解析”至少可见约 200ms（原 500ms），避免一闪而过让用户以为没反应
            const elapsed = Date.now() - parseStart;
            if (elapsed < 200) {
                await new Promise(function(r) { setTimeout(r, 200 - elapsed); });
            }

            if (!productId) {
                resultArea.innerHTML = '<p style="color: var(--error-text);">解析失败：无法获取商品ID</p><p style="font-size:12px;color:#999;">可能原因：① 网络不稳定，代理请求失败；② 输入的不是有效的淘口令或商品链接；③ 淘宝短链已失效。请检查网络后重试。</p>';
                return;
            }

            try {
                // === 中转重定向模式（默认占位，未配置时自动回退到直出真实链接）===
                // 二维码只编码“你的中转域名/令牌”，真实淘宝链接由中转服务按 btnKey 映射，
                // 返回轻量 HTML 中转页；页面内用 tbopen:// 官方 Deep Link 唤起淘宝 App。
                // 扫码看不到完整 URL；改链接只需改中转服务配置，无需改本文件、也无需重打包 APK。
                const REDIRECT_BASE = 'https://app.flshop.cn'; // ← 中转服务域名（Pages Functions 自动从在线文档同步按钮链接，国内访问稳定）
                const REDIRECT_ORIGIN = REDIRECT_BASE.replace(/\/+$/, '');
                // 结果区跳转 / 兜底始终用真实完整链接（本机直接唤起 App，不依赖中转页）
                const directUrl = replaceIdInUrl(baseUrl, productId);
                let fullContent;
                if (btnKey && REDIRECT_BASE.indexOf('YOUR-WORKER') === -1 && !plain) {
                    // 中转模式：把商品id 作为 pid 传给中转服务，由服务端拼回真实链接并返回中转页
                    // 自定义链接（self_ 开头）走 huafei-redirect-pages 的 /h/ 中转（GET 跳转，WebView 内可用）
                    // 后端已统一迁移至 huafei-redirect-pages，与文档同域闭环
                    let redirectOrigin = REDIRECT_ORIGIN;
                    let pathPrefix = '/r/';
                    if (btnKey.indexOf('self_') === 0) {
                        redirectOrigin = 'https://app.flshop.cn';
                        pathPrefix = '/h/';
                    }
                    // pid 绑定签名已由 resolveAndSign 在服务端存证；二维码只带 pid，
                    // 不含 ts/sig（签名留后端，扫码时中转服务读 KV 验签，防改 pid 不变）
                    if (pathPrefix === '/r/') {
                        fullContent = redirectOrigin + pathPrefix + encodeURIComponent(btnKey) + '?pid=' + encodeURIComponent(productId);
                    } else if (pathPrefix === '/h/') {
                        // self_ 老中转（功能已删，仅保留兼容）：/h/ 不验签
                        fullContent = redirectOrigin + pathPrefix + encodeURIComponent(btnKey) + '?pid=' + encodeURIComponent(productId);
                    } else {
                        resultArea.innerHTML = '<p class="loading-hint">⚠️ 生成失败，二维码未生成，请检查网络后重试</p>';
                        return;
                    }
                } else {
                    // 兜底：直接编码真实淘宝链接（未配置中转服务时）
                    fullContent = directUrl;
                }
                // 生成二维码（中转模式下二维码内容为你的中转地址，不含任何淘宝参数）
                await ensureQRCode();
                const qrCodeDataURL = await QRCode.toDataURL(fullContent, {
                    width: 256,
                    height: 256,
                    errorCorrectionLevel: 'M',
                    colorDark: "#000000",
                    colorLight: "#FFFFFF"
                });

                // 保存生成的链接与商品ID供后续使用
                window._lastGeneratedLink = fullContent;
                window._lastGeneratedProductId = productId;

                // 增加按钮使用次数（自定义链接 key 不计入统计，无角标；skipCount=true 同样不计数）
                if (btnKey && !skipCount && btnKey.indexOf('self_') !== 0) {
                    incrementUsageCount(btnKey);
                }

                // 同步使用次数到悬浮窗
                syncUsageToFloat();

                // 拼接二维码上方文字：自定义文字 + 两个空格 + 自动标签
                let displayText = autoLabel || '';
                if (userCustomText) {
                    displayText = userCustomText + '  ' + (autoLabel || '');
                }

                // 创建一个用于显示结果的容器
                const container = document.createElement('div');
                container.className = 'qr-code-container';

                // 长按保存提示
                const saveTip = document.createElement('div');
                saveTip.className = 'long-press-tip';
                saveTip.textContent = '点击放大，长按保存';

                // 创建操作按钮区域
                const actionButtons = document.createElement('div');
                actionButtons.className = 'action-buttons';

                // 始终创建带文字的二维码（至少包含自动标签）
                currentQRCodeWithTextCanvas = await createQRCodeWithText(qrCodeDataURL, displayText);

                const mergedImg = document.createElement('img');
                mergedImg.className = 'qr-thumb';
                mergedImg.src = currentQRCodeWithTextCanvas.toDataURL('image/png');
                mergedImg.alt = '带文字图片';
                mergedImg.style.webkitTouchCallout = 'none';

                // 点击放大预览（用高清原图）
                mergedImg.addEventListener('click', function() {
                    openQRPreview(currentQRCodeWithTextCanvas.toDataURL('image/png'));
                });

                // 长按保存：APK 用原生保存到图库，浏览器弹出系统菜单（含"保存图片"选项）
                mergedImg.addEventListener('contextmenu', function(e) {
                    if (isInApp) {
                        e.preventDefault();
                    }
                });
                let longPressTimer;
                mergedImg.addEventListener('touchstart', function(e) {
                    longPressTimer = setTimeout(function() {
                        if (isInApp && NativeBridge.saveImage) {
                            if (confirm('是否保存图片到图库？')) {
                                NativeBridge.saveImage(currentQRCodeWithTextCanvas.toDataURL('image/png'));
                            }
                        }
                    }, 600);
                });
                mergedImg.addEventListener('touchend', function() { clearTimeout(longPressTimer); });
                mergedImg.addEventListener('touchmove', function() { clearTimeout(longPressTimer); });

                // 左侧：二维码 + 长按提示
                const qrLeft = document.createElement('div');
                qrLeft.className = 'qr-code-left';
                qrLeft.style.textAlign = 'center';
                qrLeft.appendChild(mergedImg);
                qrLeft.appendChild(saveTip);

                // 右侧：操作区
                const qrRight = document.createElement('div');
                qrRight.className = 'qr-code-right';

                const escapedProductId = String(window._lastGeneratedProductId || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                // 按逗号拆分为独立片段：单id内部不换行，多id之间自动换行
                const productIdHtml = escapedProductId.split(',').map(function(s) {
                    return '<span class="pid-item">' + s.trim() + '</span>';
                }).join('');
                actionButtons.innerHTML = `
                    <div class="product-id-panel">
                        <span class="pid-label">当前商品id</span>
                        <span class="pid-value">${productIdHtml}</span>
                        <div class="pid-btn-group">
                            <button type="button" class="copy-id-btn" onclick="copyProductId()">复制</button>
                            <button type="button" class="add-common-btn" onclick="addCurrentToCommonIds()" title="保存到常用 id">+常用</button>
                        </div>
                    </div>
                    <button class="btn-taobao" onclick="openTaobaoApp('${directUrl}')">一键跳转淘宝</button>
                    <button class="btn-tmall" onclick="openTmallApp('${directUrl}')">一键跳转天猫</button>
                `;

                qrRight.appendChild(actionButtons);

                container.appendChild(qrLeft);
                container.appendChild(qrRight);

                // 更新结果区域（商品id 改为显示在右侧操作区面板中）
                resultArea.innerHTML = '';
                resultArea.appendChild(container);

                // 注：结果卡片的显示与滚动已在函数开头（写入“正在解析”提示时）完成，
                // 此处无需重复操作，避免重复声明与二次滚动抖动。

                // 自动跳转：根据复选框选择跳转对应APP（结果区始终用真实链接直跳）
                // fromAutoJump=true：iOS 下必然弹手势遮罩兜底，避免 setTimeout 落在手势
                // 新鲜度窗口内时 Safari 拦截 scheme 而无任何提示
                if (getAutoJumpEnabled()) {
                    setTimeout(function() { openTaobaoApp(directUrl, '', true); }, 300);
                } else if (getAutoJumpTmallEnabled()) {
                    setTimeout(function() { openTmallApp(directUrl, true); }, 300);
                }
            } catch (error) {
                console.error('生成失败:', error);
                resultArea.innerHTML = '<p style="color: var(--error-text);">生成过程中出现错误，请检查控制台。</p>';
            }
        }

        /* ==================== 隐藏入口：二维码工具（qrtool 风格） ==================== */
        // 进入方式（对外不可见）：
        //   ① 地址栏访问 index.html#qrtool 直接进入
        //   ② 连续点击页面标题"奖励汇总"三次（500ms 窗口内）进入
        (function () {
            // 注入标题样式：防长按选中文字/弹出系统菜单
            try {
                var st = document.createElement('style');
                st.textContent = '.header h1{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;}';
                document.head.appendChild(st);
            } catch (e) {}
            // ① hash 直达
            try {
                if (location.hash === '#qrtool') { location.replace('qrtool?v=' + Date.now()); return; }
            } catch (e) {}
            // ② 标题连点三次（兼容鼠标点击与移动端点击）
            var h1 = document.querySelector('.header h1');
            if (!h1) return;
            var clickCount = 0;
            var clickTimer = null;
            h1.addEventListener('click', function () {
                clickCount++;
                if (clickCount === 1) {
                    clickTimer = setTimeout(function () { clickCount = 0; clickTimer = null; }, 500);
                } else if (clickCount >= 3) {
                    if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
                    clickCount = 0;
                    if (navigator.vibrate) { try { navigator.vibrate(30); } catch (err) {} }
                    location.href = 'qrtool?v=' + Date.now();
                }
            });
            h1.addEventListener('contextmenu', function (e) { e.preventDefault(); });
        })();

    /* ==================== 账号同步系统 ==================== */
    const ACCOUNT_API_BASE = 'https://app.flshop.cn/account';
    const ACCOUNT_SESSION_KEY = 'huafei_account_session';

    // 使用 var 而非 let：避免加载期（selfSaveButtons/init 早于本声明执行）访问时的暂时性死区(TDZ)报错
    var _accountSession = null;     // { username, nickname, token }
    var _syncTimer = null;
    var _accountApplyingRemote = false;
    // —— 同步提速（参考 task-record-tool）：版本戳 + 内容指纹 + 轻量探测 + 空闲退避 ——
    var ACCOUNT_SYNC_META_KEY = 'huafei_account_sync_meta';
    var _syncMeta = { lastSync: 0, lastFp: '', dirty: false };
    var _probeTimer = null;
    var _probeIdle = 0;
    var _metaUnsupported = false;   // 后端无 /account/meta 时自动降级为全量拉
    var _pullInFlight = false;
    var _pushInFlight = false;
    // —— 实时推送（WebSocket，参考 task-record-tool 的 Durable Objects 方案）——
    var _rtWs = null, _rtActive = false, _rtRetry = 0;
    var _rtRetryTimer = null, _rtPingTimer = null;
    var _lastPongAt = 0;          // 最近一次收到服务端 pong 的时间（死连接看门狗）
    var _lastSelfUpdatedAt = 0;   // 自己最近一次成功上传的版本戳，用于忽略自触发广播
    try {
        var _sm = JSON.parse(localStorage.getItem(ACCOUNT_SYNC_META_KEY) || '{}');
        _syncMeta.lastSync = Number(_sm.lastSync) || 0;
        _syncMeta.lastFp = String(_sm.lastFp || '');
    } catch (e) {}
    function saveSyncMeta() {
        try { localStorage.setItem(ACCOUNT_SYNC_META_KEY, JSON.stringify(_syncMeta)); } catch (e) {}
    }

    function accountLoadSession() {
        try {
            const raw = localStorage.getItem(ACCOUNT_SESSION_KEY);
            if (raw) {
                const s = JSON.parse(raw);
                if (s && s.token) return s;
                // 不再做本地过期判断：token 由服务端签发且长期有效，
                // 本地若按 expiresAt 主动失效，会把存量的老会话误踢掉。
            }
        } catch (e) {}
        return null;
    }
    function accountSaveSession(s) {
        try { localStorage.setItem(ACCOUNT_SESSION_KEY, JSON.stringify(s)); } catch (e) {}
    }
    function accountClearSession() {
        try { localStorage.removeItem(ACCOUNT_SESSION_KEY); } catch (e) {}
    }
    function escapeHtml(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // 账号接口双域名：新旧域名是同一套 Pages 项目/同一份数据，哪个线路快用哪个
    var ACCOUNT_API_BASES = ['https://app.flshop.cn/account', 'https://huafei-redirect-pages.pages.dev/account'];
    var _accountBase = null;   // 首次请求竞速后记住较快的域名，后续请求直接用它

    function _accountReq(base, path, method, headers, body, signal) {
        return fetch(base + path, { method: method, headers: headers, body: body, signal: signal });
    }

    async function accountApi(path, opts) {
        opts = opts || {};
        const method = opts.method || 'GET';
        const headers = { 'Content-Type': 'application/json' };
        if (_accountSession && _accountSession.token) headers['Authorization'] = 'Bearer ' + _accountSession.token;
        // 幂等请求(GET)与登录可安全竞速；注册不竞速（避免重复创建）
        const canRace = (method === 'GET' || path === '/login') && path !== '/register';
        let resp = null;

        if (canRace && !_accountBase) {
            // 首次竞速：两个域名同时发，先用先到的，并记住较快的那个
            const ctrls = [];
            const tries = ACCOUNT_API_BASES.map(function (base) {
                const c = new AbortController(); ctrls.push(c);
                const timer = setTimeout(function () { try { c.abort(); } catch (e) {} }, 9000);
                return _accountReq(base, path, method, headers, opts.body, c.signal).then(function (r) {
                    clearTimeout(timer);
                    return { base: base, resp: r };
                });
            });
            try {
                const win = await Promise.any(tries);
                _accountBase = win.base;
                resp = win.resp;
            } catch (e) { /* 两个都失败，走下面兜底 */ }
            ctrls.forEach(function (c) { try { c.abort(); } catch (e) {} });
        }

        if (!resp) {
            const base = _accountBase || ACCOUNT_API_BASES[0];
            const ctrl = new AbortController();
            const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 3500);
            try {
                resp = await _accountReq(base, path, method, headers, opts.body, ctrl.signal);
            } catch (e) {
                // 超时/网络失败：若允许，切换到另一个域名重试一次
                const other = base === ACCOUNT_API_BASES[0] ? ACCOUNT_API_BASES[1] : ACCOUNT_API_BASES[0];
                clearTimeout(timer);
                if (canRace) {
                    _accountBase = other;
                    resp = await _accountReq(other, path, method, headers, opts.body);
                } else {
                    throw e;
                }
            } finally { clearTimeout(timer); }
        }

        let data = null;
        try { data = await resp.json(); } catch (e) {}
        // 登录接口本身的 401 是密码错误，不能当作会话过期处理（否则登录失败会误清除会话）
        const isAuthCall = /^\/(login|register)$/.test(path);
        if (resp.status === 401 && !isAuthCall && _accountSession) {
            handleSessionExpired();
        }
        return { status: resp.status, data: data };
    }

    // token 长期有效，不再有"30 天到期"。此兜底只处理服务端主动拒绝的场景
    // （如 token 被撤销、账号被删）：界面显示"已登录"却全部 401 时，明确提示重新登录，
    // 避免出现"看着登录着、改了按钮却没同步"的静默故障。
    var _sessionExpiringHandled = false;
    function handleSessionExpired() {
        if (_sessionExpiringHandled) return;
        _sessionExpiringHandled = true;
        accountClearSession();
        _accountSession = null;
        if (_probeTimer) { clearTimeout(_probeTimer); _probeTimer = null; }
        closeRealtime();
        accountRenderBtn();
        try {
            if (typeof showToast === 'function') showToast('登录状态已失效，请重新登录以继续同步', 6000);
        } catch (e) {}
        // 弹登录框让用户马上能重新登录（用户正在改按钮时尤其重要）
        setTimeout(function () {
            openAccountModal('login');
            var le = document.getElementById('loginErr');
            if (le) le.textContent = '登录状态已失效，请重新登录以继续同步自设按钮';
        }, 300);
    }

    function accountRenderBtn() {
        const btn = document.getElementById('accountBtn');
        if (!btn) return;
        if (_accountSession) {
            const nick = _accountSession.nickname || _accountSession.username || '?';
            btn.innerHTML = '<span class="avatar">' + escapeHtml(nick.slice(0, 1)) + '</span><span class="acc-name">' + escapeHtml(nick) + '</span>';
        } else {
            btn.innerHTML = '<span class="acc-name">登录</span>';
        }
    }

    function onAccountBtnClick() {
        const menu = document.getElementById('accountMenu');
        if (_accountSession) {
            if (!menu) return;
            const btn = document.getElementById('accountBtn');
            const r = btn.getBoundingClientRect();
            menu.style.top = (r.bottom + 8) + 'px';
            menu.style.right = (window.innerWidth - r.right) + 'px';
            menu.style.left = 'auto';
            menu.classList.toggle('show');
        } else {
            openAccountModal('login');
        }
    }

    document.addEventListener('click', function (e) {
        const menu = document.getElementById('accountMenu');
        if (!menu || !menu.classList.contains('show')) return;
        const btn = document.getElementById('accountBtn');
        if (e.target === btn || (btn && btn.contains(e.target)) || menu.contains(e.target)) return;
        menu.classList.remove('show');
    });

    function openAccountModal(tab) {
        const m = document.getElementById('accountModal');
        if (!m) return;
        m.style.display = 'flex';
        switchAccountTab(tab || 'login');
        const le = document.getElementById('loginErr'); if (le) le.textContent = '';
        const re = document.getElementById('regErr'); if (re) re.textContent = '';
    }
    function closeAccountModal() {
        const m = document.getElementById('accountModal');
        if (m) m.style.display = 'none';
    }
    function switchAccountTab(tab) {
        const isLogin = tab === 'login';
        const tl = document.getElementById('tabLogin'); if (tl) tl.classList.toggle('active', isLogin);
        const tr = document.getElementById('tabRegister'); if (tr) tr.classList.toggle('active', !isLogin);
        const lf = document.getElementById('loginForm'); if (lf) lf.style.display = isLogin ? 'flex' : 'none';
        const rf = document.getElementById('registerForm'); if (rf) rf.style.display = isLogin ? 'none' : 'flex';
    }

    function setBtnLoading(btnId, loading, text) {
        const b = document.getElementById(btnId);
        if (!b) return;
        b.disabled = !!loading;
        if (text) b.textContent = text;
    }

    async function doAccountRegister() {
        const user = (document.getElementById('regUser').value || '').trim();
        const pwd = document.getElementById('regPwd').value || '';
        const nick = (document.getElementById('regNick').value || '').trim();
        const errEl = document.getElementById('regErr');
        if (!/^\d{8,11}$/.test(user)) { errEl.textContent = '用户名须为 8-11 位数字'; return; }
        if (pwd.length < 6) { errEl.textContent = '密码至少 6 位'; return; }
        if (nick.length < 1 || nick.length > 20) { errEl.textContent = '昵称须为 1-20 个字符'; return; }
        errEl.textContent = '';
        setBtnLoading('regSubmit', true, '注册中...');
        try {
            const res = await accountApi('/register', { method: 'POST', body: JSON.stringify({ username: user, password: pwd, nickname: nick }) });
            if (res.status === 200 || res.status === 201) {
                await accountLoginInternal(user, pwd, nick, null);
            } else if (res.status === 409) {
                errEl.textContent = '该账号已存在，请直接登录';
                switchAccountTab('login');
            } else {
                errEl.textContent = (res.data && res.data.error) || '注册失败，请重试';
            }
        } catch (e) {
            errEl.textContent = '网络错误，请检查网络后重试';
        } finally {
            setBtnLoading('regSubmit', false, '注册并登录');
        }
    }

    async function doAccountLogin() {
        const user = (document.getElementById('loginUser').value || '').trim();
        const pwd = document.getElementById('loginPwd').value || '';
        const errEl = document.getElementById('loginErr');
        if (!/^\d{8,11}$/.test(user)) { errEl.textContent = '用户名须为 8-11 位数字'; return; }
        if (!pwd) { errEl.textContent = '请输入密码'; return; }
        errEl.textContent = '';
        setBtnLoading('loginSubmit', true, '登录中...');
        try {
            const res = await accountApi('/login', { method: 'POST', body: JSON.stringify({ username: user, password: pwd }) });
            if (res.status === 200 && res.data && res.data.token) {
                await accountLoginInternal(user, pwd, res.data.nickname, res.data.token, res.data.expiresAt);
            } else {
                errEl.textContent = (res.data && res.data.error) || '登录失败';
            }
        } catch (e) {
            errEl.textContent = '网络错误，请检查网络后重试';
        } finally {
            setBtnLoading('loginSubmit', false, '登录');
        }
    }

    async function accountLoginInternal(username, password, nickname, token, expiresAt) {
        if (!token) {
            const res = await accountApi('/login', { method: 'POST', body: JSON.stringify({ username: username, password: password }) });
            if (res.status !== 200 || !res.data || !res.data.token) {
                const le = document.getElementById('loginErr'); if (le) le.textContent = (res.data && res.data.error) || '登录失败';
                return;
            }
            token = res.data.token;
            nickname = res.data.nickname || nickname;
            expiresAt = res.data.expiresAt;
        }
        _sessionExpiringHandled = false;   // 新会话：重置过期处理标志
        _accountSession = { username: username, nickname: nickname || username, token: token, expiresAt: Number(expiresAt) || 0 };
        accountSaveSession(_accountSession);
        accountRenderBtn();
        closeAccountModal();
        await accountPullAfterLogin();
        scheduleProbe(1500);   // 登录即开始轻量探测，不必等切后台再回前台
        _rtRetry = 0; connectRealtime();   // 立即建立实时推送长连接
        if (typeof showToast === 'function') showToast('登录成功，欢迎 ' + (_accountSession.nickname || ''));
    }

    async function accountPullAfterLogin() {
        try {
            const res = await accountApi('/data');
            if (res.status === 200 && res.data) {
                const common = Array.isArray(res.data.commonIds) ? res.data.commonIds : [];
                const self = Array.isArray(res.data.selfButtons) ? res.data.selfButtons : [];
                if (common.length || self.length) {
                    _accountApplyingRemote = true;
                    if (typeof setCommonIds === 'function') setCommonIds(common);
                    applyRemoteSelf(self);
                    if (typeof renderCommonIdList === 'function') renderCommonIdList();
                    if (typeof selfRender === 'function') selfRender();
                    setTimeout(function () { _accountApplyingRemote = false; }, 800);
                } else {
                    scheduleSync(true); // 云端为空，用本地种子化
                }
            }
        } catch (e) {}
    }

    function applyRemoteSelf(self) {
        const norm = self.filter(function (b) { return b && b.id; }).map(function (b) {
            return { id: String(b.id), name: String(b.name || ''), url: String(b.url || ''), kind: (typeof selfDetectKind === 'function' ? selfDetectKind(String(b.url || '')) : 'url') };
        });
        // 直接落库并更新内存：不调用 selfSaveButtons，避免把「刚拉下来的远端数据」
        // 又当作本地改动排队上行，造成同步回环与无谓请求
        try { localStorage.setItem(SELF_STORAGE_KEY, JSON.stringify(norm.length ? norm : [])); } catch (e) {}
        if (typeof selfButtons !== 'undefined') selfButtons = norm.length ? norm : [];
    }

    function accountLogout() {
        const menu = document.getElementById('accountMenu');
        if (menu) menu.classList.remove('show');
        if (_probeTimer) { clearTimeout(_probeTimer); _probeTimer = null; }
        closeRealtime();
        _accountSession = null;
        accountClearSession();
        accountRenderBtn();
        if (typeof showToast === 'function') showToast('已退出登录');
    }

    function accountSyncNow() {
        const menu = document.getElementById('accountMenu');
        if (menu) menu.classList.remove('show');
        if (!_accountSession) { openAccountModal('login'); return; }
        scheduleSync(true);
        accountProbe();
        if (typeof showToast === 'function') showToast('已触发同步');
    }

    async function accountPullDown(force, minAt) {
        if (!_accountSession || _pullInFlight) return false;
        _pullInFlight = true;
        try {
            const res = await accountApi('/data');
            if (res.status === 200 && res.data) {
                // 广播已到但 KV 尚未追上（最终一致性）：版本戳落后就不应用，交给上层重试，避免拉到旧数据后误判"已同步"
                const cloudAt = Number(res.data.updatedAt) || 0;
                if (minAt && cloudAt < minAt) return false;
                const common = Array.isArray(res.data.commonIds) ? res.data.commonIds : [];
                const self = Array.isArray(res.data.selfButtons) ? res.data.selfButtons : [];
                const fp = JSON.stringify([common, self]);
                // 内容指纹一致 → 不做无谓的重渲染（高频探测时尤其重要）
                if (!force && fp === _syncMeta.lastFp) return false;
                if (!common.length && !self.length) return false;
                _accountApplyingRemote = true;
                if (typeof setCommonIds === 'function') setCommonIds(common);
                applyRemoteSelf(self);
                if (typeof renderCommonIdList === 'function') renderCommonIdList();
                if (typeof selfRender === 'function') selfRender();
                _syncMeta.lastFp = fp;
                const at = Number(res.data.updatedAt) || 0;
                if (at > _syncMeta.lastSync) _syncMeta.lastSync = at;
                _syncMeta.dirty = false;
                saveSyncMeta();
                setTimeout(function () {
                    _accountApplyingRemote = false;
                    // 应用远端期间若产生了本地改动，结束后立即补传，避免丢失
                    if (_syncMeta.dirty) doSyncUp();
                }, 300);
                return true;
            }
        } catch (e) {}
        finally { _pullInFlight = false; }
        return false;
    }

    // 轻量探测：优先 /account/meta（只回版本戳，几十字节）；后端没有该接口时自动降级
    // 到全量 GET /account/data（内部用指纹比较，数据不变化就不重渲染）。
    async function accountProbe() {
        if (!_accountSession || document.hidden || _accountApplyingRemote) return false;
        if (!_metaUnsupported) {
            try {
                const r = await accountApi('/meta');
                if (r.status === 404 || r.status === 405) _metaUnsupported = true;
                else if (r.status === 200 && r.data) {
                    const at = Number(r.data.updatedAt) || 0;
                    if (at > _syncMeta.lastSync) {
                        if (_syncMeta.dirty) await doSyncUp();   // 本机有未上传改动：先推后拉
                        await accountPullDown(true);
                        return true;
                    }
                    return false;
                }
            } catch (e) { /* 网络异常 → 走降级 */ }
        }
        if (_syncMeta.dirty) await doSyncUp();
        return await accountPullDown(false);
    }

    // 前台 5 秒探测一次；连续 12 次无变化退避到 15 秒；页面隐藏时停止。
    function scheduleProbe(delay) {
        if (_probeTimer) clearTimeout(_probeTimer);
        _probeTimer = setTimeout(async function () {
            if (!_accountSession) return;   // 已退出登录，停止轮询
            if (!document.hidden) {
                try {
                    const changed = await accountProbe();
                    _probeIdle = changed ? 0 : _probeIdle + 1;
                } catch (e) {}
            }
            // WS 已连接时轮询仅作兜底（10s，覆盖广播漏投/死连接窗口）；断开/不可用时恢复 5s~15s 主动探测
            scheduleProbe(_rtActive ? 10000 : (_probeIdle > 12 ? 15000 : 5000));
        }, delay || 5000);
    }

    // 广播到达后「追数据」：广播走 Durable Object 强一致、瞬间到达，但 /data 读的 KV 是最终一致，
    // 边缘节点可能还没同步到刚写入的版本。带指数退避重试，直到云端版本戳 >= 广播 at 才应用，
    // 否则可能读到旧数据、误判无变化，然后要等 60s 轮询才补上——这就是同步"很慢"的根因。
    async function probeUntilFresh(at) {
        if (!_accountSession || !at) { accountProbe(); return; }
        var delays = [0, 300, 800, 1600, 3000];   // 覆盖 KV 边缘传播窗口（通常 <1s）
        for (var i = 0; i < delays.length; i++) {
            if (delays[i]) await new Promise(function (r) { setTimeout(r, delays[i]); });
            if (_accountApplyingRemote || _pullInFlight) { await new Promise(function (r) { setTimeout(r, 300); }); }
            // 强制拉取 + 带最低版本戳：KV 未追上会返回 false，继续重试
            const ok = await accountPullDown(true, at);
            if (ok) return;   // 已应用到不早于广播的数据版本
        }
        // 兜底：重试用尽仍未拿到，走一次常规探测（乐观处理，不无限重试）
        accountProbe();
    }

    /* ============ 实时推送（WebSocket） ============
       连 wss://app.flshop.cn/account/ws?token=xxx。
       后端在 /account/data 写入成功后，通过 Durable Object 向该账号所有在线设备
       广播 {type:'changed',at}；本端收到即刻探测版本戳并拉取 —— 写入即刻到达。
       WS 不可用（老 WebView / 网络 / 服务未配置）时自动退回轮询，不影响原有功能。 */
    function connectRealtime() {
        if (!_accountSession || !_accountSession.token) return;
        if (_rtWs && (_rtWs.readyState === 0 || _rtWs.readyState === 1)) return;
        var url;
        try {
            url = (_accountBase || ACCOUNT_API_BASE).replace(/^http/, 'ws') + '/ws?token=' +
                  encodeURIComponent(_accountSession.token);
        } catch (e) { return; }
        try { _rtWs = new WebSocket(url); }
        catch (e) { scheduleRealtimeRetry(); return; }
        _rtWs.onopen = function () {
            _rtRetry = 0;
            _rtActive = true;
            _lastPongAt = Date.now();
            if (_rtPingTimer) clearInterval(_rtPingTimer);
            _rtPingTimer = setInterval(function () {
                try {
                    if (_rtWs && _rtWs.readyState === 1) _rtWs.send('{"type":"ping"}');
                } catch (e) {}
                // 死连接看门狗：手机切网/休眠杀连接时，浏览器常常不触发 onclose，
                // 连接"看着活着"实际已死 —— 广播收不到，又因 _rtActive=true 把轮询
                // 拉长到 15s，表现就是"另一台设备添加了，这边要等 10 秒左右"。
                // 服务端对每条 ping 都会回 pong：超过一个周期（>30s）没收到，
                // 判定连接已死，强制断开重连，并对齐一次数据。
                if (Date.now() - _lastPongAt > 30000) {
                    _rtRetry = 0;
                    closeRealtime();
                    connectRealtime();
                    accountProbe();
                }
            }, 25000);
            accountProbe();          // 建连期间可能错过推送，先对齐一次
        };
        _rtWs.onmessage = function (ev) {
            try {
                var m = JSON.parse(ev.data || '{}');
                if (m.type === 'pong') { _lastPongAt = Date.now(); return; }
                if (!m || m.type !== 'changed') return;
                // 自己刚上传引发的广播：版本戳一致则跳过，避免重复拉取/重绘
                if (m.at && m.at === _lastSelfUpdatedAt) return;
                if (_pushInFlight) { setTimeout(function () { probeUntilFresh(m.at); }, 500); return; }
                probeUntilFresh(m.at);
            } catch (e) {}
        };
        _rtWs.onclose = function () {
            _rtActive = false;
            if (_rtPingTimer) { clearInterval(_rtPingTimer); _rtPingTimer = null; }
            _rtWs = null;
            scheduleRealtimeRetry();
        };
        _rtWs.onerror = function () { /* 交由 onclose 统一重连 */ };
    }
    async function scheduleRealtimeRetry() {
        if (!_accountSession) return;
        // WS 握手失败可能是 token 被服务端拒绝（auth failed）。重连前先用轻量 /meta 探活：
        // 若 401，accountApi 会触发登录失效处理并清空 session，这里就不再安排重连，
        // 避免"界面显示已登录、WS 却在后台无限退避重试、同步永远不工作"的静默故障。
        try {
            const probe = await accountApi('/meta');
            if (!_accountSession || probe.status === 401) return;
        } catch (e) {}
        if (_rtRetryTimer) clearTimeout(_rtRetryTimer);
        var delay = Math.min(30000, 1000 * Math.pow(2, Math.min(_rtRetry, 5)));
        _rtRetry++;
        _rtRetryTimer = setTimeout(connectRealtime, delay);
    }
    function closeRealtime() {
        _rtActive = false;
        if (_rtPingTimer) { clearInterval(_rtPingTimer); _rtPingTimer = null; }
        if (_rtRetryTimer) { clearTimeout(_rtRetryTimer); _rtRetryTimer = null; }
        if (_rtWs) {
            try { _rtWs.onclose = null; _rtWs.close(); } catch (e) {}
            _rtWs = null;
        }
    }

    function scheduleSync(immediate) {
        if (!_accountSession) return;
        _syncMeta.dirty = true;
        if (_accountApplyingRemote) {
            // 正在应用远端数据：标记脏并延后补传，不丢弃这次改动
            setTimeout(function () { if (!_accountApplyingRemote && _syncMeta.dirty) doSyncUp(); }, 350);
            return;
        }
        if (immediate) {
            if (_syncTimer) { clearTimeout(_syncTimer); _syncTimer = null; }
            doSyncUp();
            return;
        }
        if (_syncTimer) clearTimeout(_syncTimer);
        _syncTimer = setTimeout(doSyncUp, 300);   // 防抖 500ms → 300ms，改动更快落云
    }

    async function doSyncUp() {
        if (!_accountSession || _accountApplyingRemote || _pushInFlight) return;
        _pushInFlight = true;
        try {
            const common = (typeof getCommonIds === 'function') ? getCommonIds() : [];
            const self = (typeof selfLoadButtons === 'function') ? selfLoadButtons() : [];
            const res = await accountApi('/data', { method: 'PUT', body: JSON.stringify({ commonIds: common, selfButtons: self }) });
            if (res.status === 200 && res.data) {
                _syncMeta.lastSync = Number(res.data.updatedAt) || Date.now();
                _lastSelfUpdatedAt = _syncMeta.lastSync;
                _syncMeta.lastFp = JSON.stringify([common, self]);
                _syncMeta.dirty = false;
                saveSyncMeta();
                _probeIdle = 0;
            }
        } catch (e) {}
        finally { _pushInFlight = false; }
    }

    (function initAccount() {
        _accountSession = accountLoadSession();
        accountRenderBtn();
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) {
                accountProbe();
                if (!_rtActive) connectRealtime();   // 后台被断开时，回前台立即重连
            } else {
                // 切后台：取消防抖，立刻把本地改动推上云，避免进程被杀导致丢失
                if (_syncTimer) { clearTimeout(_syncTimer); _syncTimer = null; }
                if (_syncMeta.dirty) doSyncUp();
            }
        });
        window.addEventListener('pagehide', function () {
            if (_syncTimer) { clearTimeout(_syncTimer); _syncTimer = null; }
            if (_syncMeta.dirty) doSyncUp();
        });
        window.addEventListener('focus', function () { accountProbe(); });
        window.addEventListener('pageshow', function () { accountProbe(); });
        if (_accountSession) {
            accountProbe();          // 启动即拉一次云端最新，不等切后台
            scheduleProbe(1500);
            connectRealtime();      // 启动即建立实时推送长连接
        }
    })();
