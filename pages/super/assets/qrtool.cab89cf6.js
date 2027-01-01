(function(){
  "use strict";
  var input = document.getElementById('qrInput');
  var qrImg = document.getElementById('qrImg');
  var qrEmpty = document.getElementById('qrEmpty');
  var qrTip = document.getElementById('qrTip');
  var saveHint = document.getElementById('saveHint');
  var tklRow = document.getElementById('tklRow');
  var taobaoBtn = document.getElementById('taobaoBtn');
  var lastText = '';
  var currentDataURL = '';   // 最新生成的二维码 dataURL（供保存/长按使用）

  // 美化选项
  var opts = {
    size:500, margin:20, ecl:'M', dot:'square', eye:'square', format:'png',
    fg:'#1f2733', fg2:'#1f2733', grad:'none', bg:'#ffffff', bg2:'#ffffff',
    logo:null, logoSize:22, logoRadius:10,
    textOn:false, textContent:'', textSize:36, textColor:'#1f2733', textBold:true
  };
  var logoImg = null;
  var off = document.createElement('canvas'); // 离屏画布
  var octx = off.getContext('2d');

  /* ---------- 圆角矩形辅助 ---------- */
  function roundRect(ctx,x,y,w,h,r){
    if (w<2*r) r=w/2; if (h<2*r) r=h/2;
    if (r<0) r=0;
    ctx.beginPath();
    ctx.moveTo(x+r,y);
    ctx.arcTo(x+w,y,x+w,y+h,r);
    ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r);
    ctx.arcTo(x,y,x+w,y,r);
    ctx.closePath();
  }

  /* ---------- 绘制二维码（含美化 + 文字） ---------- */
  function render(){
    var text = input.value.trim();
    if (!text){ clearQR(); return; }
    lastText = text;

    var qr;
    try {
      qr = QRCode.create(text, { errorCorrectionLevel: (logoImg ? 'H' : opts.ecl) });
    } catch(e){
      clearQR();
      qrTip.textContent = '内容过长，无法生成，请缩短后重试';
      return;
    }
    var count = qr.modules.size;

    var size = Math.min(1500, Math.max(150, opts.size|0));
    var margin = Math.min(100, Math.max(0, opts.margin|0));

    // 文字区高度
    var textH = 0;
    var hasText = opts.textOn && opts.textContent.trim();
    var fs = Math.min(120, Math.max(12, opts.textSize|0));
    if (hasText) textH = Math.round(fs*1.5) + Math.round(size*0.02);

    off.width = size;
    off.height = size + textH;
    var ctx = octx;

    // 背景（支持渐变）
    if (opts.bg2 && opts.bg2 !== opts.bg){
      var bgGrad = ctx.createLinearGradient(0,0,0,off.height);
      bgGrad.addColorStop(0, opts.bg); bgGrad.addColorStop(1, opts.bg2);
      ctx.fillStyle = bgGrad;
    } else {
      ctx.fillStyle = opts.bg;
    }
    ctx.fillRect(0,0,off.width,off.height);

    // 前景（纯色或渐变）
    var fill = opts.fg;
    if (opts.grad !== 'none' && opts.fg2 && opts.fg2 !== opts.fg){
      var g;
      if (opts.grad==='h') g = ctx.createLinearGradient(margin,0,size-margin,0);
      else if (opts.grad==='v') g = ctx.createLinearGradient(0,margin,0,size-margin);
      else g = ctx.createLinearGradient(0,0,size,size);
      g.addColorStop(0, opts.fg); g.addColorStop(1, opts.fg2);
      fill = g;
    }

    // 有效绘制区域
    var drawSize = size - margin*2;
    var ppm = drawSize / count;   // 每模块像素
    if (ppm < 1){ qrTip.textContent='尺寸或留白过小，请调整'; return; }

    // 判定定位角
    function inFinder(r,c){
      var f=7;
      return (r<f && c<f) || (r<f && c>=count-f) || (r>=count-f && c<f);
    }

    ctx.fillStyle = fill;

    // 数据模块
    for (var r=0;r<count;r++){
      for (var c=0;c<count;c++){
        if (!qr.modules.get(r,c)) continue;
        if (inFinder(r,c)) continue;
        var x=margin+c*ppm, y=margin+r*ppm;
        if (opts.dot==='circle'){
          ctx.beginPath();
          ctx.arc(x+ppm/2,y+ppm/2,ppm*0.46,0,Math.PI*2);
          ctx.fill();
        } else if (opts.dot==='rounded'){
          roundRect(ctx,x+ppm*0.04,y+ppm*0.04,ppm*0.92,ppm*0.92,ppm*0.3); ctx.fill();
        } else {
          ctx.fillRect(x,y,ppm+0.5,ppm+0.5);
        }
      }
    }

    // 三个定位角
    function drawEye(r0,c0){
      var x0=margin+c0*ppm, y0=margin+r0*ppm;
      var E=ppm*7;
      ctx.fillStyle = fill;
      if (opts.eye==='circle'){
        ctx.beginPath(); ctx.arc(x0+E/2,y0+E/2,E/2,0,Math.PI*2); ctx.fill();
        ctx.fillStyle = opts.bg;
        ctx.beginPath(); ctx.arc(x0+E/2,y0+E/2,E*0.36,0,Math.PI*2); ctx.fill();
        ctx.fillStyle = fill;
        ctx.beginPath(); ctx.arc(x0+E/2,y0+E/2,E*0.21,0,Math.PI*2); ctx.fill();
      } else if (opts.eye==='rounded'){
        var rr=E*0.28;
        roundRect(ctx,x0,y0,E,E,rr); ctx.fill();
        ctx.fillStyle = opts.bg;
        roundRect(ctx,x0+ppm,y0+ppm,E-2*ppm,E-2*ppm,rr*0.7); ctx.fill();
        ctx.fillStyle = fill;
        roundRect(ctx,x0+ppm*2,y0+ppm*2,E-4*ppm,E-4*ppm,rr*0.45); ctx.fill();
      } else {
        ctx.fillRect(x0,y0,E,E);
        ctx.fillStyle = opts.bg;
        ctx.fillRect(x0+ppm,y0+ppm,ppm*5,ppm*5);
        ctx.fillStyle = fill;
        ctx.fillRect(x0+ppm*2,y0+ppm*2,ppm*3,ppm*3);
      }
    }
    drawEye(0,0); drawEye(0,count-7); drawEye(count-7,0);

    // 中心 logo
    if (logoImg){
      var lw = size * (opts.logoSize/100);
      var lx=(size-lw)/2, ly=(size-lw)/2;
      var lr = lw * (opts.logoRadius/50);
      ctx.save();
      ctx.fillStyle = '#ffffff';
      roundRect(ctx, lx-4, ly-4, lw+8, lw+8, lr+4); ctx.fill();
      ctx.beginPath();
      roundRect(ctx, lx, ly, lw, lw, lr);
      ctx.clip();
      // cover 方式绘制
      var iw=logoImg.width, ih=logoImg.height;
      var sc=Math.max(lw/iw, lw/ih);
      var dw=iw*sc, dh=ih*sc;
      ctx.drawImage(logoImg, lx+(lw-dw)/2, ly+(lw-dh)/2, dw, dh);
      ctx.restore();
    }

    // 底部文字
    if (hasText){
      var tctx = ctx;
      var fnt = (opts.textBold?'bold ':'') + fs + 'px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
      tctx.font = fnt;
      tctx.fillStyle = opts.textColor;
      tctx.textAlign = 'center';
      tctx.textBaseline = 'middle';
      var ty = size + textH/2;
      var t = opts.textContent.trim();
      // 过长自动缩小
      var maxW = size - margin*2;
      var realFs = fs;
      while (tctx.measureText(t).width > maxW && realFs > 10){
        realFs -= 2;
        tctx.font = (opts.textBold?'bold ':'') + realFs + 'px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
      }
      tctx.fillText(t, size/2, ty);
    }

    // 导出
    var mime = opts.format==='jpg' ? 'image/jpeg' : 'image/png';
    try {
      currentDataURL = off.toDataURL(mime, 0.92);
    } catch(e){
      currentDataURL = off.toDataURL('image/png');
    }
    qrImg.src = currentDataURL;
    qrImg.style.display='block';
    qrEmpty.style.display='none';
    saveHint.style.display='block';

    taobaoBtn.disabled = !extractTaobaoUrl(text);
    var baseTip = '已生成 · 容错 '+(logoImg?'H':opts.ecl)+' · '+count+'×'+count+' 模块 · '+size+'px '+(opts.format==='jpg'?'JPG':'PNG');
    // 淘口令实测：淘宝扫一扫已不识别纯文本口令码（提示"暂不支持此类型"），任何扫码工具都打不开。
    // 点「口令转链接」调服务端解析（折淘客），还原成 https 链接后即可生成通用可扫的二维码。
    if (isTaoKouLing(text)){
      qrTip.textContent = baseTip;
      tklRow.classList.add('show');
      tklBtn.style.display = 'inline-block';
      updateTklBtn();
    } else {
      qrTip.textContent = baseTip;
      tklRow.classList.remove('show');
      tklBtn.style.display = 'none';
    }
  }

  function clearQR(){
    qrImg.style.display='none';
    qrImg.removeAttribute('src');
    qrEmpty.style.display='block';
    saveHint.style.display='none';
    taobaoBtn.disabled = true;
    qrTip.textContent='';
    tklRow.classList.remove('show');
    lastText='';
    currentDataURL='';
  }

  /* ---------- 防抖自动生成 ---------- */
  var timer=null;
  function scheduleRender(){
    if (timer) clearTimeout(timer);
    timer = setTimeout(render, 100);
  }
  input.addEventListener('input', scheduleRender);

  /* ---------- 淘口令转链接（服务端 /api/tk，折淘客解析） ---------- */
  var tklBtn = document.getElementById('tklBtn');
  var tklBusy = false;
  var TK_API = '/api/tk';
  function updateTklBtn(){
    if (tklBusy) return;
    tklBtn.disabled = false;
    tklBtn.textContent = '🔗 转链接';
  }
  tklBtn.addEventListener('click', function(){
    if (tklBusy) return;
    var text = (input.value || '').trim();
    if (!isTaoKouLing(text)) return;
    tklBusy = true;
    tklBtn.disabled = true;
    tklBtn.textContent = '解析中…';
    var done = function(msg, ok){
      tklBtn.textContent = msg;
      setTimeout(function(){ tklBusy = false; updateTklBtn(); }, ok ? 900 : 2200);
    };
    fetch(TK_API + '?tkl=' + encodeURIComponent(text))
      .then(function(r){ return r.json(); })
      .then(function(d){
        if (d && d.ok && d.url){
          input.value = d.clean || d.url;      // 优先用精简链接（码更稀疏、打开更稳）
          input.dispatchEvent(new Event('input'));  // 触发防抖重渲染
          done('✅ 已转为链接', true);
          qrTip.textContent = '口令已还原为链接，二维码已更新 · 任何扫码工具都能打开';
        } else {
          done('❌ 解析失败' + (d && d.error ? '：' + String(d.error).slice(0,40) : ''), false);
        }
      })
      .catch(function(){ done('❌ 网络异常，请重试', false); });
  });

  /* ---------- 复制：把输入框内容写入剪贴板 ---------- */
  // 三级兜底：App 原生 → Clipboard API → 隐藏 textarea + Range 选区（兼容 iOS/Android WebView）
  // 来源：与主界面 super_index.html 的 copyToClipboard 一致，该方案在 App WebView 实测可用
  document.getElementById('copyBtn').addEventListener('click', function(){
    var val = input.value;
    if (!val){ showToast('输入框为空'); return; }
    try { if (copyToClipboard(val)) { showToast('已复制'); return; } } catch(e){}
    showToast('复制失败，请长按输入框手动复制');
  });

  /* ---------- Toast 提示（与主界面一致） ---------- */
  function showToast(msg, duration){
    var toast = document.getElementById('toast');
    if (!toast){
      toast = document.createElement('div');
      toast.id = 'toast';
      document.body.appendChild(toast);
    }
    toast.className = 'toast';          // 必须带 class，样式才会生效
    toast.textContent = msg;
    // 强制重排，确保连续调用时动画重新播放
    void toast.offsetWidth;
    toast.classList.add('show');
    if (toast._timer) clearTimeout(toast._timer);
    toast._timer = setTimeout(function(){ toast.classList.remove('show'); }, duration || 1800);
  }

  function copyToClipboard(text){
    // 1) APK/App 环境：原生剪贴板（绕过 WebView 权限限制）
    if (isAPK() && window.NativeBridge && window.NativeBridge.copyToClipboard){
      window.NativeBridge.copyToClipboard(text);
      return true;
    }
    // 2) Clipboard API（需 HTTPS + 用户手势）
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){}, function(){ _copyFallback(text); });
      return true;   // 异步分支：失败会静默走兜底，先给成功反馈
    }
    // 3) 隐藏 textarea + Range 选区 + execCommand
    _copyFallback(text);
    return true;
  }

  function _copyFallback(text){
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '0'; ta.style.left = '0';
    ta.style.width = '1px'; ta.style.height = '1px';
    ta.style.opacity = '0';
    ta.setAttribute('readonly', '');
    document.body.appendChild(ta);
    try {
      var range = document.createRange();
      range.selectNodeContents(ta);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      ta.setSelectionRange(0, text.length);
      document.execCommand('copy');
      sel.removeAllRanges();
    } catch(e){ /* ignore */ }
    document.body.removeChild(ta);
  }

  /* ---------- 粘贴 ---------- */
  document.getElementById('pasteBtn').addEventListener('click', async function(){
    try{
      if (navigator.clipboard && navigator.clipboard.readText){
        var t = await navigator.clipboard.readText();
        input.value = (input.value ? input.value + '\n' : '') + t;
      } else {
        input.focus();
        document.execCommand && document.execCommand('paste');
      }
    } catch(e){
      input.focus();
      alert('无法自动读取剪贴板，请长按输入框手动粘贴');
    }
    scheduleRender();
  });

  /* ---------- 清空 ---------- */
  document.getElementById('clearBtn').addEventListener('click', function(){
    input.value=''; clearQR(); input.focus();
  });

  /* ---------- 保存：长按二维码即可（App 内走原生 NativeBridge.saveImage 存图库） ---------- */
  function hasNativeSave(){ return (typeof NativeBridge !== 'undefined') && !!NativeBridge.saveImage; }

  /* ---------- 长按二维码：App 内直接保存图片到图库（与主界面一致） ---------- */
  qrImg.style.webkitTouchCallout = hasNativeSave() ? 'none' : '';
  qrImg.addEventListener('contextmenu', function(e){
    if (hasNativeSave()) e.preventDefault();
  });
  var lpTimer=null;
  qrImg.addEventListener('touchstart', function(){
    if (!hasNativeSave()) return;            // 浏览器环境交给系统长按菜单
    if (lpTimer) clearTimeout(lpTimer);
    lpTimer = setTimeout(function(){
      if (hasNativeSave() && currentDataURL){
        if (confirm('是否保存二维码到图库？')) NativeBridge.saveImage(currentDataURL);
      }
    }, 600);
  }, {passive:true});
  qrImg.addEventListener('touchend', function(){ if(lpTimer){clearTimeout(lpTimer);lpTimer=null;} });
  qrImg.addEventListener('touchmove', function(){ if(lpTimer){clearTimeout(lpTimer);lpTimer=null;} });

  /* ---------- 美化面板交互 ---------- */
  var beautyToggle=document.getElementById('beautyToggle');
  var beautyPanel=document.getElementById('beautyPanel');
  var beautyArrow=document.getElementById('beautyArrow');
  beautyToggle.addEventListener('click', function(){
    var open = beautyPanel.classList.toggle('show');
    beautyArrow.textContent = open ? '▾' : '▸';
  });

  // 选项卡切换
  var tabs=document.getElementById('beautyTabs');
  tabs.addEventListener('click', function(e){
    var b=e.target.closest('button'); if(!b) return;
    tabs.querySelectorAll('button').forEach(function(x){x.classList.remove('active');});
    b.classList.add('active');
    var name=b.getAttribute('data-tab');
    beautyPanel.querySelectorAll('.tab-page').forEach(function(p){
      p.classList.toggle('show', p.getAttribute('data-page')===name);
    });
  });

  function bindSeg(id, key){
    var seg=document.getElementById(id);
    seg.addEventListener('click', function(e){
      var b=e.target.closest('button'); if(!b) return;
      seg.querySelectorAll('button').forEach(function(x){x.classList.remove('active');});
      b.classList.add('active');
      opts[key]=b.getAttribute('data-v');
      render();
    });
  }
  bindSeg('eclSeg','ecl');
  bindSeg('dotSeg','dot');
  bindSeg('eyeSeg','eye');
  bindSeg('gradSeg','grad');

  document.getElementById('fgColor').addEventListener('input', function(e){ opts.fg=e.target.value; render(); });
  document.getElementById('fgColor2').addEventListener('input', function(e){ opts.fg2=e.target.value; render(); });
  document.getElementById('bgColor').addEventListener('input', function(e){ opts.bg=e.target.value; render(); });
  document.getElementById('bgColor2').addEventListener('input', function(e){ opts.bg2=e.target.value; render(); });

  document.getElementById('sizeInput').addEventListener('input', function(e){ opts.size=+e.target.value||500; scheduleRender(); });
  document.getElementById('marginInput').addEventListener('input', function(e){ opts.margin=+e.target.value||0; scheduleRender(); });
  document.getElementById('formatSel').addEventListener('change', function(e){ opts.format=e.target.value; render(); });

  // 文字
  document.getElementById('textOn').addEventListener('change', function(e){ opts.textOn=e.target.checked; render(); });
  document.getElementById('textContent').addEventListener('input', function(e){ opts.textContent=e.target.value; scheduleRender(); });
  document.getElementById('textSize').addEventListener('input', function(e){ opts.textSize=+e.target.value||36; scheduleRender(); });
  document.getElementById('textColor').addEventListener('input', function(e){ opts.textColor=e.target.value; render(); });
  document.getElementById('textBold').addEventListener('change', function(e){ opts.textBold=e.target.checked; render(); });

  // Logo
  var logoInput=document.getElementById('logoInput');
  var logoClearBtn=document.getElementById('logoClearBtn');
  var logoPrev=document.getElementById('logoPrev');
  var logoFired=false;

  function loadLogoBlob(blob){
    var reader=new FileReader();
    reader.onload=function(ev){
      var img=new Image();
      img.onload=function(){
        logoImg=img;
        logoPrev.src=img.src; logoPrev.style.display='block';
        logoClearBtn.style.display='inline-block';
        render();
      };
      img.src=ev.target.result;
    };
    reader.readAsDataURL(blob);
  }

  // 直接点击可见的 file input 即真实用户手势，最易触发 App WebView 原生文件选择器
  logoInput.addEventListener('click', function(){
    logoFired=false;
    setTimeout(function(){
      if (!logoFired && document.hasFocus()){
        alert('当前 App 内置浏览器没有弹出文件选择器（其 WebView 未实现文件选择）。可改用系统浏览器打开本页选图，或复制一张图片后在输入框长按「粘贴」作为 Logo。');
      }
    }, 1500);
  });
  logoInput.addEventListener('change', function(e){
    logoFired=true;
    var f=e.target.files && e.target.files[0]; if(!f) return;
    loadLogoBlob(f);
  });
  // 兜底：粘贴图片作为 Logo（App 内复制图片后粘贴即可，无需文件选择器）
  document.addEventListener('paste', function(e){
    var cd=(e.clipboardData||window.clipboardData);
    if (!cd || !cd.items) return;
    for (var i=0;i<cd.items.length;i++){
      var it=cd.items[i];
      if (it.type && it.type.indexOf('image')===0){
        var b=it.getAsFile();
        if (b){ loadLogoBlob(b); e.preventDefault(); }
        break;
      }
    }
  });
  logoClearBtn.addEventListener('click', function(){
    logoImg=null; logoInput.value='';
    logoPrev.style.display='none'; logoClearBtn.style.display='none';
    render();
  });
  document.getElementById('logoSize').addEventListener('input', function(e){ opts.logoSize=+e.target.value; scheduleRender(); });
  document.getElementById('logoRadius').addEventListener('input', function(e){ opts.logoRadius=+e.target.value; scheduleRender(); });

  /* ---------- 跳转淘宝（隐式唤起 App） ---------- */
  function isIOS(){
    return /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  }
  function isAPK(){ return !!window.NativeBridge || (window.Android && typeof window.Android!=='undefined'); }
  function isHarmony(){ return /HarmonyOS|OpenHarmony|HuaweiBrowser|zhuoyi/i.test(navigator.userAgent); }

  // 淘口令特征：CZxxxx/ 、￥xxxx￥ 、₤xxxx₤ 、₳xxxx₳ 、(xxxx) 等，且不含 http 链接
  function isTaoKouLing(raw){
    if (!raw) return false;
    // tb.cn / e.tb.cn / m.tb.cn 短链：可解析成 item.taobao 直连长链（扫码更稳）
    if (/https?:\/\/[^\s"']*tb\.cn\/[^\s"']*/i.test(raw)) return true;
    // 带 ?tk= 口令参数的分享链接（常见于商品分享文案）
    if (/[?&]tk=[0-9A-Za-z_-]{6,}/i.test(raw)) return true;
    if (/https?:\/\//i.test(raw)) return false;
    return /\bCZ[0-9A-Za-z]{2,}\s*[0-9A-Za-z]{6,}\s*\//.test(raw) ||
           /[￥¥]\s*[0-9A-Za-z]{8,}\s*[￥¥]/.test(raw) ||
           /[₤₳₴]\s*[0-9A-Za-z]{8,}\s*[₤₳₴]/.test(raw) ||
           /\(\s*[0-9A-Za-z]{10,}\s*\)/.test(raw) ||
           // $…$ 包裹的口令码（如 2$geyq6bCd0W1$ 或 $geyq6bCd0W1$:// CZ3148）
           /\$[0-9A-Za-z]{6,}\$/.test(raw);
  }

  function extractTaobaoUrl(raw){
    if (!raw) return null;
    var m = raw.match(/https?:\/\/[^\s"'<>]*taobao\.com[^\s"'<>]*/i) ||
            raw.match(/https?:\/\/[^\s"'<>]*tmall\.com[^\s"'<>]*/i) ||
            raw.match(/https?:\/\/(m|e)\.tb\.cn\/[^\s"'<>]*/i) ||
            raw.match(/https?:\/\/[^\s"'<>]*/i);
    return m ? m[0] : null;
  }

  function fireScheme(url){
    if (isIOS() || isAPK() || isHarmony()){
      window.location.href = url;
    } else {
      var ifr=document.createElement('iframe');
      ifr.style.display='none'; ifr.src=url;
      document.body.appendChild(ifr);
      setTimeout(function(){ if(ifr.parentNode) ifr.parentNode.removeChild(ifr); }, 3000);
    }
  }

  function showIOSMask(onTap){
    var mask=document.getElementById('iosMask');
    mask.onclick=function(){ mask.style.display='none'; onTap(); };
    mask.style.display='flex';
  }

  taobaoBtn.addEventListener('click', function(){
    var raw=input.value.trim();
    if (!raw){ alert('请先在输入框粘贴/输入淘宝链接'); return; }
    var url=extractTaobaoUrl(raw) || raw;
    var scheme='tbopen://m.taobao.com/tbopen/index.html?action=ali.open.nav&h5Url='+encodeURIComponent(url);
    if (isIOS() && !isAPK()){
      showIOSMask(function(){ fireScheme(scheme); });
    } else {
      fireScheme(scheme);
    }
  });

  /* ---------- 返回 ---------- */
  document.getElementById('backBtn').addEventListener('click', function(){
    if (history.length>1) history.back(); else location.href='./';
  });

  /* ---------- 快捷跳转：两个可自由设置链接的按钮 ---------- */
  // ① 点 ⚙ 设置 填写名称 + 默认跳转链接（存 localStorage，刷新不丢）
  // ② 每次点按钮 → 弹确认层：直接跳转（用默认链接）/ 修改参数（临时替换 prismTrace、sceneId、deliveryId、itemIds 再跳）
  (function(){
    var LS_KEY = 'qj_links_v1';
    var DEFAULT = [{name:'链接1',url:''},{name:'链接2',url:''}];
    var links;
    try { links = JSON.parse(localStorage.getItem(LS_KEY)); } catch(e){ links = null; }
    if (!Array.isArray(links) || links.length < 1) links = DEFAULT.slice();

    var qjRow = document.getElementById('qjRow');

    function qjSave(){ try { localStorage.setItem(LS_KEY, JSON.stringify(links)); } catch(e){} }

    /* ---- 渲染按钮（动态列表） ---- */
    function qjRender(){
      qjRow.innerHTML = '';
      links.forEach(function(item, i){
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'qj-btn' + (item.url ? '' : ' blank');
        btn.setAttribute('data-qj-idx', i);
        var span = document.createElement('span');
        span.className = 'qj-name';
        span.textContent = item.name || (item.url ? '未命名' : '空白');
        btn.appendChild(span);
        qjBindButton(btn, i);
        qjRow.appendChild(btn);
      });
    }

    /* ---- 按钮交互：长按菜单 / 单击跳转 ---- */
    function qjBindButton(btn, idx){
      var pressTimer = null, longFired = false;
      function clearPress(){ if (pressTimer){ clearTimeout(pressTimer); pressTimer = null; } }
      btn.addEventListener('pointerdown', function(e){
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        longFired = false; clearPress();
        pressTimer = setTimeout(function(){
          longFired = true;
          if (navigator.vibrate){ try { navigator.vibrate(12); } catch(err){} }
          qjOpenMenu(btn, idx);
        }, 500);
      });
      ['pointerup','pointercancel','pointerleave'].forEach(function(ev){ btn.addEventListener(ev, clearPress); });
      // iOS 12 及更早 Safari 不支持 Pointer Events：补触摸事件，保证长按编辑菜单可用
      if (!window.PointerEvent) {
        btn.addEventListener('touchstart', function(){
          longFired = false; clearPress();
          pressTimer = setTimeout(function(){
            longFired = true;
            if (navigator.vibrate){ try { navigator.vibrate(12); } catch(err){} }
            qjOpenMenu(btn, idx);
          }, 500);
        }, { passive: true });
        ['touchend','touchcancel','touchmove'].forEach(function(ev){ btn.addEventListener(ev, clearPress, { passive: true }); });
      }
      btn.addEventListener('contextmenu', function(e){ e.preventDefault(); });
      btn.addEventListener('click', function(){
        if (longFired){ longFired = false; return; }   // 长按已处理，抑制本次 click
        var item = links[idx];
        if (!item || !item.url){ showToast('长按按钮可编辑 / 插入 / 删除'); return; }
        qjShowConfirm(idx);   // 保持原有「确认层 → 修改参数/直接跳转」逻辑不变
      });
    }

    /* ---- 长按菜单（插入 / 编辑 / 删除，与主界面自设区一致） ---- */
    var qjMenuTargetIdx = null;
    function qjOpenMenu(btn, idx){
      var menu = document.getElementById('qjMenu');
      if (!menu) return;
      qjMenuTargetIdx = idx;
      menu.classList.add('show');
      var rect = btn.getBoundingClientRect();
      var mh = menu.offsetHeight, mw = menu.offsetWidth;
      var top = rect.top - mh - 6;
      if (top < 8) top = rect.bottom + 6;
      var left = rect.left + rect.width/2 - mw/2;
      left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
      menu.style.top = top + 'px';
      menu.style.left = left + 'px';
    }
    function qjCloseMenu(){
      var menu = document.getElementById('qjMenu');
      if (menu) menu.classList.remove('show');
      qjMenuTargetIdx = null;
    }
    // 点菜单以外的区域关闭
    document.addEventListener('pointerdown', function(e){
      var menu = document.getElementById('qjMenu');
      if (!menu || !menu.classList.contains('show')) return;
      if (menu.contains(e.target)) return;
      qjCloseMenu();
    }, true);
    if (!window.PointerEvent) {
      document.addEventListener('touchstart', function(e){
        var menu = document.getElementById('qjMenu');
        if (!menu || !menu.classList.contains('show')) return;
        if (menu.contains(e.target)) return;
        qjCloseMenu();
      }, true);
    }

    document.getElementById('qjMenuInsert').addEventListener('click', function(){
      var idx = qjMenuTargetIdx; qjCloseMenu();
      if (idx == null) return;
      links.splice(idx, 0, {name:'',url:''});
      qjSave(); qjRender(); showToast('已插入空白按钮');
    });
    document.getElementById('qjMenuEdit').addEventListener('click', function(){
      var idx = qjMenuTargetIdx; qjCloseMenu();
      if (idx == null) return;
      qjOpenEditModal(idx);
    });
    document.getElementById('qjMenuDelete').addEventListener('click', function(){
      var idx = qjMenuTargetIdx; qjCloseMenu();
      if (idx == null) return;
      qjOpenDeleteModal(idx);
    });

    /* ---- 编辑弹窗（Toast 风格，名称 + 链接） ---- */
    var qjEditingIdx = null;
    function qjOpenEditModal(idx){
      var item = links[idx];
      if (!item) return;
      qjEditingIdx = idx;
      document.getElementById('qjEditName').value = item.name || '';
      document.getElementById('qjEditUrl').value = item.url || '';
      var modal = document.getElementById('qjEditModal');
      modal.style.display = 'flex'; modal.classList.add('active');
    }
    function closeQjEditModal(){
      document.getElementById('qjEditModal').style.display = 'none';
      qjEditingIdx = null;
    }
    function confirmQjEditModal(){
      if (qjEditingIdx == null) return;
      var name = document.getElementById('qjEditName').value.trim();
      var url = document.getElementById('qjEditUrl').value.trim();
      if (!url){ showToast('请输入跳转链接'); return; }
      if (!name) name = '未命名';
      var item = links[qjEditingIdx];
      if (item){ item.name = name; item.url = url; }
      qjSave(); closeQjEditModal(); qjRender();
      showToast('已保存');
    }
    document.getElementById('qjEditOverlay').addEventListener('click', closeQjEditModal);
    document.getElementById('qjEditCancel').addEventListener('click', closeQjEditModal);
    document.getElementById('qjEditSave').addEventListener('click', confirmQjEditModal);

    /* ---- 删除二次确认 ---- */
    var qjDeletingIdx = null;
    function qjOpenDeleteModal(idx){
      var item = links[idx];
      if (!item) return;
      qjDeletingIdx = idx;
      document.getElementById('qjDeleteTitle').textContent = item.url
        ? ('确定删除按钮「' + (item.name || '未命名') + '」？')
        : '确定删除该空白按钮？';
      var modal = document.getElementById('qjDeleteModal');
      modal.style.display = 'flex'; modal.classList.add('active');
    }
    function closeQjDeleteModal(){
      document.getElementById('qjDeleteModal').style.display = 'none';
      qjDeletingIdx = null;
    }
    function confirmQjDeleteModal(){
      if (qjDeletingIdx == null) return;
      links.splice(qjDeletingIdx, 1);
      if (!links.length) links.push({name:'链接1',url:''});
      qjSave(); closeQjDeleteModal(); qjRender();
      showToast('已删除');
    }
    document.getElementById('qjDeleteOverlay').addEventListener('click', closeQjDeleteModal);
    document.getElementById('qjDeleteCancel').addEventListener('click', closeQjDeleteModal);
    document.getElementById('qjDeleteConfirm').addEventListener('click', confirmQjDeleteModal);

    /* ---- 点击跳转：保持原有「确认层 → 修改参数 / 直接跳转」逻辑不变 ---- */
    function getParam(url, key){
      var m = url.match(new RegExp('[?&]' + key + '=([^&#]*)', 'i'));
      return m ? decodeURIComponent(m[1]) : '';
    }
    function setParam(url, key, val){
      var re = new RegExp('([?&]' + key + '=)[^&#]*', 'i');
      if (re.test(url)) return url.replace(re, '$1' + encodeURIComponent(val));
      var sep = url.indexOf('?') >= 0 ? '&' : '?';
      return url + sep + key + '=' + encodeURIComponent(val);
    }
    var qjOverlay = document.getElementById('qjOverlay');
    var qjConfirmBox = document.getElementById('qjConfirmBox');
    var qjPanelBox = document.getElementById('qjPanelBox');
    var qjPending = -1;
    function qjShowConfirm(idx){
      qjPending = idx;
      qjConfirmBox.style.display = 'block';
      qjPanelBox.style.display = 'none';
      qjOverlay.classList.add('show');
    }
    function qjClose(){
      qjOverlay.classList.remove('show');
      qjPending = -1;
    }
    // 复用页面原有的 tbopen:// 唤起逻辑，避免在软件内 webview 直接打开网页
    function qjJump(url){
      qjClose();
      if (!url) return;
      var target = extractTaobaoUrl(url) || url;
      var scheme = 'tbopen://m.taobao.com/tbopen/index.html?action=ali.open.nav&h5Url=' + encodeURIComponent(target);
      if (isIOS() && !isAPK()){
        showIOSMask(function(){ fireScheme(scheme); });
      } else {
        fireScheme(scheme);
      }
    }

    // 直接跳转（用默认链接）
    document.getElementById('qjDirectBtn').addEventListener('click', function(){
      if (qjPending < 0) return;
      qjJump(links[qjPending].url);
    });
    // 参数定义（顺序即显示顺序）
    var QJ_PARAMS = [
      {key:'prismTrace',  ghost:'qjGhostPrism',    input:'qjParamPrism'},
      {key:'sceneId',     ghost:'qjGhostScene',    input:'qjParamScene'},
      {key:'deliveryId',  ghost:'qjGhostDelivery', input:'qjParamDelivery'},
      {key:'itemIds',     ghost:'qjGhostItem',     input:'qjParamItem'}
    ];
    var qjOriginals = {};   // key -> 原链接中的当前值

    // 修改参数 → 进入参数面板（当前值显示为输入框灰色背景，无需删除即可直接改）
    document.getElementById('qjModifyBtn').addEventListener('click', function(){
      if (qjPending < 0) return;
      var url = links[qjPending].url;
      QJ_PARAMS.forEach(function(p){
        var v = getParam(url, p.key);
        qjOriginals[p.key] = v;
        var ghost = document.getElementById(p.ghost);
        ghost.textContent = v;
        ghost.style.display = v ? 'block' : 'none';
        var inp = document.getElementById(p.input);
        inp.value = '';   // 清空输入框，原值留在背景上
      });
      qjConfirmBox.style.display = 'none';
      qjPanelBox.style.display = 'block';
    });
    // 输入时切换背景显隐：有内容则隐藏背景，留空则显示
    QJ_PARAMS.forEach(function(p){
      var inp = document.getElementById(p.input);
      var ghost = document.getElementById(p.ghost);
      inp.addEventListener('input', function(){
        ghost.style.display = inp.value.trim() ? 'none' : 'block';
      });
    });
    document.getElementById('qjParamCancel').addEventListener('click', qjClose);
    // 替换参数并跳转（输入框为空则沿用背景原值）
    document.getElementById('qjParamGo').addEventListener('click', function(){
      if (qjPending < 0) return;
      var url = links[qjPending].url;
      QJ_PARAMS.forEach(function(p){
        var inp = document.getElementById(p.input);
        var v = inp.value.trim() !== '' ? inp.value.trim() : (qjOriginals[p.key] || '');
        url = setParam(url, p.key, v);
      });
      qjJump(url);
    });
    // 点遮罩空白处关闭
    qjOverlay.addEventListener('click', function(e){
      if (e.target === qjOverlay) qjClose();
    });

    qjRender();
  })();

})();
