/**
 * LIFE OS 遊戲風圖表元件：手寫 SVG＋HTML，不依賴任何圖表庫。
 *
 * 想法：數字還是準的，但長得像遊戲畫面，不像報表。
 *   stageMap  每週達成率 → 關卡地圖（每週一關，最多三顆星）
 *   stamps    每天的紀錄 → 集章本（一天一個章）
 *   gauges    各時段達成率 → 能量條＋評等
 *   pillars   星期幾的達成率 → 有表情的柱子（最穩的戴皇冠、最常漏的標出來）
 *   stack     每週做的版本 → 疊積木
 *   boss      週 Boss → 魔王血條
 *   line      長期走勢（睡眠、步數、螢幕時間）→ 粗線＋星星終點
 *   badges    成就徽章牆（沒拿到的顯示還差多少）
 *   buddy     吉祥物「小屯」＋一句話
 *
 * 用法：LifeCharts.stageMap(容器元素, 設定)。每次呼叫會清掉容器重畫。
 * 點或滑過任何一格都會跳出小泡泡顯示實際數字；每張圖附給螢幕閱讀器用的隱藏表格。
 *
 * 顏色用 CSS 變數覆蓋（寫在容器或 :root 上），夜晚版只要換這幾個：
 *   --lc-line（粗外框） --lc-text --lc-soft（次要文字） --lc-paper（卡片底） --lc-empty（空格）
 *   --lc-gold --lc-mint --lc-blue --lc-coral --lc-grape
 *   --lc-sky1 --lc-sky2 --lc-hill --lc-cloud（關卡地圖的天空、山丘、雲）
 */
var LifeCharts = (function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var W = 340; // 邏輯寬度，SVG 會等比例縮放到容器寬
  var LINE = 'var(--_line)';
  var ON = '#3A2B52'; // 壓在彩色色塊上的字，白天夜晚都用深色
  var STAR_FILL = ['var(--_empty)', 'var(--_mint)', 'var(--_blue)', 'var(--_gold)'];
  var CYCLE = ['var(--_gold)', 'var(--_mint)', 'var(--_blue)', 'var(--_coral)', 'var(--_grape)'];
  var GRADE_FILL = { S: 'var(--_gold)', A: 'var(--_mint)', B: 'var(--_blue)', C: 'var(--_grape)', D: 'var(--_empty)' };
  var WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

  var STYLE =
    '.lc{--_line:var(--lc-line,#3A2B52);--_text:var(--lc-text,#3A2B52);--_soft:var(--lc-soft,#8474A6);' +
    '--_paper:var(--lc-paper,#FFFDF5);--_empty:var(--lc-empty,#E9E2F5);--_gold:var(--lc-gold,#FFD44D);' +
    '--_mint:var(--lc-mint,#62D9B0);--_blue:var(--lc-blue,#4FB8FF);--_coral:var(--lc-coral,#FF8A7A);--_grape:var(--lc-grape,#B79CFF);' +
    'position:relative;color:var(--_text);font-variant-numeric:tabular-nums;-webkit-tap-highlight-color:transparent}' +
    '.lc svg{display:block;overflow:visible}' +
    '.lc [tabindex]{cursor:pointer;outline:none}' +
    '.lc [tabindex]:focus-visible{outline:3px solid var(--_blue);outline-offset:2px;border-radius:8px}' +
    '.lc-tip{position:absolute;z-index:3;pointer-events:none;transform:translate(-50%,calc(-100% - 10px));white-space:nowrap;' +
    'background:var(--_paper);border:2.5px solid var(--_line);border-radius:14px;padding:6px 11px;' +
    'font-size:12px;line-height:1.45;color:var(--_soft);box-shadow:0 3px 0 var(--_line)}' +
    '.lc-tip b{display:block;color:var(--_text);font-size:15px;font-weight:800}' +
    '.lc-tip i{font-style:normal;display:flex;align-items:center;gap:6px}' +
    '.lc-tip i s{display:inline-block;width:10px;height:10px;border-radius:3px;border:1.5px solid var(--_line)}' +
    '.lc-empty{padding:20px 8px;text-align:center;font-size:13px;line-height:1.6;color:var(--_soft)}' +
    '.lc-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}' +
    '.lc-legend{display:flex;flex-wrap:wrap;gap:4px 14px;margin:0 0 10px;font-size:12px;color:var(--_soft)}' +
    '.lc-legend span{display:inline-flex;align-items:center;gap:6px}' +
    '.lc-legend s{display:inline-block;width:12px;height:12px;border-radius:4px;border:2px solid var(--_line)}' +

    '.lc-buddy{display:flex;align-items:center;gap:12px}' +
    '.lc-buddy-fig{flex:none;width:68px;animation:lc-hop 1.5s ease-in-out infinite}' +
    '.lc-bubble{position:relative;margin:0;padding:10px 13px;background:var(--_paper);border:2.5px solid var(--_line);border-radius:18px;' +
    'box-shadow:0 3px 0 var(--_line);font-size:14px;line-height:1.55;font-weight:600}' +
    '.lc-bubble:before{content:"";position:absolute;left:-8px;top:50%;width:12px;height:12px;margin-top:-6px;background:var(--_paper);' +
    'border-left:2.5px solid var(--_line);border-bottom:2.5px solid var(--_line);transform:rotate(45deg)}' +

    '.lc-map{overflow-x:auto;overflow-y:hidden;border:2.5px solid var(--_line);border-radius:16px;scrollbar-width:none;' +
    'background:linear-gradient(var(--lc-sky1,#BFEAFF),var(--lc-sky2,#EAF9FF))}' +
    '.lc-map::-webkit-scrollbar{display:none}' +
    '.lc-map text{font-size:10.5px;fill:var(--_soft);font-weight:600}' +
    '.lc-map .lc-on{fill:' + ON + ';font-size:11px;font-weight:800}' +
    '.lc-map .lc-now{fill:var(--_text);font-weight:800}' +
    '.lc-hop{animation:lc-hop 1.5s ease-in-out infinite;transform-box:fill-box}' +
    '.lc-pop{animation:lc-pop .45s cubic-bezier(.3,1.6,.5,1) both;transform-box:fill-box;transform-origin:center}' +

    '.lc-stamps{display:grid;grid-template-columns:2.7em repeat(7,1fr) 1.3em;gap:6px;align-items:center;font-size:11px;color:var(--_soft)}' +
    '.lc-stamps .lc-h{text-align:center;font-weight:700}' +
    '.lc-stamps .lc-wk{font-weight:600;text-align:right;padding-right:2px}' +
    '.lc-st{aspect-ratio:1;max-width:38px;width:100%;margin:0 auto;border-radius:50%;display:grid;place-items:center;border:2.5px solid var(--_line)}' +
    '.lc-st0{border:2px dashed var(--_soft);opacity:.45}' +
    '.lc-st1{background:var(--_mint)}.lc-st2{background:var(--_blue)}.lc-st3{background:var(--_gold);box-shadow:0 2px 0 var(--_line)}' +
    '.lc-st-off{visibility:hidden}' +
    '.lc-st-today{outline:2.5px solid var(--_coral);outline-offset:2px}' +
    '.lc-stamp-key{display:flex;justify-content:flex-end;align-items:center;gap:10px;margin-top:10px;font-size:11px;color:var(--_soft)}' +
    '.lc-stamp-key span{display:inline-flex;align-items:center;gap:4px}' +
    '.lc-stamp-key .lc-st{width:16px;border-width:2px;margin:0}' +

    '.lc-gauges{display:grid;gap:14px}' +
    '.lc-gauge{display:grid;grid-template-columns:38px 1fr 36px;gap:10px;align-items:center}' +
    '.lc-chip{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;border:2.5px solid var(--_line);box-shadow:0 2px 0 var(--_line)}' +
    '.lc-gauge-top{display:flex;justify-content:space-between;align-items:baseline;font-size:14px;font-weight:700;margin-bottom:5px}' +
    '.lc-gauge-top small{font-weight:500;font-size:11px;color:var(--_soft);margin-left:5px}' +
    '.lc-bar{height:16px;border-radius:9px;border:2.5px solid var(--_line);background:var(--_empty);overflow:hidden}' +
    '.lc-bar i{display:block;height:100%;border-right:2.5px solid var(--_line);border-radius:0 7px 7px 0;' +
    'background-image:repeating-linear-gradient(-45deg,rgba(255,255,255,.4) 0 6px,transparent 6px 12px)}' +
    '.lc-bar i[data-zero]{border:0}' +
    '.lc-grade{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;border:2.5px solid var(--_line);' +
    'font-size:17px;font-weight:900;color:' + ON + '}' +

    '.lc-pillars{display:flex;gap:6px;align-items:flex-end}' +
    '.lc-pillar{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;font-size:11px}' +
    '.lc-pillar-track{height:118px;width:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center}' +
    '.lc-pillar-val{font-weight:800;margin-bottom:3px;display:flex;flex-direction:column;align-items:center}' +
    '.lc-pillar-body{width:100%;max-width:36px;min-height:12px;border:2.5px solid var(--_line);border-radius:13px 13px 6px 6px;' +
    'display:flex;justify-content:center;padding-top:7px;box-sizing:border-box}' +
    '.lc-pillar-body[data-none]{border-style:dashed;border-color:var(--_soft);opacity:.5}' +
    '.lc-pillar-label{margin-top:6px;font-weight:700;color:var(--_soft)}' +
    '.lc-pillar-tag{margin-top:3px;height:16px;font-size:10px;font-weight:700;white-space:nowrap}' +
    '.lc-pillar-tag b{display:inline-block;padding:0 5px;border-radius:8px;border:1.5px solid var(--_line);background:var(--_coral);color:' + ON + ';line-height:13px}' +

    '.lc-stack{display:flex;gap:6px;align-items:flex-end}' +
    '.lc-stack-col{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;font-size:11px}' +
    '.lc-stack-track{height:126px;width:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center}' +
    '.lc-stack-val{font-weight:800;margin-bottom:3px}' +
    '.lc-stack-body{width:100%;max-width:30px;border:2.5px solid var(--_line);border-radius:10px 10px 5px 5px;overflow:hidden;display:flex;flex-direction:column-reverse;box-sizing:border-box}' +
    '.lc-stack-body i{display:block;box-sizing:border-box}' +
    '.lc-stack-body i+i{border-bottom:2px solid var(--_line)}' +
    '.lc-stack-label{margin-top:6px;font-weight:600;color:var(--_soft);height:14px;white-space:nowrap}' +

    '.lc-boss{display:grid;grid-template-columns:78px 1fr;gap:12px;align-items:center}' +
    '.lc-boss-fig{width:78px}' +
    '.lc-boss-fig.lc-wiggle{animation:lc-wiggle .5s ease-in-out}' +
    '.lc-boss-title{font-size:15px;font-weight:800;margin:0 0 6px}' +
    '.lc-boss-hp{display:flex;justify-content:space-between;font-size:11px;font-weight:700;color:var(--_soft);margin-bottom:4px}' +
    '.lc-boss .lc-bar{height:20px;border-radius:11px}' +
    '.lc-boss .lc-bar i{background-color:var(--_coral);border-radius:0 9px 9px 0}' +
    '.lc-boss-note{margin:7px 0 0;font-size:13px;line-height:1.5}' +

    '.lc-line svg{width:100%;height:auto;touch-action:pan-y}' +
    '.lc-line text{font-size:10px;fill:var(--_soft);font-weight:600}' +
    '.lc-line .lc-end{fill:var(--_text);font-size:12px;font-weight:800}' +
    '.lc-line .lc-hit{fill:transparent}' +

    '.lc-badges{display:grid;grid-template-columns:repeat(4,1fr);gap:14px 6px}' +
    '.lc-badge{display:flex;flex-direction:column;align-items:center;text-align:center;font-size:11px;font-weight:700;line-height:1.3}' +
    '.lc-medal{position:relative;width:52px;height:52px;border-radius:50%;display:grid;place-items:center;border:2.5px solid var(--_line);' +
    'box-shadow:0 3px 0 var(--_line);margin-bottom:7px}' +
    '.lc-medal:after{content:"";position:absolute;left:9px;top:7px;width:12px;height:7px;border-radius:50%;background:rgba(255,255,255,.65);transform:rotate(-28deg)}' +
    '.lc-badge[data-locked] .lc-medal{background:transparent;border:2px dashed var(--_soft);box-shadow:none;opacity:.7}' +
    '.lc-badge[data-locked] .lc-medal:after{display:none}' +
    '.lc-badge[data-locked]{color:var(--_soft)}' +
    '.lc-badge-bar{width:44px;height:6px;border-radius:3px;background:var(--_empty);overflow:hidden;margin-top:4px}' +
    '.lc-badge-bar i{display:block;height:100%;background:var(--_mint);border-radius:3px}' +
    '.lc-badge small{font-weight:600;font-size:10px;color:var(--_soft);margin-top:2px}' +

    '@keyframes lc-hop{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}' +
    '@keyframes lc-pop{from{transform:scale(0) rotate(-50deg);opacity:0}to{transform:scale(1) rotate(0);opacity:1}}' +
    '@keyframes lc-wiggle{0%,100%{transform:rotate(0)}20%{transform:rotate(-9deg)}50%{transform:rotate(8deg)}80%{transform:rotate(-4deg)}}' +
    '@media (prefers-reduced-motion:reduce){.lc *,.lc{animation:none!important}}';

  // ───────────────────────── 共用小工具 ─────────────────────────

  function ensureStyle() {
    if (document.getElementById('lc-style')) return;
    var st = document.createElement('style');
    st.id = 'lc-style';
    st.textContent = STYLE;
    document.head.appendChild(st);
  }

  function svgEl(name, attrs, parent) {
    var el = document.createElementNS(NS, name);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(el);
    return el;
  }

  function h(tag, cls, text, parent) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    if (parent) parent.appendChild(el);
    return el;
  }

  function isNum(v) {
    return typeof v === 'number' && isFinite(v);
  }

  function fmt(v, decimals) {
    if (!isNum(v)) return '—';
    var parts = v.toFixed(decimals || 0).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }

  function niceStep(rough) {
    if (!(rough > 0)) return 1;
    var pow = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
    var steps = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < steps.length; i++) {
      if (steps[i] * pow >= rough - 1e-9) return steps[i] * pow;
    }
    return pow * 10;
  }

  function start(container, ariaLabel) {
    ensureStyle();
    container.textContent = '';
    container.classList.add('lc');
    if (ariaLabel) {
      container.setAttribute('role', 'group');
      container.setAttribute('aria-label', ariaLabel);
    }
  }

  function empty(container, message) {
    h('p', 'lc-empty', message || '資料還不夠，多記幾天就會出現。', container);
  }

  function srTable(container, head, rows) {
    var table = h('table', 'lc-sr', null, container);
    var tr = table.createTHead().insertRow();
    head.forEach(function (x) { h('th', '', x, tr); });
    var body = table.createTBody();
    rows.forEach(function (r) {
      var row = body.insertRow();
      r.forEach(function (c) { row.insertCell().textContent = c; });
    });
  }

  /** 小泡泡：show(目標元素, 大字, [小字或 {text,color}])，會自己對齊目標上方並避開左右邊界 */
  function makeTip(container) {
    var tip = h('div', 'lc-tip', null, container);
    tip.hidden = true;
    var api = {
      show: function (target, value, lines) {
        tip.textContent = '';
        h('b', '', value, tip);
        (lines || []).forEach(function (l) {
          if (!l) return;
          var row = h('i', '', null, tip);
          if (l.color) h('s', '', null, row).style.background = l.color;
          row.appendChild(document.createTextNode(l.text || l));
        });
        tip.hidden = false;
        var c = container.getBoundingClientRect();
        var r = target.getBoundingClientRect();
        var half = tip.offsetWidth / 2;
        var x = r.left + r.width / 2 - c.left;
        x = Math.max(half + 2, Math.min(c.width - half - 2, x));
        tip.style.left = x + 'px';
        tip.style.top = (r.top - c.top) + 'px';
      },
      hide: function () { tip.hidden = true; }
    };
    return api;
  }

  function bind(el, tip, value, lines) {
    el.setAttribute('tabindex', '0');
    var on = function () {
      tip.show(el, value, lines);
      document.addEventListener('pointerdown', function away(e) {
        if (!el.contains(e.target)) tip.hide();
      }, { once: true, capture: true });
    };
    el.addEventListener('pointerenter', on);
    el.addEventListener('focus', on);
    el.addEventListener('click', on);
    el.addEventListener('pointerleave', tip.hide);
    el.addEventListener('blur', tip.hide);
  }

  function starPath(cx, cy, R) {
    var r = R * 0.52;
    var d = '';
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + i * Math.PI / 5;
      var rad = i % 2 ? r : R;
      d += (i ? 'L' : 'M') + (cx + rad * Math.cos(a)).toFixed(2) + ' ' + (cy + rad * Math.sin(a)).toFixed(2);
    }
    return d + 'Z';
  }

  function starSvg(size, fill, parent) {
    var svg = svgEl('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' }, parent);
    svgEl('path', { d: starPath(12, 12.6, 9.5), fill: fill, stroke: ON, 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
    return svg;
  }

  // 小圖示（24 格）：F 代表填色
  var GLYPHS = {
    star: [['path', { d: starPath(12, 12.6, 9), fill: 'F' }]],
    flame: [['path', { d: 'M12 3c1 4 5.5 5.5 5.5 10.5a5.5 5.5 0 0 1-11 0c0-2 .9-3.4 2-4.4.3 1.6 1 2.4 1.9 2.7C10.9 9 10.5 6 12 3z', fill: 'F' }]],
    sun: [['circle', { cx: 12, cy: 12, r: 4.6, fill: 'F' }],
      ['path', { d: 'M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8', fill: 'none' }]],
    moon: [['path', { d: 'M15.5 3.5a8.6 8.6 0 1 0 5.2 13.4A7.2 7.2 0 0 1 15.5 3.5z', fill: 'F' }]],
    compass: [['circle', { cx: 12, cy: 12, r: 8.8, fill: 'F' }], ['path', { d: 'M15.8 8.2l-2.2 5.4-5.4 2.2 2.2-5.4z', fill: '#FFFDF5' }]],
    camera: [['path', { d: 'M3.5 8h3.2L8.4 5.6h7.2L17.3 8h3.2v11h-17z', fill: 'F' }], ['circle', { cx: 12, cy: 13.2, r: 3.2, fill: '#FFFDF5' }]],
    bolt: [['path', { d: 'M13.5 2.5L5 13.2h5.2l-1.2 8.3 8.5-11h-5.2z', fill: 'F' }]],
    crown: [['path', { d: 'M4 18.5h16l1.2-10.5-5.2 4L12 5l-4 7-5.2-4z', fill: 'F' }]],
    flag: [['path', { d: 'M6.5 5h11l-2.6 3.6L17.5 12h-11z', fill: 'F' }], ['path', { d: 'M6.5 21V4', fill: 'none' }]],
    shield: [['path', { d: 'M12 3l8 3v6c0 4.6-3.4 7.8-8 9-4.6-1.200-8-4.4-8-9V6z', fill: 'F' }], ['path', { d: 'M8.6 12l2.4 2.4 4.4-4.6', fill: 'none' }]],
    medal: [['path', { d: 'M8 2.5l2.6 6M16 2.5l-2.6 6', fill: 'none' }], ['circle', { cx: 12, cy: 14.5, r: 6, fill: 'F' }]]
  };

  function glyph(name, size, fill, stroke, parent) {
    var svg = svgEl('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' }, parent);
    (GLYPHS[name] || GLYPHS.star).forEach(function (part) {
      var attrs = { stroke: stroke || ON, 'stroke-width': 1.9, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
      Object.keys(part[1]).forEach(function (k) { attrs[k] = part[1][k] === 'F' ? fill : part[1][k]; });
      svgEl(part[0], attrs, svg);
    });
    return svg;
  }

  /** 吉祥物「小屯」：頭上長芽的小圓包。mood：happy / ok / sleepy。畫在 64 格的座標裡。 */
  function drawBuddy(parent, mood) {
    var ink = { stroke: ON, 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
    function put(tag, attrs, extra) {
      var a = {};
      Object.keys(extra || {}).forEach(function (k) { a[k] = extra[k]; });
      Object.keys(attrs).forEach(function (k) { a[k] = attrs[k]; });
      return svgEl(tag, a, parent);
    }
    put('path', { d: 'M32 16V8', fill: 'none' }, ink);
    put('path', { d: 'M32 9c-2-6-9-6-11-3 2 4 8 5 11 3z', fill: '#62D9B0' }, ink);
    put('path', { d: 'M32 9c2-5 8-5 10-2-2 3-7 4-10 2z', fill: '#8FE8C6' }, ink);
    put('path', { d: 'M8 40C8 23 20 15 32 15s24 8 24 25c0 12-10 18-24 18S8 52 8 40z', fill: '#FFD44D' }, ink);
    put('ellipse', { cx: 18, cy: 45, rx: 4.5, ry: 2.8, fill: '#FF8A7A', opacity: 0.75 });
    put('ellipse', { cx: 46, cy: 45, rx: 4.5, ry: 2.8, fill: '#FF8A7A', opacity: 0.75 });
    if (mood === 'sleepy') {
      put('path', { d: 'M21 38q3.500 3 7 0M36 38q3.500 3 7 0', fill: 'none' }, ink);
      put('circle', { cx: 32, cy: 46, r: 2, fill: ON });
    } else {
      put('ellipse', { cx: 25, cy: 37, rx: 2.8, ry: mood === 'happy' ? 4.2 : 3, fill: ON });
      put('ellipse', { cx: 39, cy: 37, rx: 2.8, ry: mood === 'happy' ? 4.2 : 3, fill: ON });
      put('circle', { cx: 26, cy: 35.5, r: 1, fill: '#fff' });
      put('circle', { cx: 40, cy: 35.5, r: 1, fill: '#fff' });
      if (mood === 'happy') put('path', { d: 'M27.5 43.5Q32 51 36.5 43.5z', fill: '#E8556B', 'stroke-width': 2.4 }, ink);
      else put('path', { d: 'M28.5 45.500q3.500 2.500 7 0', fill: 'none', 'stroke-width': 2.6 }, ink);
    }
  }

  /** 螢幕魔王：長角的手機。down = 被打倒了 */
  function drawBoss(parent, down) {
    var ink = { stroke: ON, 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
    function put(tag, attrs, withInk) {
      var a = {};
      if (withInk) Object.keys(ink).forEach(function (k) { a[k] = ink[k]; });
      Object.keys(attrs).forEach(function (k) { a[k] = attrs[k]; });
      return svgEl(tag, a, parent);
    }
    var body = down ? '#D6CCEE' : '#B79CFF';
    put('path', { d: 'M17 12L13 2l10 6z', fill: '#FF8A7A' }, true);
    put('path', { d: 'M47 12l4-10-10 6z', fill: '#FF8A7A' }, true);
    put('rect', { x: 13, y: 8, width: 38, height: 52, rx: 10, fill: body }, true);
    put('rect', { x: 19, y: 14, width: 26, height: 32, rx: 5, fill: '#2B2140' }, true);
    put('circle', { cx: 32, cy: 53, r: 2.4, fill: ON });
    var face = { stroke: '#FFFDF5', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none' };
    function line(d, color) {
      var a = {};
      Object.keys(face).forEach(function (k) { a[k] = face[k]; });
      a.d = d;
      if (color) a.stroke = color;
      svgEl('path', a, parent);
    }
    if (down) {
      line('M23 23l5 5M28 23l-5 5M36 23l5 5M41 23l-5 5');
      line('M25 38q3.500-3 7 0t7 0');
    } else {
      line('M22.500 21l6 3M41.500 21l-6 3', '#FF8A7A');
      put('circle', { cx: 26, cy: 28, r: 2.6, fill: '#FFFDF5' });
      put('circle', { cx: 38, cy: 28, r: 2.6, fill: '#FFFDF5' });
      line('M24 38l3-2.500 2.500 2.500 2.500-2.500 2.500 2.500 2.500-2.500 3 2.500');
    }
  }

  function parseDate(str) {
    var p = String(str).split('-');
    return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
  }
  function mondayIndex(date) { return (date.getUTCDay() + 6) % 7; }
  function md(date) { return (date.getUTCMonth() + 1) + '/' + date.getUTCDate(); }

  // ───────────────────────── 吉祥物＋一句話 ─────────────────────────

  /** opts：{ mood: 'happy'|'ok'|'sleepy', text } */
  function buddy(container, opts) {
    start(container);
    var wrap = h('div', 'lc-buddy', null, container);
    var fig = h('span', 'lc-buddy-fig', null, wrap);
    var svg = svgEl('svg', { viewBox: '0 0 64 64', width: '100%', role: 'img', 'aria-label': '小屯' }, fig);
    drawBuddy(svg, opts.mood || 'ok');
    h('p', 'lc-bubble', opts.text || '', wrap);
  }

  // ───────────────────────── 關卡地圖 ─────────────────────────

  /**
   * opts：{ stages: [{ label, rate(0–100 或 null), stars(0–3), tip }], name, mood, empty }
   * 最後一個 stage 當成「這一週」，小屯會站在上面。超過螢幕寬就可以左右滑，一打開停在最新的那週。
   */
  function stageMap(container, opts) {
    start(container, opts.name || '每週關卡');
    var stages = opts.stages || [];
    if (!stages.some(function (s) { return isNum(s.rate); })) { empty(container, opts.empty); return; }

    var n = stages.length;
    var pad = 36;
    var gap = n <= 6 ? (W - pad * 2) / Math.max(1, n - 1) : 58;
    var width = Math.max(W, pad * 2 + gap * (n - 1));
    var H = 200;
    var pts = stages.map(function (s, i) {
      return { x: pad + gap * i, y: 126 + 20 * Math.sin(i * 1.15 + 0.6) };
    });

    var wrap = h('div', 'lc-map', null, container);
    var svg = svgEl('svg', { viewBox: '0 0 ' + width + ' ' + H, role: 'img', 'aria-label': opts.name || '每週關卡' }, wrap);
    svg.style.width = (width / W * 100) + '%';
    svg.style.height = 'auto';

    // 背景：雲和山丘
    for (var c = 0; c * 150 < width; c++) {
      var cx = 46 + c * 150;
      var cy = 24 + (c % 3) * 13;
      var cloud = svgEl('g', { fill: 'var(--lc-cloud,#FFFFFF)', opacity: 0.9 }, svg);
      svgEl('circle', { cx: cx, cy: cy, r: 9 }, cloud);
      svgEl('circle', { cx: cx + 11, cy: cy - 4, r: 11 }, cloud);
      svgEl('circle', { cx: cx + 23, cy: cy, r: 8 }, cloud);
      svgEl('rect', { x: cx - 2, y: cy, width: 27, height: 9, rx: 4 }, cloud);
    }
    for (var k = 0; k * 170 < width + 170; k++) {
      svgEl('ellipse', { cx: k * 170 - 20, cy: H + 22, rx: 120, ry: 58, fill: 'var(--lc-hill,#A9E8B8)', opacity: 0.75 }, svg);
      svgEl('ellipse', { cx: k * 170 + 70, cy: H + 30, rx: 110, ry: 52, fill: 'var(--lc-hill,#A9E8B8)' }, svg);
    }

    // 路
    var d = '';
    pts.forEach(function (p, i) {
      if (!i) { d = 'M' + p.x + ' ' + p.y; return; }
      var q = pts[i - 1];
      d += 'C' + (q.x + gap / 2) + ' ' + q.y + ' ' + (p.x - gap / 2) + ' ' + p.y + ' ' + p.x + ' ' + p.y;
    });
    svgEl('path', { d: d, fill: 'none', stroke: LINE, 'stroke-width': 15, 'stroke-linecap': 'round' }, svg);
    svgEl('path', { d: d, fill: 'none', stroke: 'var(--_paper)', 'stroke-width': 10, 'stroke-linecap': 'round' }, svg);
    svgEl('path', { d: d, fill: 'none', stroke: 'var(--_gold)', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-dasharray': '0.1 8' }, svg);

    var tip = makeTip(container);
    wrap.addEventListener('scroll', tip.hide);

    stages.forEach(function (s, i) {
      var p = pts[i];
      var has = isNum(s.rate);
      var stars = has ? Math.max(0, Math.min(3, s.stars || 0)) : 0;
      var last = i === n - 1;
      var g = svgEl('g', {}, svg);

      svgEl('circle', { cx: p.x, cy: p.y + 3, r: 17, fill: LINE }, g);
      var node = svgEl('circle', { cx: p.x, cy: p.y, r: 17, fill: has ? STAR_FILL[stars] : 'var(--_paper)', stroke: LINE, 'stroke-width': 2.5 }, g);
      if (!has) node.setAttribute('stroke-dasharray', '4 4');
      var t = svgEl('text', { x: p.x, y: p.y + 4, 'text-anchor': 'middle', 'class': 'lc-on' }, g);
      t.textContent = has ? s.rate + '%' : '—';

      for (var j = 0; j < 3; j++) {
        var earned = j < stars;
        var st = svgEl('path', {
          d: starPath(p.x + (j - 1) * 11.5, p.y - 27 - (j === 1 ? 3.5 : 0), 5.8),
          fill: earned ? 'var(--_gold)' : 'var(--_paper)', stroke: LINE, 'stroke-width': 1.6, 'stroke-linejoin': 'round'
        }, g);
        if (earned) {
          st.setAttribute('class', 'lc-pop');
          st.style.animationDelay = (Math.max(0, i - (n - 8)) * 70 + j * 90) + 'ms';
        } else {
          st.setAttribute('opacity', has ? 0.55 : 0.3);
        }
      }

      var lab = svgEl('text', { x: p.x, y: p.y + 35, 'text-anchor': 'middle' }, g);
      lab.textContent = last ? '這週' : s.label;
      if (last) lab.setAttribute('class', 'lc-now');

      if (last) {
        var hold = svgEl('g', { transform: 'translate(' + (p.x - 18) + ' ' + (p.y - 78) + ') scale(0.5625)' }, g);
        drawBuddy(svgEl('g', { 'class': 'lc-hop' }, hold), opts.mood || 'happy');
      }

      var hit = svgEl('circle', { cx: p.x, cy: p.y - 8, r: 27, fill: 'transparent' }, g);
      bind(hit, tip, has ? s.rate + '%　' + (stars ? '★'.repeat(stars) : '還沒拿到星') : '這週還沒有結果', [s.tip]);
    });

    wrap.scrollLeft = wrap.scrollWidth;
    srTable(container, ['週', '達成率', '星星'], stages.map(function (s) {
      return [s.label, isNum(s.rate) ? s.rate + '%' : '沒有紀錄', (s.stars || 0) + ' 顆'];
    }));
  }

  // ───────────────────────── 集章本 ─────────────────────────

  /**
   * opts：{ days: [{ date: 'YYYY-MM-DD', value }], weeks: 最多顯示幾週（預設 8）, unit, name }
   * 一天一個章：0 是空格、1 小章、2 中章、3 以上金章。整週都有章的那一列會多一個皇冠。
   */
  function stamps(container, opts) {
    start(container, opts.name || '每天的紀錄');
    var days = opts.days || [];
    if (!days.length) { empty(container, opts.empty); return; }
    var unit = opts.unit || ' 張';
    var byDate = {};
    days.forEach(function (d) { byDate[d.date] = d.value; });
    var lastDate = days[days.length - 1].date;
    var end = parseDate(lastDate);
    var monday = new Date(end.getTime() - mondayIndex(end) * 864e5);
    var firstInRange = parseDate(days[0].date);
    var rows = Math.min(opts.weeks || 8, Math.ceil((monday - firstInRange) / (7 * 864e5)) + 1);

    var grid = h('div', 'lc-stamps', null, container);
    var tip = makeTip(container);
    h('span', '', '', grid);
    WEEKDAYS.forEach(function (w) { h('span', 'lc-h', w, grid); });
    h('span', '', '', grid);

    for (var r = rows - 1; r >= 0; r--) {
      var rowStart = new Date(monday.getTime() - r * 7 * 864e5);
      h('span', 'lc-wk', md(rowStart), grid);
      var full = true;
      for (var c = 0; c < 7; c++) {
        var day = new Date(rowStart.getTime() + c * 864e5);
        var key = day.toISOString().slice(0, 10);
        var v = byDate[key];
        var cell = h('span', 'lc-st', null, grid);
        if (v === undefined) { cell.classList.add('lc-st-off'); full = false; continue; }
        var level = v >= 3 ? 3 : v >= 2 ? 2 : v >= 1 ? 1 : 0;
        cell.classList.add('lc-st' + level);
        if (!level) full = false;
        if (level) {
          starSvg([0, 13, 17, 21][level], level === 3 ? '#FFFDF5' : '#FFFDF5', cell);
          cell.style.transform = 'rotate(' + ((day.getUTCDate() * 37) % 13 - 6) + 'deg)';
        }
        if (key === lastDate) cell.classList.add('lc-st-today');
        bind(cell, tip, level ? fmt(v) + unit : '這天沒有章', [md(day) + '　週' + WEEKDAYS[c]]);
      }
      var crown = h('span', '', null, grid);
      if (full) {
        glyph('crown', 16, 'var(--_gold)', null, crown);
        crown.title = '整週每天都有章';
      }
    }

    var key = h('div', 'lc-stamp-key', null, container);
    [['沒做', 0], ['1' + unit, 1], ['2' + unit, 2], ['3' + unit + '以上', 3]].forEach(function (k) {
      var item = h('span', '', null, key);
      h('span', 'lc-st lc-st' + k[1], null, item);
      item.appendChild(document.createTextNode(k[0]));
    });
    srTable(container, ['日期', '完成'], days.map(function (d) { return [d.date, fmt(d.value) + unit]; }));
  }

  // ───────────────────────── 能量條＋評等 ─────────────────────────

  /** opts：{ rows: [{ label, value(0–100 或 null), note, grade, icon }], name } */
  function gauges(container, opts) {
    start(container, opts.name);
    var wrap = h('div', 'lc-gauges', null, container);
    (opts.rows || []).forEach(function (r, i) {
      var color = CYCLE[i % CYCLE.length];
      var row = h('div', 'lc-gauge', null, wrap);
      var chip = h('span', 'lc-chip', null, row);
      chip.style.background = color;
      glyph(r.icon || 'star', 22, '#FFFDF5', null, chip);

      var mid = h('div', '', null, row);
      var top = h('div', 'lc-gauge-top', null, mid);
      h('span', '', r.label, top);
      var fig = h('span', '', isNum(r.value) ? r.value + '%' : '還沒有紀錄', top);
      if (r.note && isNum(r.value)) h('small', '', r.note, fig);
      var bar = h('div', 'lc-bar', null, mid);
      var fill = h('i', '', null, bar);
      var pct = isNum(r.value) ? Math.max(0, Math.min(100, r.value)) : 0;
      fill.style.width = pct + '%';
      fill.style.backgroundColor = color;
      if (!pct) fill.setAttribute('data-zero', '');
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', r.label + ' ' + (isNum(r.value) ? r.value + '%' : '還沒有紀錄'));

      var grade = h('span', 'lc-grade', r.grade || '–', row);
      grade.style.background = GRADE_FILL[r.grade] || 'var(--_empty)';
      grade.title = '評等';
    });
  }

  // ───────────────────────── 有表情的柱子 ─────────────────────────

  function face(parent, value) {
    var svg = svgEl('svg', { viewBox: '0 0 22 13', width: 22, height: 13, 'aria-hidden': 'true' }, parent);
    var mouth = value >= 70 ? 'M7 8q4 4.500 8 0' : value >= 45 ? 'M8 10h6' : 'M7 11q4-3.500 8 0';
    svgEl('circle', { cx: 6, cy: 3.5, r: 1.8, fill: ON }, svg);
    svgEl('circle', { cx: 16, cy: 3.5, r: 1.8, fill: ON }, svg);
    svgEl('path', { d: mouth, fill: 'none', stroke: ON, 'stroke-width': 1.9, 'stroke-linecap': 'round' }, svg);
  }

  /**
   * opts：{ items: [{ label, value(或 null), tip }], unit, max, name, worstTag }
   * 最高的戴皇冠、最低的標 worstTag（預設「最常漏」）。
   */
  function pillars(container, opts) {
    start(container, opts.name);
    var items = opts.items || [];
    var valid = items.filter(function (x) { return isNum(x.value); });
    if (!valid.length) { empty(container, opts.empty); return; }
    var unit = opts.unit || '';
    var max = opts.max || Math.max.apply(null, valid.map(function (x) { return x.value; })) || 1;
    var best = null, worst = null;
    valid.forEach(function (x) {
      if (!best || x.value > best.value) best = x;
      if (!worst || x.value < worst.value) worst = x;
    });
    if (best === worst || best.value === worst.value) { best = worst = null; }

    var tip = makeTip(container);
    var wrap = h('div', 'lc-pillars', null, container);
    items.forEach(function (x) {
      var col = h('div', 'lc-pillar', null, wrap);
      var track = h('div', 'lc-pillar-track', null, col);
      var val = h('span', 'lc-pillar-val', null, track);
      if (x === best) glyph('crown', 16, 'var(--_gold)', null, val);
      val.appendChild(document.createTextNode(isNum(x.value) ? fmt(x.value) + (unit === '%' ? '' : '') : '—'));
      var body = h('div', 'lc-pillar-body', null, track);
      if (isNum(x.value)) {
        var px = Math.round(Math.max(0, Math.min(1, x.value / max)) * 80);
        body.style.height = Math.max(12, px) + 'px';
        body.style.background = x === best ? 'var(--_gold)' : x === worst ? 'var(--_coral)' : 'var(--_blue)';
        if (px >= 30) face(body, x.value / max * 100);
      } else {
        body.setAttribute('data-none', '');
      }
      h('span', 'lc-pillar-label', x.label, col);
      var tag = h('span', 'lc-pillar-tag', null, col);
      if (x === worst) h('b', '', opts.worstTag || '最常漏', tag);
      bind(col, tip, isNum(x.value) ? fmt(x.value) + unit : '還沒有紀錄', [x.tip || x.label]);
    });
    srTable(container, ['項目', opts.name || '數值'], items.map(function (x) {
      return [x.label, isNum(x.value) ? fmt(x.value) + unit : '沒有紀錄'];
    }));
  }

  // ───────────────────────── 疊積木 ─────────────────────────

  /** opts：{ items: [{ label, values: [由下到上], tip }], series: [名稱], unit, name, show: 最多幾欄（預設 12） } */
  function stack(container, opts) {
    start(container, opts.name);
    var series = opts.series || [];
    var colors = ['var(--_grape)', 'var(--_blue)', 'var(--_gold)', 'var(--_mint)', 'var(--_coral)'];
    var items = (opts.items || []).slice(-(opts.show || 12));
    var unit = opts.unit || '';
    var totals = items.map(function (x) { return (x.values || []).reduce(function (a, b) { return a + (b || 0); }, 0); });
    var max = Math.max.apply(null, totals.concat([0]));
    if (!(max > 0)) { empty(container, opts.empty); return; }

    var legend = h('div', 'lc-legend', null, container);
    series.forEach(function (name, i) {
      var item = h('span', '', null, legend);
      h('s', '', null, item).style.background = colors[i];
      item.appendChild(document.createTextNode(name));
    });

    var tip = makeTip(container);
    var wrap = h('div', 'lc-stack', null, container);
    var each = Math.ceil(items.length / 8);
    items.forEach(function (x, i) {
      var col = h('div', 'lc-stack-col', null, wrap);
      var track = h('div', 'lc-stack-track', null, col);
      h('span', 'lc-stack-val', totals[i] ? fmt(totals[i]) : '', track);
      if (totals[i]) {
        var body = h('div', 'lc-stack-body', null, track);
        (x.values || []).forEach(function (v, k) {
          if (!(v > 0)) return;
          var seg = h('i', '', null, body);
          seg.style.height = Math.max(5, Math.round(v / max * 100)) + 'px';
          seg.style.background = colors[k];
        });
      }
      h('span', 'lc-stack-label', (items.length - 1 - i) % each === 0 ? x.label : '', col);
      var lines = [];
      for (var k = series.length - 1; k >= 0; k--) {
        lines.push({ text: series[k] + '　' + fmt((x.values || [])[k] || 0) + unit, color: colors[k] });
      }
      lines.push(x.tip || x.label);
      bind(col, tip, fmt(totals[i]) + unit, lines);
    });
    srTable(container, ['項目'].concat(series), items.map(function (x) {
      return [x.label].concat(series.map(function (s, k) { return fmt((x.values || [])[k] || 0) + unit; }));
    }));
  }

  // ───────────────────────── 魔王血條 ─────────────────────────

  /** opts：直接丟 view.boss：{ title, target, baseline, current, logged, auto, projected, hp_pct, defeated }，可加 unit（預設「小時」） */
  function boss(container, opts) {
    start(container, '週 Boss');
    var unit = opts.unit || '小時';
    var hp = opts.defeated ? 0 : isNum(opts.hp_pct) ? Math.max(0, Math.min(100, Math.round(opts.hp_pct))) : 100;
    var wrap = h('div', 'lc-boss', null, container);
    var fig = h('span', 'lc-boss-fig', null, wrap);
    fig.setAttribute('tabindex', '0');
    var svg = svgEl('svg', { viewBox: '0 0 64 64', width: '100%', role: 'img', 'aria-label': opts.defeated ? '被打倒的螢幕魔王' : '螢幕魔王' }, fig);
    drawBoss(svg, !!opts.defeated);
    fig.addEventListener('click', function () {
      fig.classList.remove('lc-wiggle');
      void fig.offsetWidth;
      fig.classList.add('lc-wiggle');
    });

    var side = h('div', '', null, wrap);
    h('p', 'lc-boss-title', opts.title || '螢幕魔王', side);
    var top = h('div', 'lc-boss-hp', null, side);
    h('span', '', '魔王血量', top);
    h('span', '', hp + '%', top);
    var bar = h('div', 'lc-bar', null, side);
    var fill = h('i', '', null, bar);
    fill.style.width = hp + '%';
    if (!hp) fill.setAttribute('data-zero', '');

    var note;
    if (opts.defeated) note = '這週打倒了！現在 ' + fmt(opts.current, 1) + ' ' + unit + '，目標是 ' + fmt(opts.target) + ' ' + unit + '以下。';
    else if (!opts.logged || !isNum(opts.current)) note = '這週還沒有數字。壓到 ' + fmt(opts.target) + ' ' + unit + '以下就打倒牠。';
    else if (opts.auto && opts.projected <= opts.target) note = '這週已經用了 ' + fmt(opts.current, 1) + ' ' + unit + '，照這個速度整週大約 ' + fmt(opts.projected, 1) + ' ' + unit + '，守住就打倒。';
    else if (opts.auto) note = '這週已經用了 ' + fmt(opts.current, 1) + ' ' + unit + '，照這個速度整週大約 ' + fmt(opts.projected, 1) + ' ' + unit + '，要再少 ' + fmt(opts.projected - opts.target, 1) + ' ' + unit + '。';
    else if (opts.current <= opts.target) note = '現在 ' + fmt(opts.current, 1) + ' ' + unit + '，已經在目標內，撐到週日就打倒。';
    else note = '現在 ' + fmt(opts.current, 1) + ' ' + unit + '，再少 ' + fmt(opts.current - opts.target, 1) + ' ' + unit + '就打倒。';
    h('p', 'lc-boss-note', note, side);
  }

  // ───────────────────────── 長期走勢線 ─────────────────────────

  /**
   * opts：{ points: [{ label, value(或 null), tip }], name, unit, decimals, max, zoom, color,
   *         target: { value, label }, empty }
   * zoom：true 時 Y 軸不從 0 開始（睡眠、步數這種變化小的用）。
   */
  function line(container, opts) {
    start(container, opts.name);
    container.classList.add('lc-line');
    var pts = opts.points || [];
    var vals = pts.filter(function (p) { return isNum(p.value); }).map(function (p) { return p.value; });
    if (vals.length < 2) { empty(container, opts.empty); return; }
    var unit = opts.unit || '';
    var dec = opts.decimals || 0;
    var color = opts.color || 'var(--_blue)';
    var all = opts.target && isNum(opts.target.value) ? vals.concat([opts.target.value]) : vals;
    var hiV = Math.max.apply(null, all), loV = Math.min.apply(null, all);
    var lo = 0, hi, step;
    if (opts.zoom) {
      step = niceStep((hiV - loV || 1) / 3);
      lo = Math.floor(loV / step + 1e-9) * step;
      hi = Math.ceil(hiV / step - 1e-9) * step;
      if (hi === lo) hi = lo + step;
    } else {
      step = niceStep((opts.max || hiV) / 3);
      hi = opts.max || Math.ceil(hiV / step - 1e-9) * step;
    }

    var H = 164, L = 36, R = 16, T = 32, B = 24; // 上方留夠空間，終點的數字永遠放得下
    var iw = W - L - R, ih = H - T - B;
    var n = pts.length;
    function X(i) { return L + (n === 1 ? iw / 2 : iw * i / (n - 1)); }
    function Y(v) { return T + ih * (1 - (v - lo) / (hi - lo)); }
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': opts.name || '' }, container);

    var tickDec = step % 1 ? 1 : 0;
    for (var v = lo; v <= hi + 1e-9; v += step) {
      svgEl('path', { d: 'M' + L + ' ' + Y(v) + 'H' + (W - R), stroke: 'var(--_soft)', 'stroke-width': 1.5, 'stroke-dasharray': '0.1 6', 'stroke-linecap': 'round', opacity: 0.55 }, svg);
      var tl = svgEl('text', { x: L - 8, y: Y(v) + 3.5, 'text-anchor': 'end' }, svg);
      tl.textContent = fmt(v, tickDec) + (unit === '%' ? '%' : '');
    }
    if (opts.target && isNum(opts.target.value)) {
      var ty = Y(opts.target.value);
      svgEl('path', { d: 'M' + L + ' ' + ty + 'H' + (W - R), stroke: 'var(--_coral)', 'stroke-width': 2.5, 'stroke-dasharray': '6 5', 'stroke-linecap': 'round' }, svg);
      var tt = svgEl('text', { x: L + 4, y: ty - 6, 'text-anchor': 'start' }, svg);
      tt.textContent = opts.target.label || '';
    }

    var d = '', pen = false, lastI = -1;
    pts.forEach(function (p, i) {
      if (!isNum(p.value)) { pen = false; return; }
      d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.value).toFixed(1);
      pen = true; lastI = i;
    });
    svgEl('path', { d: d, fill: 'none', stroke: LINE, 'stroke-width': 7.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
    svgEl('path', { d: d, fill: 'none', stroke: color, 'stroke-width': 4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);

    var every = Math.ceil(n / 6);
    var dots = [];
    pts.forEach(function (p, i) {
      if ((n - 1 - i) % every === 0) {
        var xl = svgEl('text', { x: X(i), y: H - 6, 'text-anchor': i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle' }, svg);
        if (i === n - 1) xl.setAttribute('x', W - R + 10);
        if (i === 0) xl.setAttribute('x', L - 8);
        xl.textContent = p.label;
      }
      if (!isNum(p.value)) { dots.push(null); return; }
      if (i === lastI) {
        dots.push(svgEl('path', { d: starPath(X(i), Y(p.value), 10), fill: 'var(--_gold)', stroke: LINE, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }, svg));
        var end = svgEl('text', { x: X(i) + 6, y: Y(p.value) - 15, 'text-anchor': 'end', 'class': 'lc-end' }, svg);
        end.textContent = fmt(p.value, dec) + unit;
        if (Y(p.value) - 15 < 12) end.setAttribute('y', Y(p.value) + 26);
      } else {
        dots.push(svgEl('circle', { cx: X(i), cy: Y(p.value), r: 4.2, fill: 'var(--_paper)', stroke: LINE, 'stroke-width': 2.2 }, svg));
      }
    });

    var tip = makeTip(container);
    var bw = n > 1 ? iw / (n - 1) : iw;
    pts.forEach(function (p, i) {
      if (!dots[i]) return;
      var hit = svgEl('rect', { x: X(i) - bw / 2, y: Y(p.value) - 16, width: bw, height: 32, 'class': 'lc-hit' }, svg);
      bind(hit, tip, fmt(p.value, dec) + unit, [p.tip || p.label]);
    });
    srTable(container, ['期間', opts.name || '數值'], pts.map(function (p) {
      return [p.label, isNum(p.value) ? fmt(p.value, dec) + unit : '沒有紀錄'];
    }));
  }

  // ───────────────────────── 成就徽章牆 ─────────────────────────

  /** opts：{ items: LifeEngine.badges(...) 的結果 [{ name, desc, icon, value, goal, done }] } */
  function badges(container, opts) {
    start(container, opts.name || '成就徽章');
    var tip = makeTip(container);
    var wrap = h('div', 'lc-badges', null, container);
    (opts.items || []).forEach(function (b, i) {
      var el = h('div', 'lc-badge', null, wrap);
      var medal = h('span', 'lc-medal', null, el);
      if (b.done) {
        medal.style.background = CYCLE[i % CYCLE.length];
        glyph(b.icon, 28, '#FFFDF5', null, medal);
      } else {
        el.setAttribute('data-locked', '');
        glyph(b.icon, 26, 'none', 'var(--_soft)', medal);
      }
      h('span', '', b.name, el);
      if (!b.done) {
        var bar = h('span', 'lc-badge-bar', null, el);
        h('i', '', null, bar).style.width = Math.round(b.value / b.goal * 100) + '%';
        h('small', '', fmt(b.value) + '/' + fmt(b.goal), el);
      }
      bind(el, tip, b.name, [b.desc, b.done ? '已經拿到' : '還差 ' + fmt(b.goal - b.value)]);
    });
  }

  return {
    buddy: buddy, stageMap: stageMap, stamps: stamps, gauges: gauges, pillars: pillars,
    stack: stack, boss: boss, line: line, badges: badges, format: fmt
  };
})();
