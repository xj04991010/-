/**
 * LIFE OS 規則引擎（純 JavaScript，不依賴任何平台）
 *
 * 同一份檔案會用在兩個地方：
 *   1. web/engine.js            → 手機 Web App（試玩模式、解析 Hevy CSV）
 *   2. apps-script/Engine.gs    → Google Apps Script（正式資料寫進 Google Sheets）
 * 兩份內容必須一模一樣，改完請跑 `npm run sync` 同步。
 *
 * 資料長相：state = { status:{}, quests:[], metrics:[], library:[], shop:[], collection:[], insights:[] }
 * 對應 Google Sheets 的 7 張工作表。
 */
var LifeEngine = (function () {
  'use strict';

  // ───────────────────────── 固定設定 ─────────────────────────

  var LEVELS = [
    { lv: 1, xp: 0, title: '脫網新手' },
    { lv: 2, xp: 100, title: '台中拓荒者' },
    { lv: 3, xp: 250, title: '破圈行者' },
    { lv: 4, xp: 450, title: '現實掌控者' },
    { lv: 5, xp: 700, title: '伏黑體質覺醒' }
  ];

  var TIERS = {
    lazy: { label: '超懶保底', xp: 5, coins: 5, attr: 1 },
    normal: { label: '一般版', xp: 10, coins: 10, attr: 2 },
    hard: { label: '進階版', xp: 20, coins: 20, attr: 3 }
  };

  var SLOTS = {
    makeup: { label: '補考', opens: '00:00', order: 0 },
    morning: { label: '早起', opens: '05:00', order: 1 },
    evening: { label: '晚間', opens: '18:30', order: 2 },
    explore: { label: '北屯副本', opens: '00:00', order: 3 },
    chore: { label: '家務支線', opens: '00:00', order: 4 }
  };

  // AI 或手動填表時常見的寫法，統一轉成內部代號
  var SLOT_ALIASES = {
    '早起': 'morning', '早上': 'morning', '早晨': 'morning', 'am': 'morning',
    '晚間': 'evening', '晚上': 'evening', '傍晚': 'evening', 'pm': 'evening',
    '假日': 'explore', '副本': 'explore', '北屯副本': 'explore', '探索': 'explore', 'weekend': 'explore',
    '家務': 'chore', '支線': 'chore', '家務支線': 'chore', '洗床單': 'chore',
    '補考': 'makeup'
  };

  var ATTRS = {
    body: { label: '體魄' },
    radius: { label: '半徑' },
    link: { label: '連結' },
    order: { label: '秩序' },
    craft: { label: '本事' }
  };

  // 做這套系統的初衷。教練出任務、寫總結都以這個為準，使用者可以改（set_purpose）
  var DEFAULT_PURPOSE = '工作和生活要平衡；工作以外，幫自己累積可以隨時帶走、用得上的能力；把生活過好。';

  var ATTR_ALIASES = { '體魄': 'body', '半徑': 'radius', '連結': 'link', '秩序': 'order', '本事': 'craft', '能力': 'craft' };

  var SCHEMA = {
    status: [
      'level', 'title', 'xp', 'coins', 'streak',
      'body', 'radius', 'link', 'order', 'craft',
      'purpose', 'skills',
      'main_quest', 'last_bedsheet_date',
      'boss_title', 'boss_baseline', 'boss_target', 'boss_current', 'boss_week', 'boss_defeated',
      'coins_pending', 'miss_streak', 'streak_hold', 'last_active_date', 'last_rollover_date', 'app_open'
    ],
    quests: ['id', 'date', 'slot', 'title', 'normal', 'hard', 'lazy', 'status', 'chosen_tier', 'user_note', 'xp_awarded', 'attr', 'source'],
    metrics: ['date', 'steps', 'sleep_hours', 'workout_minutes', 'screen_hours_week', 'bench_kg', 'row_kg', 'weather', 'temp_max', 'temp_min', 'screen_minutes', 'wake_time', 'work_minutes', 'daylight_minutes'],
    library: ['category', 'title', 'how', 'source'],
    shop: ['id', 'item', 'cost', 'redeemed_count', 'last_redeemed'],
    collection: ['id', 'date', 'time', 'category', 'name', 'note', 'photo', 'lat', 'lng', 'place', 'weather', 'temp_c', 'quest_id', 'xp_awarded'],
    insights: ['id', 'date', 'kind', 'title', 'text']
  };

  // 現實收藏的分類。沒選就是「其他」，不強迫分類。
  var CATEGORIES = {
    place: { label: '地點', attr: 'radius' },
    people: { label: '人', attr: 'link' },
    food: { label: '吃的', attr: 'radius' },
    first: { label: '第一次', attr: 'radius' },
    work: { label: '作品', attr: 'craft' },
    other: { label: '其他', attr: 'radius' }
  };
  var CATEGORY_ALIASES = { '地點': 'place', '地方': 'place', '人': 'people', '吃的': 'food', '食物': 'food', '第一次': 'first', '作品': 'work', '成果': 'work', '其他': 'other' };
  var COLLECT_XP = 5;            // 每收一筆現實收藏的經驗值
  var COLLECT_DAILY_REWARDS = 3; // 每天前 3 筆有經驗值，之後照收但不加經驗

  var INSIGHT_KINDS = { weekly: '本週總結', monthly: '月總結', advice: '教練的建議', memory: '長期觀察筆記' };
  var EMPTY_MEMORY = '（空白）';
  var SIMILAR_AT = 0.6;          // 標題相似度超過這個數字，就當成「跟以前太像」

  var CRIT_STREAK = 3;        // 連勝滿 3 天，經驗值 2 倍
  var WARMUP_MISSES = 3;      // 連漏 3 天，任務降成暖身
  var BEDSHEET_DUE = 14;      // 兩週洗一次床單
  var BEDSHEET_OVERDUE = 21;  // 滿 3 週亮紅燈
  var BOSS_REWARD = { xp: 50, coins: 50 };
  var WORKOUT_TARGET = 3;     // 一三五重訓
  var STEP_GOAL = 8000;
  var SLEEP_GOAL = 7;

  // ───────────────────────── 小工具 ─────────────────────────

  function pad(n, len) {
    var s = String(n);
    while (s.length < (len || 2)) s = '0' + s;
    return s;
  }

  function fail(message) {
    var e = new Error(message);
    e.userFacing = true;
    throw e;
  }

  function num(v, fallback) {
    if (v === '' || v === null || v === undefined) return fallback === undefined ? 0 : fallback;
    if (typeof v === 'string') v = v.replace(/,/g, '').trim();
    var n = Number(v);
    return isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
  }

  function hasValue(v) {
    return !(v === '' || v === null || v === undefined);
  }

  function truthy(v) {
    return v === true || v === 1 || /^(true|yes|1|是)$/i.test(String(v));
  }

  function text(v) {
    return v === null || v === undefined ? '' : String(v).trim();
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  /** 把各種日期寫法（2026/12/6、2026-12-06、Date 物件）統一成 YYYY-MM-DD，認不得就回空字串 */
  function toDateStr(v) {
    if (!hasValue(v)) return '';
    if (Object.prototype.toString.call(v) === '[object Date]') {
      if (isNaN(v.getTime())) return '';
      return v.getFullYear() + '-' + pad(v.getMonth() + 1) + '-' + pad(v.getDate());
    }
    var m = String(v).match(/(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
    if (!m) return '';
    return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
  }

  function dateMs(s) {
    var p = s.split('-');
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }

  function msToDate(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  function addDays(s, n) {
    return msToDate(dateMs(s) + n * 86400000);
  }

  function diffDays(from, to) {
    return Math.round((dateMs(to) - dateMs(from)) / 86400000);
  }

  /** 0 = 週日 … 6 = 週六 */
  function dayOfWeek(s) {
    return new Date(dateMs(s)).getUTCDay();
  }

  /** 該日期所在那一週的週一 */
  function mondayOf(s) {
    return addDays(s, -((dayOfWeek(s) + 6) % 7));
  }

  function questNo(id) {
    var m = String(id || '').match(/(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  function formatQuestId(n) {
    return '#' + pad(n, 3);
  }

  function touch(state, table) {
    if (!state._dirty) state._dirty = {};
    state._dirty[table] = true;
  }

  function levelFor(xp) {
    var found = LEVELS[0];
    for (var i = 0; i < LEVELS.length; i++) {
      if (xp >= LEVELS[i].xp) found = LEVELS[i];
    }
    return found;
  }

  function normalizeSlot(v) {
    var s = text(v).toLowerCase();
    if (SLOTS[s]) return s;
    if (SLOT_ALIASES[s]) return SLOT_ALIASES[s];
    return '';
  }

  function normalizeAttr(v) {
    var s = text(v).toLowerCase();
    if (ATTRS[s]) return s;
    if (ATTR_ALIASES[s]) return ATTR_ALIASES[s];
    return '';
  }

  /** 沒指定屬性時，照時段猜：早起→秩序、晚間一三五→體魄（重訓日）其餘→連結、副本→半徑、家務→秩序 */
  function defaultAttr(slot, date) {
    if (slot === 'explore') return 'radius';
    if (slot === 'evening') {
      var d = dayOfWeek(date);
      return (d === 1 || d === 3 || d === 5) ? 'body' : 'link';
    }
    return 'order';
  }

  function normalizeCategory(v) {
    var s = text(v).toLowerCase();
    if (CATEGORIES[s]) return s;
    if (CATEGORY_ALIASES[s]) return CATEGORY_ALIASES[s];
    return '';
  }

  /** 天氣代碼（WMO，Open-Meteo 用的那套）轉成白話 */
  function weatherLabel(code) {
    var c = num(code, -1);
    if (c === 0) return '晴天';
    if (c === 1) return '大致晴朗';
    if (c === 2) return '多雲';
    if (c === 3) return '陰天';
    if (c === 45 || c === 48) return '起霧';
    if (c >= 51 && c <= 57) return '毛毛雨';
    if (c === 61) return '小雨';
    if (c === 63) return '下雨';
    if (c === 65 || c === 66 || c === 67) return '大雨';
    if (c >= 71 && c <= 77) return '下雪';
    if (c === 80) return '短暫陣雨';
    if (c === 81 || c === 82) return '陣雨';
    if (c === 85 || c === 86) return '陣雪';
    if (c >= 95) return '雷雨';
    return '';
  }

  function isBedsheetQuest(q) {
    return /床單/.test(text(q.title));
  }

  // ───────────────────────── 建立與整理資料 ─────────────────────────

  function defaultStatus() {
    return {
      level: 1, title: LEVELS[0].title, xp: 0, coins: 0, streak: 0,
      body: 0, radius: 0, link: 0, order: 0, craft: 0,
      purpose: DEFAULT_PURPOSE, skills: '',
      main_quest: '', last_bedsheet_date: '',
      boss_title: '', boss_baseline: '', boss_target: '', boss_current: '', boss_week: '', boss_defeated: false,
      coins_pending: 0, miss_streak: 0, streak_hold: 0, last_active_date: '', last_rollover_date: '', app_open: ''
    };
  }

  function defaultLibrary() {
    return [
      { category: '早起', title: '起床先曬太陽', how: '起床 30 分鐘內走到陽台或樓下，曬 5 到 10 分鐘，不用戴墨鏡。', source: '內建' },
      { category: '早起', title: '起床先喝一杯水', how: '睡前把水杯放床邊，眼睛睜開先喝完再碰手機。', source: '內建' },
      { category: '聊天', title: '3 步閒聊小抄', how: '① 講一句眼前看到的東西 ② 問對方一個「你覺得呢」 ③ 接一句自己的小事。', source: '內建' },
      { category: '睡眠', title: '睡前手機離床', how: '手機放到走得到、躺著摸不到的地方充電，鬧鐘照樣響。', source: '內建' },
      { category: '重訓', title: '到健身房先做第一組', how: '不想練也沒關係，換好鞋先做一組暖身，做完再決定要不要繼續。', source: '內建' }
    ];
  }

  function defaultShop() {
    return [
      { id: 'R01', item: '吃一頓好料', cost: 100, redeemed_count: 0, last_redeemed: '' },
      { id: 'R02', item: '買一個觀望很久的東西', cost: 200, redeemed_count: 0, last_redeemed: '' }
    ];
  }

  /** 全新的空白存檔（正式版第一次建表用） */
  function createInitialState() {
    var state = { status: defaultStatus(), quests: [], metrics: [], library: defaultLibrary(), shop: defaultShop(), collection: [], insights: [] };
    state._dirty = { status: true, quests: true, metrics: true, library: true, shop: true, collection: true, insights: true };
    return state;
  }

  /**
   * 整理從試算表讀回來的資料：補預設值、把日期轉成同一種寫法、
   * 幫沒有流水號的任務（例如 Gemini 直接寫進表的）補上 #編號。
   * 新補上編號的任務會放進 state._new，讓外層決定要不要推 LINE。
   */
  function normalize(state) {
    if (!state._dirty) state._dirty = {};
    if (!state._new) state._new = [];

    // status
    var s = state.status || {};
    var d = defaultStatus();
    Object.keys(d).forEach(function (k) {
      if (!hasValue(s[k])) s[k] = d[k];
    });
    ['xp', 'coins', 'streak', 'body', 'radius', 'link', 'order', 'craft', 'coins_pending', 'miss_streak', 'streak_hold'].forEach(function (k) {
      s[k] = Math.max(0, num(s[k]));
    });
    ['last_bedsheet_date', 'boss_week', 'last_active_date', 'last_rollover_date'].forEach(function (k) {
      s[k] = toDateStr(s[k]);
    });
    s.boss_defeated = truthy(s.boss_defeated);
    var lv = levelFor(s.xp);
    if (s.level !== lv.lv || s.title !== lv.title) {
      s.level = lv.lv;
      s.title = lv.title;
      touch(state, 'status');
    }
    state.status = s;

    // quests
    var quests = (state.quests || []).filter(function (q) { return q && text(q.title) !== ''; });
    var maxNo = 0;
    quests.forEach(function (q) { maxNo = Math.max(maxNo, questNo(q.id)); });
    quests.forEach(function (q) {
      q.date = toDateStr(q.date);
      var slot = normalizeSlot(q.slot) || 'morning';
      if (slot !== q.slot) { q.slot = slot; touch(state, 'quests'); }
      var st = text(q.status).toLowerCase();
      if (st !== 'open' && st !== 'done' && st !== 'void') st = 'open';
      if (st !== q.status) { q.status = st; touch(state, 'quests'); }
      q.title = text(q.title);
      q.lazy = text(q.lazy) || '只做 3 分鐘就收工';
      q.normal = text(q.normal) || '照著做一次';
      q.hard = text(q.hard) || '多做一輪，或加一點難度';
      q.chosen_tier = text(q.chosen_tier);
      q.user_note = text(q.user_note);
      q.xp_awarded = num(q.xp_awarded);
      q.attr = normalizeAttr(q.attr);
      q.source = text(q.source);
      if (!questNo(q.id)) {
        maxNo += 1;
        q.id = formatQuestId(maxNo);
        touch(state, 'quests');
        if (q.status === 'open') state._new.push(q);
      } else {
        q.id = formatQuestId(questNo(q.id));
      }
    });
    state.quests = quests;

    // metrics
    var metrics = (state.metrics || []).filter(function (m) { return m && toDateStr(m.date); });
    metrics.forEach(function (m) { m.date = toDateStr(m.date); });
    metrics.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    state.metrics = metrics;

    // library
    state.library = (state.library || []).filter(function (x) { return x && text(x.title) !== ''; });

    // shop
    var shop = (state.shop || []).filter(function (x) { return x && text(x.item) !== ''; });
    var maxR = 0;
    shop.forEach(function (r) { maxR = Math.max(maxR, questNo(r.id)); });
    shop.forEach(function (r) {
      r.cost = Math.max(0, num(r.cost));
      r.redeemed_count = Math.max(0, num(r.redeemed_count));
      r.last_redeemed = toDateStr(r.last_redeemed);
      if (!text(r.id)) {
        maxR += 1;
        r.id = 'R' + pad(maxR, 2);
        touch(state, 'shop');
      }
    });
    state.shop = shop;

    // collection（現實收藏）
    var collection = (state.collection || []).filter(function (c) {
      return c && (text(c.name) || text(c.note) || text(c.photo));
    });
    var maxC = 0;
    collection.forEach(function (c) { maxC = Math.max(maxC, questNo(c.id)); });
    collection.forEach(function (c) {
      c.date = toDateStr(c.date);
      c.time = text(c.time);
      c.category = normalizeCategory(c.category) || 'other';
      c.name = text(c.name); c.note = text(c.note); c.photo = text(c.photo);
      c.place = text(c.place); c.weather = text(c.weather); c.quest_id = text(c.quest_id);
      c.xp_awarded = num(c.xp_awarded);
      if (!questNo(c.id)) {
        maxC += 1;
        c.id = 'C' + pad(maxC, 3);
        touch(state, 'collection');
      }
    });
    state.collection = collection;

    // insights（AI 的總結與建議）
    var insights = (state.insights || []).filter(function (x) { return x && text(x.text) !== ''; });
    insights.forEach(function (x) { x.date = toDateStr(x.date); x.kind = text(x.kind) || 'advice'; });
    state.insights = insights;

    return state;
  }

  function nextQuestId(state) {
    var maxNo = 0;
    state.quests.forEach(function (q) { maxNo = Math.max(maxNo, questNo(q.id)); });
    return formatQuestId(maxNo + 1);
  }

  function pushQuest(state, q) {
    q.id = nextQuestId(state);
    q.status = 'open';
    q.chosen_tier = '';
    q.user_note = '';
    q.xp_awarded = 0;
    state.quests.push(q);
    state._new.push(q);
    touch(state, 'quests');
    return q;
  }

  function addXp(state, amount) {
    var s = state.status;
    var before = levelFor(s.xp);
    s.xp += amount;
    var after = levelFor(s.xp);
    s.level = after.lv;
    s.title = after.title;
    touch(state, 'status');
    return after.lv > before.lv ? { from: before.lv, to: after.lv, title: after.title } : null;
  }

  // ───────────────────────── 每日換日結算 ─────────────────────────

  /**
   * 每天第一次打開（或排程每天凌晨）會跑一次，同一天重複呼叫不會重複結算：
   *  - 昨天以前沒勾的任務直接作廢，不堆到今天
   *  - 昨天有任務卻一個都沒做 → 今天多一張 3 分鐘補考
   *  - 沒清掉補考而被鎖住的系統幣歸零
   *  - 連勝中斷就歸零；但如果只漏了昨天一天，連勝先保留，今天清掉補考就接回去
   *  - 換週時把週 Boss 血量補滿
   *  - 床單滿兩週沒洗就自動開一張洗床單支線
   */
  function rollover(state, ctx) {
    normalize(state);
    var s = state.status;
    var today = ctx.today;
    if (s.last_rollover_date === today) return state;

    var yesterday = addDays(today, -1);

    // 過期任務作廢
    state.quests.forEach(function (q) {
      if (q.status === 'open' && q.date && q.date < today) {
        q.status = 'void';
        touch(state, 'quests');
      }
    });

    // 逐日檢查有沒有「整天 0 進度」（只算當天真的有排任務的日子）
    var last = s.last_rollover_date;
    var missedYesterday = false;
    if (last && last < today) {
      var from = last;
      if (diffDays(from, today) > 60) from = addDays(today, -60);
      for (var d = from; d < today; d = addDays(d, 1)) {
        var scheduled = false;
        var done = false;
        for (var i = 0; i < state.quests.length; i++) {
          var q = state.quests[i];
          if (q.date !== d) continue;
          if (q.slot === 'morning' || q.slot === 'evening' || q.slot === 'explore') scheduled = true;
          if (q.status === 'done') done = true;
        }
        if (!scheduled) continue;
        if (done) {
          s.miss_streak = 0;
        } else {
          s.miss_streak += 1;
          if (d === yesterday) missedYesterday = true;
        }
      }
    }

    // 昨天沒清補考 → 被鎖住的系統幣作廢
    s.coins_pending = 0;

    // 連勝中斷。只漏昨天一天的話先保留，今天清掉補考就接回去（補考救連勝）
    var hold = 0;
    if (s.last_active_date !== today && s.last_active_date !== yesterday) {
      if (missedYesterday && s.streak > 0 && s.last_active_date === addDays(today, -2)) hold = s.streak;
      s.streak = 0;
    }
    s.streak_hold = hold;

    // 換週：週 Boss 回滿血
    var week = mondayOf(today);
    if (s.boss_week !== week) {
      finalizeScreenWeek(state, s.boss_week);
      s.boss_week = week;
      s.boss_current = '';
      s.boss_defeated = false;
    }

    // 補考任務（只開一張，不堆疊）
    var hasMakeupToday = state.quests.some(function (q) { return q.date === today && q.slot === 'makeup'; });
    if (missedYesterday && !hasMakeupToday) {
      var step = '喝一杯水，走到門口或陽台站 3 分鐘';
      pushQuest(state, {
        date: today, slot: 'makeup', title: '補考：3 分鐘重開機',
        normal: step, hard: step, lazy: step, attr: 'order', source: 'system'
      });
    }

    // 洗床單支線
    if (!s.last_bedsheet_date) s.last_bedsheet_date = today; // 第一次使用，從今天開始算
    var sinceWash = diffDays(s.last_bedsheet_date, today);
    var hasBedsheetToday = state.quests.some(function (q) { return q.date === today && isBedsheetQuest(q); });
    if (sinceWash >= BEDSHEET_DUE && !hasBedsheetToday) {
      pushQuest(state, {
        date: today, slot: 'chore', title: '洗床單',
        normal: '床單拆下來洗，晾好再鋪回去',
        hard: '床單、枕頭套、被套全洗，順便吸一下床墊',
        lazy: '先把床單拆下來丟進洗衣機就好',
        attr: 'order', source: 'system'
      });
    }

    s.last_rollover_date = today;
    touch(state, 'status');
    return state;
  }

  // ───────────────────────── 動作：任務 ─────────────────────────

  function addQuest(state, ctx, p) {
    p = p || {};
    var title = text(p.title);
    if (!title) fail('任務要有標題');
    var date = toDateStr(p.date) || ctx.today;
    if (date < ctx.today) fail('不能補開過去日期的任務');
    var slot = normalizeSlot(p.slot);
    if (!slot) fail('時段請填 morning（早起）、evening（晚間）、explore（北屯副本）或 chore（家務支線）');
    if (slot === 'makeup') fail('補考任務由系統自動產生');

    // 同一天同時段同標題視為重複送出，直接回傳原本那張
    for (var i = 0; i < state.quests.length; i++) {
      var q = state.quests[i];
      if (q.date === date && q.slot === slot && q.title === title && q.status !== 'void') {
        return { quest: q, duplicate: true };
      }
    }

    var quest = pushQuest(state, {
      date: date, slot: slot, title: title,
      normal: text(p.normal) || '照著做一次',
      hard: text(p.hard) || '多做一輪，或加一點難度',
      lazy: text(p.lazy) || '只做 3 分鐘就收工',
      attr: normalizeAttr(p.attr),
      source: text(p.source) || 'manual'
    });
    return { quest: quest, duplicate: false };
  }

  function findQuest(state, id) {
    var n = questNo(id);
    for (var i = 0; i < state.quests.length; i++) {
      if (questNo(state.quests[i].id) === n) return state.quests[i];
    }
    return null;
  }

  function completeQuest(state, ctx, p) {
    p = p || {};
    var s = state.status;
    var today = ctx.today;
    var q = findQuest(state, p.id);
    if (!q) fail('找不到任務 ' + text(p.id));
    if (q.status === 'done') fail(q.id + ' 已經結算過了');
    if (q.status === 'void' || q.date < today) fail(q.id + ' 已經過期作廢');
    if (q.date > today) fail(q.id + ' 是 ' + q.date + ' 的任務，還沒到那天');

    var tier = text(p.tier).toLowerCase() || 'normal';
    if (q.slot === 'makeup') tier = 'lazy';
    if (!TIERS[tier]) fail('版本請選 normal（一般版）、hard（進階版）或 lazy（超懶保底）');
    var reward = TIERS[tier];

    // 連勝：今天第一次完成任務才會動
    if (s.last_active_date !== today) {
      s.streak = (s.last_active_date === addDays(today, -1)) ? s.streak + 1 : 1;
      s.last_active_date = today;
    }
    // 補考救連勝：清掉補考，昨天漏掉前的連勝接回來，今天照算一天
    var streakRestored = false;
    if (q.slot === 'makeup' && s.streak_hold > 0) {
      s.streak = s.streak_hold + 1;
      s.streak_hold = 0;
      streakRestored = true;
    }
    var crit = s.streak >= CRIT_STREAK;
    var xp = reward.xp * (crit ? 2 : 1);
    var coins = reward.coins;

    // 系統幣：今天還有補考沒清，先鎖住；清掉補考一次發還
    var makeupOpen = state.quests.some(function (x) {
      return x !== q && x.date === today && x.slot === 'makeup' && x.status === 'open';
    });
    var coinsLocked = false;
    var coinsReleased = 0;
    if (q.slot === 'makeup') {
      coinsReleased = s.coins_pending;
      s.coins += coins + coinsReleased;
      s.coins_pending = 0;
    } else if (makeupOpen) {
      s.coins_pending += coins;
      coinsLocked = true;
    } else {
      s.coins += coins;
    }

    var attr = q.attr || defaultAttr(q.slot, q.date);
    s[attr] += reward.attr;
    s.miss_streak = 0;
    if (isBedsheetQuest(q)) s.last_bedsheet_date = today;

    q.status = 'done';
    q.chosen_tier = tier;
    q.user_note = text(p.note).slice(0, 500);
    q.xp_awarded = xp;
    q.attr = attr;
    touch(state, 'quests');

    var levelUp = addXp(state, xp);

    return {
      id: q.id, tier: tier, xp: xp, coins: coins,
      coins_locked: coinsLocked, coins_released: coinsReleased,
      crit: crit, streak: s.streak, streak_restored: streakRestored,
      attr: attr, attr_gain: reward.attr,
      level_up: levelUp
    };
  }

  // ───────────────────────── 動作：數據 ─────────────────────────

  function metricsRow(state, date) {
    for (var i = 0; i < state.metrics.length; i++) {
      if (state.metrics[i].date === date) return state.metrics[i];
    }
    var row = { date: date, steps: '', sleep_hours: '', workout_minutes: '', screen_hours_week: '', bench_kg: '', row_kg: '', weather: '', temp_max: '', temp_min: '', screen_minutes: '', wake_time: '', work_minutes: '', daylight_minutes: '' };
    state.metrics.push(row);
    state.metrics.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return row;
  }

  function logMetrics(state, ctx, p) {
    p = p || {};
    var date = toDateStr(p.date) || ctx.today;
    if (date > ctx.today) fail('不能記錄未來的數據');

    var values = {};
    if (hasValue(p.steps)) values.steps = Math.round(num(p.steps, NaN));
    if (hasValue(p.sleep_hours)) values.sleep_hours = round1(num(p.sleep_hours, NaN));
    else if (hasValue(p.sleep_minutes)) values.sleep_hours = round1(num(p.sleep_minutes, NaN) / 60);
    if (hasValue(p.workout_minutes)) values.workout_minutes = Math.round(num(p.workout_minutes, NaN));
    if (hasValue(p.screen_hours_week)) values.screen_hours_week = round1(num(p.screen_hours_week, NaN));
    if (hasValue(p.bench_kg)) values.bench_kg = round1(num(p.bench_kg, NaN));
    if (hasValue(p.row_kg)) values.row_kg = round1(num(p.row_kg, NaN));
    if (hasValue(p.daylight_minutes)) values.daylight_minutes = Math.round(num(p.daylight_minutes, NaN));

    var keys = Object.keys(values);
    var weather = text(p.weather).slice(0, 20);
    var temps = {};
    if (hasValue(p.temp_max) && isFinite(num(p.temp_max, NaN))) temps.temp_max = round1(num(p.temp_max));
    if (hasValue(p.temp_min) && isFinite(num(p.temp_min, NaN))) temps.temp_min = round1(num(p.temp_min));
    if (!keys.length && !weather && !Object.keys(temps).length) {
      fail('至少要帶一個數字（steps、sleep_hours、workout_minutes、daylight_minutes、screen_hours_week）');
    }
    keys.forEach(function (k) {
      if (!isFinite(values[k]) || values[k] < 0) fail(k + ' 要是 0 以上的數字');
    });

    var row = metricsRow(state, date);
    keys.forEach(function (k) { row[k] = values[k]; });
    if (weather) row.weather = weather;
    Object.keys(temps).forEach(function (k) { row[k] = temps[k]; });
    touch(state, 'metrics');

    // 螢幕時間會扣週 Boss 的血。週日（或帶 final=true）那筆才算最後結算。
    var result = { row: row, boss_defeated: false, level_up: null };
    var s = state.status;
    if (values.screen_hours_week !== undefined && hasValue(s.boss_target) && mondayOf(date) === s.boss_week) {
      s.boss_current = values.screen_hours_week;
      touch(state, 'status');
      var isFinal = dayOfWeek(date) === 0 || truthy(p.final);
      if (isFinal && !s.boss_defeated && values.screen_hours_week <= num(s.boss_target)) {
        s.boss_defeated = true;
        s.coins += BOSS_REWARD.coins;
        result.boss_defeated = true;
        result.xp = BOSS_REWARD.xp;
        result.coins = BOSS_REWARD.coins;
        result.level_up = addXp(state, BOSS_REWARD.xp);
      }
    }
    return result;
  }

  // ───────────────────────── 動作：手機自動回報的事件 ─────────────────────────
  //
  // iPhone 沒有讀「螢幕使用時間」的管道，所以改成：捷徑在指定 App「打開」「關閉」時各回報一次，
  // 這裡把兩次中間的時間加起來。起床時間也是鬧鐘關掉的那一刻由捷徑回報。全程不用手動輸入。

  var APP_SESSION_CAP_MIN = 120; // 單次最多算 2 小時：萬一「關閉」那次沒送到，數字不會暴衝
  var APP_REOPEN_GAP_MIN = 30;   // 30 分鐘內重複收到「打開」當成同一次（被通知打斷時會重複送）

  function nowSeconds(ctx) {
    var t = String(ctx.time || '00:00').split(':');
    return diffDays('1970-01-01', ctx.today) * 86400 + num(t[0]) * 3600 + num(t[1]) * 60 + num(ctx.sec);
  }

  function openApps(status) {
    try {
      var o = JSON.parse(status.app_open || '{}');
      return o && typeof o === 'object' ? o : {};
    } catch (e) {
      return {};
    }
  }

  function weekScreenMinutes(state, monday) {
    var end = addDays(monday, 6);
    var total = 0;
    state.metrics.forEach(function (m) {
      if (m.date >= monday && m.date <= end) total += num(m.screen_minutes);
    });
    return total;
  }

  /** 換週時把上一週自動累計的分鐘數結算成「那一週的螢幕時數」，有達標就發週 Boss 獎勵。手動回報過的那週不動。 */
  function finalizeScreenWeek(state, monday) {
    if (!monday) return;
    var total = weekScreenMinutes(state, monday);
    if (!(total > 0)) return;
    var row = metricsRow(state, addDays(monday, 6));
    if (hasValue(row.screen_hours_week)) return;
    var hours = round1(total / 60);
    row.screen_hours_week = hours;
    touch(state, 'metrics');
    var s = state.status;
    if (hasValue(s.boss_target) && !s.boss_defeated && hours <= num(s.boss_target)) {
      s.coins += BOSS_REWARD.coins;
      addXp(state, BOSS_REWARD.xp);
      touch(state, 'status');
    }
  }

  var WORK_KEY = '__work';
  var WORK_CAP_MIN = 16 * 60; // 上班計時最多算 16 小時

  /** 到公司（work_start）和離開公司（work_end）之間的時間，累計成當天的工作分鐘數 */
  function workEvent(state, ctx, type) {
    var s = state.status;
    var open = openApps(s);
    var now = nowSeconds(ctx);
    var result = { type: type, counted_minutes: 0 };
    var from = num(open[WORK_KEY], NaN);
    if (type === 'work_start') {
      if (!(isFinite(from) && now >= from && now - from <= WORK_CAP_MIN * 60)) open[WORK_KEY] = now;
    } else {
      if (isFinite(from) && now >= from) {
        var minutes = Math.min(WORK_CAP_MIN, Math.round((now - from) / 60));
        var row = metricsRow(state, ctx.today);
        row.work_minutes = Math.round(num(row.work_minutes) + minutes);
        touch(state, 'metrics');
        result.counted_minutes = minutes;
      }
      delete open[WORK_KEY];
    }
    s.app_open = Object.keys(open).length ? JSON.stringify(open) : '';
    touch(state, 'status');
    result.today_work_hours = round1(num(metricsRow(state, ctx.today).work_minutes) / 60);
    return result;
  }

  /** p：{ type: 'app_open' | 'app_close' | 'wake' | 'work_start' | 'work_end', app: 'IG' } */
  function autoEvent(state, ctx, p) {
    p = p || {};
    var type = text(p.type);
    var s = state.status;
    var row;
    if (type === 'work_start' || type === 'work_end') return workEvent(state, ctx, type);

    if (type === 'wake') {
      row = metricsRow(state, ctx.today);
      if (!hasValue(row.wake_time)) {
        row.wake_time = ctx.time;
        touch(state, 'metrics');
      }
      return { type: type, wake_time: row.wake_time };
    }
    if (type !== 'app_open' && type !== 'app_close') fail('type 要是 app_open、app_close、wake、work_start 或 work_end');

    var app = text(p.app).slice(0, 30) || 'app';
    if (app === WORK_KEY) app = 'app';
    var open = openApps(s);
    var now = nowSeconds(ctx);
    var result = { type: type, app: app, counted_minutes: 0 };

    if (type === 'app_open') {
      var prev = num(open[app], NaN);
      var sameSession = isFinite(prev) && now >= prev && now - prev <= APP_REOPEN_GAP_MIN * 60;
      if (!sameSession) open[app] = now;
    } else {
      var from = num(open[app], NaN);
      if (isFinite(from) && now >= from) {
        var minutes = Math.min(APP_SESSION_CAP_MIN, round1((now - from) / 60));
        row = metricsRow(state, ctx.today);
        row.screen_minutes = round1(num(row.screen_minutes) + minutes);
        touch(state, 'metrics');
        result.counted_minutes = minutes;
      }
      delete open[app];
    }
    s.app_open = Object.keys(open).length ? JSON.stringify(open) : '';
    touch(state, 'status');

    var week = mondayOf(ctx.today);
    var total = weekScreenMinutes(state, week);
    result.today_minutes = num(metricsRow(state, ctx.today).screen_minutes);
    result.week_hours = round1(total / 60);
    if (hasValue(s.boss_target) && s.boss_week === week && total > 0) s.boss_current = result.week_hours;
    return result;
  }

  // ───────────────────────── 動作：初衷與要累積的能力 ─────────────────────────

  function skillList(status) {
    return text(status.skills).split(/[,，、;；\n]+/).map(function (x) { return x.trim(); }).filter(function (x) { return x; }).slice(0, 5);
  }

  /** p：{ purpose?, skills? }。skills 可以是「英文口說、寫程式」這種字串或陣列，最多 5 項；空字串＝清空。 */
  function setPurpose(state, ctx, p) {
    p = p || {};
    var s = state.status;
    if (p.purpose !== undefined) s.purpose = text(p.purpose).slice(0, 300) || DEFAULT_PURPOSE;
    if (p.skills !== undefined) {
      s.skills = Object.prototype.toString.call(p.skills) === '[object Array]' ? p.skills.join('、') : text(p.skills);
      s.skills = skillList(s).join('、');
    }
    touch(state, 'status');
    return { purpose: s.purpose, skills: skillList(s) };
  }

  // ───────────────────────── 動作：每週貼上重量紀錄（固定格式） ─────────────────────────

  var LIFT_PATTERNS = { bench: /臥推|卧推|bench/i, row: /划船|\brow/i };

  /**
   * 固定格式：一行一筆「日期,動作,公斤,次數」，例如 2026-12-01,臥推,60,8。
   * 可以請 GPT 把 Hevy 的截圖整理成這個格式。看不懂的行會跳過，不會整份失敗。
   */
  function parseLifts(input, today) {
    var year = String(today || '').slice(0, 4);
    var byDate = {};
    var names = { bench: {}, row: {} };
    var rows = 0, skipped = 0, other = 0;
    String(input || '').split(/\r?\n/).forEach(function (line) {
      line = line.trim().replace(/^[-*・]\s*/, '');
      if (!line || /^```/.test(line)) return;
      var parts = line.split(/\s*[,，\t|]\s*/);
      if (parts.length < 3) { skipped += 1; return; }
      var date = toDateStr(parts[0]);
      if (!date) {
        var md = parts[0].match(/^(\d{1,2})[\/.-](\d{1,2})$/);
        if (md && year) {
          date = year + '-' + pad(md[1]) + '-' + pad(md[2]);
          if (date > today) date = (num(year) - 1) + date.slice(4);
        }
      }
      var kg = num(String(parts[2]).replace(/[^\d.]/g, ''), NaN);
      if (!date || !isFinite(kg) || kg <= 0 || kg > 500) { skipped += 1; return; }
      rows += 1;
      var name = text(parts[1]);
      var lift = LIFT_PATTERNS.bench.test(name) ? 'bench' : LIFT_PATTERNS.row.test(name) ? 'row' : '';
      if (!lift) { other += 1; return; }
      names[lift][name] = (names[lift][name] || 0) + 1;
      var day = byDate[date] || (byDate[date] = { date: date, bench_kg: '', row_kg: '' });
      var field = lift + '_kg';
      if (day[field] === '' || kg > day[field]) day[field] = round1(kg);
    });
    return {
      points: Object.keys(byDate).sort().map(function (k) { return byDate[k]; }),
      rows: rows, skipped: skipped, other: other,
      bench_names: Object.keys(names.bench), row_names: Object.keys(names.row)
    };
  }

  function importLifts(state, ctx, p) {
    p = p || {};
    var parsed = parseLifts(p.text || p.csv, ctx.today);
    if (!parsed.rows) fail('看不懂這份內容。格式是一行一筆：日期,動作,公斤,次數，例如 2026-12-01,臥推,60,8');
    var changed = 0;
    parsed.points.forEach(function (pt) {
      if (pt.date > ctx.today) return;
      var row = metricsRow(state, pt.date);
      var before = row.bench_kg + '|' + row.row_kg;
      if (pt.bench_kg !== '') row.bench_kg = pt.bench_kg;
      if (pt.row_kg !== '') row.row_kg = pt.row_kg;
      if (row.bench_kg + '|' + row.row_kg !== before) changed += 1;
    });
    if (changed) touch(state, 'metrics');
    return {
      rows: parsed.rows, days: parsed.points.length, days_changed: changed,
      skipped: parsed.skipped, other: parsed.other,
      bench_names: parsed.bench_names, row_names: parsed.row_names
    };
  }

  function setWeek(state, ctx, p) {
    p = p || {};
    var s = state.status;
    if (hasValue(p.main_quest)) s.main_quest = text(p.main_quest);
    if (hasValue(p.boss_title) || hasValue(p.boss_target)) {
      var target = num(p.boss_target, NaN);
      if (!isFinite(target) || target <= 0) fail('週 Boss 要有目標時數，例如 boss_target: 20');
      var baseline = num(p.boss_baseline, NaN);
      if (!isFinite(baseline) || baseline <= target) baseline = round1(target * 1.5);
      s.boss_title = text(p.boss_title) || ('四大 App 壓到 ' + target + ' 小時以下');
      s.boss_target = target;
      s.boss_baseline = baseline;
      s.boss_current = '';
      s.boss_defeated = false;
      s.boss_week = mondayOf(ctx.today);
    }
    touch(state, 'status');
    return { main_quest: s.main_quest, boss_title: s.boss_title, boss_target: s.boss_target, boss_baseline: s.boss_baseline };
  }

  // ───────────────────────── 動作：Hevy CSV ─────────────────────────

  /** 簡單的 CSV 解析（支援雙引號、欄位內換行） */
  function parseCsv(input) {
    var rows = [];
    var row = [];
    var field = '';
    var inQuotes = false;
    var s = String(input || '').replace(/^﻿/, '');
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (inQuotes) {
        if (c === '"') {
          if (s.charAt(i + 1) === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += c;
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field); field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && s.charAt(i + 1) === '\n') i++;
        row.push(field); field = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

  /** Hevy 的時間長這樣：「8 Dec 2025, 18:30」，也接受 2025-12-08 18:30 */
  function parseHevyTime(v) {
    var s = text(v);
    var m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})/);
    var y, mo, d, h, mi;
    if (m && MONTHS[m[2].toLowerCase()]) {
      d = +m[1]; mo = MONTHS[m[2].toLowerCase()]; y = +m[3]; h = +m[4]; mi = +m[5];
    } else {
      m = s.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2}))?/);
      if (!m) return null;
      y = +m[1]; mo = +m[2]; d = +m[3]; h = +(m[4] || 0); mi = +(m[5] || 0);
    }
    return { date: y + '-' + pad(mo) + '-' + pad(d), minutes: Date.UTC(y, mo - 1, d, h, mi) / 60000 };
  }

  var LIFT_PATTERNS = {
    bench: /bench press|臥推|卧推/i,
    row: /\brow\b|划船/i
  };

  /**
   * 把 Hevy 匯出的 CSV 整理成每天一筆：
   * 臥推、划船各挑「最常練的那一個動作」，取當天最重的一組（暖身組不算），外加當天重訓分鐘數。
   */
  function parseHevyCsv(csvText) {
    var rows = parseCsv(csvText);
    if (rows.length < 2) fail('這份 CSV 是空的');
    var header = rows[0].map(function (h) { return text(h).toLowerCase(); });
    function col(name) { return header.indexOf(name); }
    var cStart = col('start_time'), cEnd = col('end_time'), cEx = col('exercise_title');
    var cType = col('set_type'), cKg = col('weight_kg'), cLbs = col('weight_lbs');
    if (cStart < 0 || cEx < 0 || (cKg < 0 && cLbs < 0)) {
      fail('這不像 Hevy 匯出的 CSV（找不到 start_time、exercise_title、weight_kg 欄位）');
    }

    var workouts = {};   // 以開始時間當一次訓練的鍵
    var liftCount = { bench: {}, row: {} };
    var sets = [];

    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      var start = parseHevyTime(r[cStart]);
      if (!start) continue;
      var key = text(r[cStart]);
      if (!workouts[key]) {
        var end = cEnd >= 0 ? parseHevyTime(r[cEnd]) : null;
        var mins = end ? Math.round(end.minutes - start.minutes) : 0;
        workouts[key] = { date: start.date, minutes: mins > 0 && mins < 600 ? mins : 0, seen: {} };
      }
      var name = text(r[cEx]);
      var type = cType >= 0 ? text(r[cType]).toLowerCase() : '';
      if (type === 'warmup') continue;
      var kg = cKg >= 0 ? num(r[cKg], NaN) : num(r[cLbs], NaN) * 0.45359237;
      if (!isFinite(kg) || kg <= 0) continue;
      ['bench', 'row'].forEach(function (lift) {
        if (!LIFT_PATTERNS[lift].test(name)) return;
        if (!workouts[key].seen[lift + name]) {
          workouts[key].seen[lift + name] = true;
          liftCount[lift][name] = (liftCount[lift][name] || 0) + 1;
        }
        sets.push({ lift: lift, name: name, date: start.date, kg: kg });
      });
    }

    function mostTrained(counts) {
      var best = '';
      Object.keys(counts).sort().forEach(function (n) {
        if (!best || counts[n] > counts[best]) best = n;
      });
      return best;
    }
    var lifts = { bench: mostTrained(liftCount.bench), row: mostTrained(liftCount.row) };

    var byDate = {};
    function day(date) {
      if (!byDate[date]) byDate[date] = { date: date, bench_kg: '', row_kg: '', workout_minutes: 0 };
      return byDate[date];
    }
    var workoutKeys = Object.keys(workouts);
    workoutKeys.forEach(function (k) {
      day(workouts[k].date).workout_minutes += workouts[k].minutes;
    });
    sets.forEach(function (st) {
      if (st.name !== lifts[st.lift]) return;
      var dd = day(st.date);
      var field = st.lift + '_kg';
      var kg = round1(st.kg);
      if (dd[field] === '' || kg > dd[field]) dd[field] = kg;
    });

    var points = Object.keys(byDate).sort().map(function (k) { return byDate[k]; });
    return { points: points, lifts: lifts, workouts: workoutKeys.length };
  }

  /**
   * 匯入 Hevy 紀錄。可以直接給整份 csv 文字，或給前端先整理好的 points。
   * 同一天重複匯入只會覆蓋成同樣的數字，不會多出重複資料。
   */
  function importHevyCsv(state, ctx, p) {
    p = p || {};
    var parsed;
    if (hasValue(p.csv)) parsed = parseHevyCsv(p.csv);
    else if (p.points && p.points.length) parsed = { points: p.points, lifts: p.lifts || {}, workouts: p.workouts || p.points.length };
    else fail('請附上 Hevy 匯出的 CSV 內容');

    var changed = 0;
    parsed.points.forEach(function (pt) {
      var date = toDateStr(pt.date);
      if (!date || date > ctx.today) return;
      var row = metricsRow(state, date);
      var before = [row.bench_kg, row.row_kg, row.workout_minutes].join('|');
      if (hasValue(pt.bench_kg) && num(pt.bench_kg) > 0) row.bench_kg = round1(num(pt.bench_kg));
      if (hasValue(pt.row_kg) && num(pt.row_kg) > 0) row.row_kg = round1(num(pt.row_kg));
      // 重訓時長以 Apple 健康傳進來的為準，沒有才用 Hevy 算的
      if (!hasValue(row.workout_minutes) && num(pt.workout_minutes) > 0) row.workout_minutes = Math.round(num(pt.workout_minutes));
      if ([row.bench_kg, row.row_kg, row.workout_minutes].join('|') !== before) changed += 1;
    });
    if (changed) touch(state, 'metrics');
    return { workouts: parsed.workouts, days: parsed.points.length, days_changed: changed, lifts: parsed.lifts };
  }

  // ───────────────────────── 動作：方法庫與商店 ─────────────────────────

  function addMethod(state, ctx, p) {
    p = p || {};
    var title = text(p.title);
    var how = text(p.how);
    if (!title) fail('方法要有標題');
    if (!how) fail('請用一句話寫下做法');
    var entry = null;
    for (var i = 0; i < state.library.length; i++) {
      if (text(state.library[i].title) === title) entry = state.library[i];
    }
    var updated = !!entry;
    if (!entry) {
      entry = { title: title };
      state.library.push(entry);
    }
    entry.category = text(p.category) || entry.category || '其他';
    entry.how = how;
    entry.source = text(p.source) || entry.source || '自己';
    touch(state, 'library');
    return { method: entry, updated: updated };
  }

  function addReward(state, ctx, p) {
    p = p || {};
    var item = text(p.item);
    var cost = Math.round(num(p.cost, NaN));
    if (!item) fail('獎勵要有名字');
    if (!isFinite(cost) || cost <= 0) fail('請填要花幾枚系統幣');
    var maxR = 0;
    state.shop.forEach(function (r) { maxR = Math.max(maxR, questNo(r.id)); });
    var reward = { id: 'R' + pad(maxR + 1, 2), item: item, cost: cost, redeemed_count: 0, last_redeemed: '' };
    state.shop.push(reward);
    touch(state, 'shop');
    return { reward: reward };
  }

  function redeemReward(state, ctx, p) {
    p = p || {};
    var s = state.status;
    var key = text(p.id);
    var reward = null;
    state.shop.forEach(function (r) {
      if (text(r.id).toLowerCase() === key.toLowerCase() || text(r.item) === key) reward = r;
    });
    if (!reward) fail('找不到這個獎勵');
    if (s.coins < reward.cost) fail('系統幣不夠，還差 ' + (reward.cost - s.coins) + ' 枚');
    s.coins -= reward.cost;
    reward.redeemed_count += 1;
    reward.last_redeemed = ctx.today;
    touch(state, 'status');
    touch(state, 'shop');
    return { reward: reward, coins_left: s.coins };
  }

  // ───────────────────────── 動作：現實收藏 ─────────────────────────

  /**
   * 收一筆現實收藏。照片、定位、天氣都由外層（前端或 Apps Script）先準備好再傳進來：
   *   photo  照片代號（正式版是雲端硬碟檔案 ID，試玩版是圖片本身）
   *   lat/lng、place（地名）、weather、temp_c
   * 使用者自己只需要拍照，頂多再寫一句話。
   */
  function addCollect(state, ctx, p) {
    p = p || {};
    var note = text(p.note).slice(0, 500);
    var photo = text(p.photo);
    var place = text(p.place).slice(0, 80);
    var name = text(p.name).slice(0, 60);
    if (!name && !note && !photo) fail('至少拍一張照，或寫一句話');

    var lat = num(p.lat, NaN);
    var lng = num(p.lng, NaN);
    var hasGeo = isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    var category = normalizeCategory(p.category) || 'other';
    var quest = hasValue(p.quest_id) ? findQuest(state, p.quest_id) : null;

    var maxC = 0;
    state.collection.forEach(function (c) { maxC = Math.max(maxC, questNo(c.id)); });
    var rewardedToday = state.collection.filter(function (c) {
      return c.date === ctx.today && num(c.xp_awarded) > 0;
    }).length;
    var xp = rewardedToday < COLLECT_DAILY_REWARDS ? COLLECT_XP : 0;

    var entry = {
      id: 'C' + pad(maxC + 1, 3), date: ctx.today, time: ctx.time || '',
      category: category, name: name, note: note, photo: photo,
      lat: hasGeo ? Math.round(lat * 100000) / 100000 : '',
      lng: hasGeo ? Math.round(lng * 100000) / 100000 : '',
      place: place, weather: text(p.weather).slice(0, 20),
      temp_c: hasValue(p.temp_c) && isFinite(num(p.temp_c, NaN)) ? round1(num(p.temp_c)) : '',
      quest_id: quest ? quest.id : '', xp_awarded: xp
    };
    state.collection.push(entry);
    touch(state, 'collection');

    var levelUp = null;
    var attr = CATEGORIES[category].attr;
    if (xp > 0) {
      state.status[attr] += 1;
      levelUp = addXp(state, xp);
    }
    return {
      entry: entry, xp: xp, attr: xp > 0 ? attr : '', level_up: levelUp,
      total: state.collection.length,
      rewards_left: Math.max(0, COLLECT_DAILY_REWARDS - rewardedToday - (xp > 0 ? 1 : 0))
    };
  }

  // ───────────────────────── 動作：AI 的總結與建議 ─────────────────────────

  function addInsight(state, ctx, p) {
    p = p || {};
    var body = text(p.text).slice(0, 2000);
    if (!body) fail('總結內容是空的');
    var kind = INSIGHT_KINDS[text(p.kind)] ? text(p.kind) : 'advice';
    var maxN = 0;
    state.insights.forEach(function (x) { maxN = Math.max(maxN, questNo(x.id)); });
    var insight = {
      id: 'N' + pad(maxN + 1, 3), date: ctx.today, kind: kind,
      title: text(p.title).slice(0, 60) || INSIGHT_KINDS[kind], text: body
    };
    state.insights.push(insight);
    touch(state, 'insights');

    // 教練的長期記憶：memory＝整份改寫；remember＝在原本的筆記後面多記一句
    var memoryUpdated = false;
    if (kind !== 'memory') {
      var memory = text(p.memory);
      var remember = text(p.remember).slice(0, 200);
      if (!memory && remember) {
        var old = latestMemory(state);
        memory = (old ? old + '\n' : '') + '・' + remember;
        if (memory.length > 1500) memory = memory.slice(memory.length - 1500);
      }
      if (memory) {
        writeMemory(state, ctx, memory);
        memoryUpdated = true;
      }
    }
    return { insight: insight, memory_updated: memoryUpdated };
  }

  function latestMemory(state) {
    for (var i = state.insights.length - 1; i >= 0; i--) {
      if (state.insights[i].kind === 'memory') {
        return state.insights[i].text === EMPTY_MEMORY ? '' : text(state.insights[i].text);
      }
    }
    return '';
  }

  function writeMemory(state, ctx, body) {
    var maxN = 0;
    state.insights.forEach(function (x) { maxN = Math.max(maxN, questNo(x.id)); });
    state.insights.push({
      id: 'N' + pad(maxN + 1, 3), date: ctx.today, kind: 'memory',
      title: INSIGHT_KINDS.memory, text: text(body).slice(0, 1500) || EMPTY_MEMORY
    });
    touch(state, 'insights');
  }

  /** 使用者自己改寫（或清空）教練記得的事 */
  function setMemory(state, ctx, p) {
    writeMemory(state, ctx, (p || {}).text);
    return { coach_memory: latestMemory(state) };
  }

  // ───────────────────────── 防止任務越出越像 ─────────────────────────

  function titleKey(title) {
    var t = text(title);
    var cut = t.indexOf('：');
    if (cut >= 0 && cut <= 6) t = t.slice(cut + 1); // 去掉「北屯副本：」這種開頭
    return t.replace(/[\s，。、！？!?,.「」『』（）()~～\-—:：]/g, '');
  }

  /** 兩個標題有多像（0 到 1），看相鄰兩個字的重疊比例 */
  function similarity(a, b) {
    a = titleKey(a); b = titleKey(b);
    if (!a || !b) return 0;
    if (a === b) return 1;
    function grams(x) {
      var g = {}; var n = 0;
      for (var i = 0; i < x.length - 1; i++) { var k = x.substr(i, 2); g[k] = (g[k] || 0) + 1; n++; }
      return { g: g, n: n };
    }
    var A = grams(a), B = grams(b);
    if (!A.n || !B.n) return 0;
    var common = 0;
    Object.keys(A.g).forEach(function (k) { if (B.g[k]) common += Math.min(A.g[k], B.g[k]); });
    return (2 * common) / (A.n + B.n);
  }

  function isWorkoutEvening(slot, date) {
    var d = dayOfWeek(date);
    return slot === 'evening' && (d === 1 || d === 3 || d === 5);
  }

  /**
   * 這個標題是不是跟以前的任務太像？比對範圍：最近 60 天出過的、以及半年內做完的。
   * 太像就回傳撞到的那個舊標題，否則回空字串。重訓日的晚間任務本來就每次一樣，不檢查。
   */
  function similarTo(state, ctx, title, slot, ignoreId) {
    if (isWorkoutEvening(slot, ctx.today)) return '';
    var issuedSince = addDays(ctx.today, -60);
    var doneSince = addDays(ctx.today, -180);
    for (var i = 0; i < state.quests.length; i++) {
      var q = state.quests[i];
      if (q.id === ignoreId || q.slot === 'makeup' || q.slot === 'chore') continue;
      var inRange = q.date >= issuedSince || (q.status === 'done' && q.date >= doneSince);
      if (inRange && similarity(title, q.title) >= SIMILAR_AT) return q.title;
    }
    return '';
  }

  /** 檢查 AI 的草稿，回傳太像以前的那幾張：[{ slot, title, like }] */
  function similarDrafts(state, ctx, drafts) {
    var out = [];
    (drafts || []).forEach(function (d) {
      var slot = normalizeSlot(d && d.slot);
      if (!slot || !text(d.title)) return;
      var like = similarTo(state, ctx, d.title, slot);
      if (like) out.push({ slot: slot, title: text(d.title), like: like });
    });
    return out;
  }

  // ───────────────────────── 隨機任務 ─────────────────────────

  // 每次出題隨機抽一張「題目牌」交給 AI，確保同樣的資料也會出不一樣的任務
  var TWISTS = [
    '往平常不會走的方向走', '找一個有水的地方', '找一個可以坐下來五分鐘的地方', '跟一個陌生人講到話',
    '全程用走的', '找一樣綠色的東西', '進一間沒進過的小店', '找一個比較高、看得遠的地方',
    '順路把一件拖很久的小事做掉', '帶一樣小東西回家', '只帶鑰匙和手機出門', '找三扇長得不一樣的門',
    '去一個聽得到鳥叫的地方', '找一條名字沒聽過的路', '找一個有長椅的地方', '跟著紅綠燈走：綠燈直走、紅燈右轉',
    '找一個有老東西的地方（老店、老樹、老房子）', '去問一個人一個問題', '找一個室內也能待的地方', '挑戰比上次再遠一點'
  ];

  function pickTwist(rand) {
    return TWISTS[Math.floor((rand || Math.random)() * TWISTS.length) % TWISTS.length];
  }

  // 沒接 AI（或 AI 沒回應）時用的備用題庫，確保每天一定有任務
  var POOL = {
    morning: [
      ['早起喝水曬太陽', '喝一杯水，到陽台或樓下曬 10 分鐘', '喝水後出門走 15 分鐘再回來', '喝一杯水，在窗邊站 3 分鐘', 'order'],
      ['起床先動一動', '喝水後做 5 分鐘伸展', '喝水後下樓快走一圈', '喝一杯水，原地伸個懶腰', 'body'],
      ['手機晚點再滑', '起床後 20 分鐘不碰手機，先喝水洗臉', '起床後 40 分鐘不碰手機，出門買早餐', '先喝完一杯水再拿手機', 'order'],
      ['出門買早餐', '走路去買早餐，路上曬太陽', '走去一間沒吃過的早餐店', '喝一杯水，走到門口看一下天空', 'radius']
    ],
    workout: [
      ['重訓：照 Hevy 課表練', '照課表練完', '練完再加一組主項', '到健身房做一組暖身就能走', 'body']
    ],
    evening: [
      ['不喝酒的線下接觸', '找一個人當面聊 5 分鐘', '約人吃飯或一起運動', '跟店員或鄰居多講一句話', 'link'],
      ['晚餐後出門走走', '飯後在附近走 15 分鐘，不戴耳機', '走到一個沒去過的路口再回來', '下樓走到巷口再回來', 'radius'],
      ['整理一個小角落', '挑一個桌面或抽屜整理 10 分鐘', '整理完順便丟掉三樣不要的東西', '把桌上的杯子和垃圾收走', 'order'],
      ['傳訊息約一個人', '傳訊息給一位朋友，約這週見面', '直接打電話約，並訂好時間地點', '回一則拖很久沒回的訊息', 'link']
    ],
    explore: [
      ['北屯副本：走一條沒走過的路', '挑一條沒走過的路，走 20 分鐘', '走到底，在終點附近找地方坐下來吃點東西', '走到最近一條沒走過的巷子再回來', 'radius'],
      ['北屯副本：找一間沒去過的店', '進一間沒去過的店逛 10 分鐘', '在那間店消費，跟店員聊一句', '走到店門口拍一張照', 'radius'],
      ['北屯副本：找一個公園', '去一個沒去過的公園待 20 分鐘', '在公園走完一整圈，找一個人打招呼', '走到離家最近的綠地站 3 分鐘', 'radius'],
      ['北屯副本：往高處走', '找一個看得遠的地方（步道、天橋、頂樓）', '去大坑挑一條步道走一段', '找最近的天橋走上去看一下', 'radius'],
      ['北屯副本：傳統市場', '逛一圈市場，買一樣沒買過的東西', '跟攤販問一樣東西怎麼煮', '走到市場口拍一張照', 'link'],
      ['北屯副本：騎到沒去過的方向', '挑一個方向騎 15 分鐘，停下來走 10 分鐘', '停下來的地方找一間店坐一下', '騎到下一個沒去過的路口就回頭', 'radius']
    ]
  };

  function poolFor(slot, date) {
    if (slot === 'evening') {
      var d = dayOfWeek(date);
      return (d === 1 || d === 3 || d === 5) ? POOL.workout : POOL.evening;
    }
    return POOL[slot] || POOL.morning;
  }

  /** 從備用題庫抽一張，盡量不跟最近 7 天重複 */
  function poolDraft(state, ctx, slot, avoidTitle) {
    var rand = ctx.rand || Math.random;
    var list = poolFor(slot, ctx.today);
    var recent = {};
    var since = addDays(ctx.today, -7);
    state.quests.forEach(function (q) { if (q.date >= since) recent[q.title] = true; });
    if (avoidTitle) recent[avoidTitle] = true;
    var fresh = list.filter(function (x) { return !recent[x[0]]; });
    if (!fresh.length) fresh = list.filter(function (x) { return x[0] !== avoidTitle; });
    if (!fresh.length) fresh = list;
    var x = fresh[Math.floor(rand() * fresh.length) % fresh.length];
    return { slot: slot, title: x[0], normal: x[1], hard: x[2], lazy: x[3], attr: x[4] };
  }

  /** 現在這個時間點，今天還缺哪些時段的任務（早起、晚間 18:30 後、週末的北屯副本） */
  function dueSlots(state, ctx, wanted) {
    var time = ctx.time || '23:59';
    var slots = wanted && wanted.length ? wanted : ['morning', 'evening', 'explore'];
    var d = dayOfWeek(ctx.today);
    var out = [];
    slots.forEach(function (raw) {
      var slot = normalizeSlot(raw);
      if (slot !== 'morning' && slot !== 'evening' && slot !== 'explore') return;
      if (out.indexOf(slot) >= 0) return;
      if (!(wanted && wanted.length)) {
        if (time < SLOTS[slot].opens) return;
        if (slot === 'explore' && d !== 0 && d !== 6) return;
      }
      var exists = state.quests.some(function (q) {
        return q.date === ctx.today && q.slot === slot && q.status !== 'void';
      });
      if (!exists) out.push(slot);
    });
    return out;
  }

  function cleanDraft(d, slot) {
    if (!d || !text(d.title)) return null;
    return {
      slot: slot, title: text(d.title).slice(0, 40),
      normal: text(d.normal).slice(0, 120), hard: text(d.hard).slice(0, 120), lazy: text(d.lazy).slice(0, 120),
      attr: normalizeAttr(d.attr)
    };
  }

  /**
   * 幫今天還缺的時段出任務。p.drafts 是 AI 寫好的草稿（每個時段一張）；
   * 沒有草稿的時段就從備用題庫抽。已經有任務的時段不會重複出。
   */
  function generateQuests(state, ctx, p) {
    p = p || {};
    var slots = dueSlots(state, ctx, p.slots);
    var drafts = p.drafts || [];
    var made = [];
    slots.forEach(function (slot) {
      var draft = null;
      drafts.forEach(function (d) { if (!draft && normalizeSlot(d && d.slot) === slot) draft = cleanDraft(d, slot); });
      if (draft && similarTo(state, ctx, draft.title, slot)) draft = null; // 跟以前太像，不收
      var fromAi = !!draft;
      if (!draft) draft = poolDraft(state, ctx, slot);
      made.push(pushQuest(state, {
        date: ctx.today, slot: slot, title: draft.title,
        normal: draft.normal || '照著做一次', hard: draft.hard || '多做一輪，或加一點難度', lazy: draft.lazy || '只做 3 分鐘就收工',
        attr: draft.attr, source: fromAi ? 'ai' : 'pool'
      }));
    });
    return { quests: made, slots: slots };
  }

  /** 不喜歡這張？換一張。每張任務只能換一次，換來的不能再換。 */
  function rerollQuest(state, ctx, p) {
    p = p || {};
    var q = findQuest(state, p.id);
    if (!q) fail('找不到任務 ' + text(p.id));
    if (q.status !== 'open' || q.date !== ctx.today) fail(q.id + ' 已經結算或過期，不能換');
    if (q.slot !== 'morning' && q.slot !== 'evening' && q.slot !== 'explore') fail('這種任務不能換');
    if (/reroll/.test(q.source)) fail('這張已經是換過的，就做這張吧');
    var draft = cleanDraft(p.draft, q.slot);
    if (draft && (draft.title === q.title || similarTo(state, ctx, draft.title, q.slot))) draft = null;
    var fromAi = !!draft;
    if (!draft) draft = poolDraft(state, ctx, q.slot, q.title);
    q.status = 'void';
    q.source = (q.source || 'manual') + '-swapped'; // 是被換掉的，不是漏掉的
    var quest = pushQuest(state, {
      date: ctx.today, slot: q.slot, title: draft.title,
      normal: draft.normal || '照著做一次', hard: draft.hard || '多做一輪，或加一點難度', lazy: draft.lazy || '只做 3 分鐘就收工',
      attr: draft.attr, source: (fromAi ? 'ai' : 'pool') + '-reroll'
    });
    return { quest: quest, replaced: q.id };
  }

  // ───────────────────────── 給 AI 看的資料與題目 ─────────────────────────

  /** 把目前狀況濃縮成一小包資料，給 AI 出任務、寫總結用（不含照片與座標） */
  function context(state, ctx) {
    var s = state.status;
    var today = ctx.today;
    var dayNames = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
    var since14 = addDays(today, -14);
    var since7 = addDays(today, -7);
    var todayRow = null;
    state.metrics.forEach(function (m) { if (m.date === today) todayRow = m; });

    // 以前做完過的任務（不重複，新的在前），讓 AI 知道哪些已經做過
    var doneBefore = [];
    var seenTitle = {};
    for (var i = state.quests.length - 1; i >= 0 && doneBefore.length < 80; i--) {
      var dq = state.quests[i];
      if (dq.status !== 'done' || dq.slot === 'makeup' || seenTitle[dq.title]) continue;
      seenTitle[dq.title] = true;
      doneBefore.push(dq.title);
    }
    // 去過、收藏過的地方
    var places = [];
    var seenPlace = {};
    for (var j = state.collection.length - 1; j >= 0 && places.length < 60; j--) {
      var c0 = state.collection[j];
      [c0.name, c0.place].forEach(function (n) {
        n = text(n);
        if (n && !seenPlace[n] && (c0.category === 'place' || c0.category === 'food' || n === text(c0.place))) {
          seenPlace[n] = true;
          places.push(n);
        }
      });
    }
    var pastReviews = state.insights.filter(function (x) { return x.kind === 'weekly' || x.kind === 'monthly'; })
      .slice(-4).map(function (x) { return { date: x.date, kind: x.kind, title: x.title, text: text(x.text).slice(0, 400) }; });

    return {
      today: today,
      weekday: dayNames[dayOfWeek(today)],
      time: ctx.time || '',
      weather_today: todayRow && text(todayRow.weather)
        ? { weather: todayRow.weather, temp_max: todayRow.temp_max, temp_min: todayRow.temp_min } : null,
      level: s.level, title: s.title, streak: s.streak, miss_streak: s.miss_streak,
      purpose: s.purpose,
      skills: skillList(s),
      attrs: { '體魄': s.body, '半徑': s.radius, '連結': s.link, '秩序': s.order, '本事': s.craft },
      main_quest: s.main_quest,
      boss: hasValue(s.boss_target) ? { title: s.boss_title, target_hours: num(s.boss_target), current_hours: hasValue(s.boss_current) ? num(s.boss_current) : null } : null,
      recent_quests: state.quests.filter(function (q) { return q.date >= since14 && q.date <= today; }).map(function (q) {
        return { date: q.date, slot: q.slot, title: q.title, status: q.status, tier: q.chosen_tier, note: q.user_note };
      }),
      recent_metrics: state.metrics.filter(function (m) { return m.date >= since7 && m.date <= today; }).map(function (m) {
        return { date: m.date, steps: m.steps, sleep_hours: m.sleep_hours, workout_minutes: m.workout_minutes, screen_hours_week: m.screen_hours_week, screen_minutes: m.screen_minutes, wake_time: m.wake_time, work_minutes: m.work_minutes, daylight_minutes: m.daylight_minutes, weather: m.weather };
      }),
      recent_collection: state.collection.slice(-20).map(function (c) {
        return { date: c.date, category: CATEGORIES[c.category].label, name: c.name, place: c.place, note: c.note, weather: c.weather };
      }),
      collection_total: state.collection.length,
      methods: state.library.map(function (x) { return text(x.title); }),
      done_before: doneBefore,
      places_visited: places,
      last_30_days: periodStats(state, addDays(today, -30), today),
      coach_memory: latestMemory(state),
      past_reviews: pastReviews
    };
  }

  /** 一段期間的統計數字（給教練看長期變化用） */
  function periodStats(state, from, to) {
    var out = {
      from: from, to: to, quests_given: 0, quests_done: 0,
      done_by_tier: { lazy: 0, normal: 0, hard: 0 },
      done_by_slot: { morning: 0, evening: 0, explore: 0, chore: 0 },
      missed_by_slot: { morning: 0, evening: 0, explore: 0 },
      collected: 0, workout_days: 0, avg_steps: null, avg_sleep_hours: null, screen_hours_by_week: []
    };
    state.quests.forEach(function (q) {
      if (q.date < from || q.date > to || q.slot === 'makeup' || /-swapped$/.test(q.source)) return;
      out.quests_given += 1;
      if (q.status === 'done') {
        out.quests_done += 1;
        if (out.done_by_tier[q.chosen_tier] !== undefined) out.done_by_tier[q.chosen_tier] += 1;
        if (out.done_by_slot[q.slot] !== undefined) out.done_by_slot[q.slot] += 1;
      } else if (q.status === 'void' && out.missed_by_slot[q.slot] !== undefined) {
        out.missed_by_slot[q.slot] += 1;
      }
    });
    state.collection.forEach(function (c) { if (c.date >= from && c.date <= to) out.collected += 1; });
    var steps = 0, stepDays = 0, sleep = 0, sleepDays = 0;
    state.metrics.forEach(function (m) {
      if (m.date < from || m.date > to) return;
      if (hasValue(m.steps)) { steps += num(m.steps); stepDays += 1; }
      if (hasValue(m.sleep_hours)) { sleep += num(m.sleep_hours); sleepDays += 1; }
      if (num(m.workout_minutes) > 0) out.workout_days += 1;
      if (hasValue(m.screen_hours_week)) out.screen_hours_by_week.push(num(m.screen_hours_week));
    });
    if (stepDays) out.avg_steps = Math.round(steps / stepDays);
    if (sleepDays) out.avg_sleep_hours = round1(sleep / sleepDays);
    return out;
  }

  var AI_PERSONA = '使用者住在台中北屯，正在用一套叫 LIFE OS 的系統把空白時間從手機拉回現實：' +
    '早起喝水曬太陽、一三五重訓（細節用 Hevy 記，不用你排課表）、北屯與台中的生活探索、不喝酒的線下人際接觸、定期家務。' +
    '他做這件事的初衷寫在 context.purpose：工作和生活要平衡、工作以外累積帶得走的能力、把生活過好。你出的任務和給的建議都要回到這三件事。' +
    '請一律用繁體中文大白話，句子短，不說教、不寫勵志口號。只根據給你的資料說話，資料裡沒有的事不要編。';

  /** 出任務用的題目。回傳 { system, user }，外層拿去問 AI。 */
  function questPrompt(state, ctx, slots, twist, opts) {
    opts = opts || {};
    var slotNames = { morning: 'morning（早起，起床後就能做）', evening: 'evening（晚間 18:30 之後）', explore: 'explore（北屯副本：出門探索）' };
    var system = AI_PERSONA + '\n\n你現在的工作是設計今天的任務。規則：\n' +
      '1. 每張任務三個版本：normal（10 到 20 分鐘做得完）、hard（多做一點或更有挑戰）、lazy（3 分鐘內一定做得到的保底）。\n' +
      '2. 寫到可以直接照做：做什麼、做多久或做幾次、去哪一類地方。\n' +
      '3. 不能跟 recent_quests、done_before 裡的任務重複，也不能只是換句話說。要換地方、換做法、換對象，讓他覺得「這個我沒做過」。' +
      'explore 任務不要去 places_visited 裡已經去過的地方，除非是去做完全不同的事。\n' +
      '4. 看天氣調整：下雨就改成室內或有遮蔽的做法。\n' +
      '5. 週一、三、五的 evening 固定是重訓日，任務圍繞「去練」本身，不要排動作。\n' +
      (opts.search
        ? '6. 你可以上網搜尋。請搜尋台中北屯與附近現在真的有的地點、小店、步道、市集、展覽或近期活動，挑一個他沒去過的寫進任務，用搜尋到的真實名稱。搜不到合適的就用描述的（例如「離家最近、沒走過的那條巷子」），不要編店名。\n'
        : '6. 地名只能用你確定真的存在的台中或北屯地點；不確定就用描述的（例如「離家最近、沒走過的那條巷子」），不要編店名。\n') +
      '7. 不要喝酒、不要花大錢、不要危險的事。可以參考 recent_collection 裡他去過、喜歡的東西來延伸。\n' +
      '8. 練功任務：context.skills 是他想累積、以後帶得走的能力。skills 有內容時，週二、週四的 evening 出「練功」任務（attr 用 craft）：' +
      '挑其中一項能力，做出一個留得下來的小成果（一段筆記、一個小作品、一次真的用上的場合），做完可以拍照收進圖鑑。只是看影片、讀文章不算。' +
      'skills 是空的就不要自己編能力，照一般任務出。\n' +
      '9. 任務是下班後的生活，不能是工作的延伸（不加班、不回工作訊息）。recent_metrics 裡 work_minutes 很高的那天，任務要更輕、以休息和恢復為主。\n' +
      '10. 只輸出 JSON，不要多餘文字。';
    var user = '目前狀況：\n' + JSON.stringify(context(state, ctx)) +
      '\n\n請為這些時段各出一張任務：' + slots.map(function (x) { return slotNames[x] || x; }).join('、') +
      '\n這次抽到的題目牌（至少一張任務要用上，其他可用可不用）：「' + twist + '」' +
      (opts.avoid && opts.avoid.length
        ? '\n你剛才出的這些被退回了，因為跟他以前做過的太像，請出完全不同方向的：' + opts.avoid.join('、')
        : '') +
      '\n\n輸出格式：{"quests":[{"slot":"morning","title":"15 字內的標題","normal":"…","hard":"…","lazy":"…","attr":"body|radius|link|order|craft"}]}';
    return { system: system, user: user };
  }

  /** 總結或建議用的題目。kind：weekly（本週總結）、monthly（月總結）、advice（給建議，可帶 question） */
  function reviewPrompt(state, ctx, kind, question) {
    var system = AI_PERSONA + '\n\n你是他長期的生活教練，也是朋友。講話直接、具體，像在聊天。' +
      'context 裡的 coach_memory 是你自己以前寫下的長期觀察筆記，past_reviews 是你之前寫過的總結，last_30_days 是最近 30 天的統計。' +
      '要接著以前的觀察往下講，不要每次都像第一次認識他；上次建議過的事，要回頭看他有沒有做到。只輸出 JSON，不要多餘文字。';
    var memoryAsk = '\n\n另外請更新「長期觀察筆記」（memory 欄位）：這是你以後每次都會讀到的筆記，平常你只看得到最近兩週的原始資料，其他都靠它。' +
      '以 coach_memory 為基礎，保留還成立的、補上新發現的、刪掉過時的。條列式，300 字以內。' +
      '內容包含：對他有效的做法、容易讓他漏掉的情況、他喜歡的地方與活動、他提過的長期目標、你上次給的建議。';
    var ask;
    var format;
    if (kind === 'weekly') {
      ask = '請寫這一週的總結，280 字以內，包含四件事：\n' +
        '① 這週實際做到了什麼（要引用資料裡具體的任務、心得或收藏）\n' +
        '② 對照他的初衷各講一句：工作和生活有沒有平衡（看 work_minutes、螢幕時間、睡眠）、' +
        '有沒有累積到帶得走的能力（看 attr 是 craft 的任務和「作品」收藏；skills 是空的就提醒他去填想累積什麼）、' +
        '生活過得怎樣（運動、出門、家務）。資料裡沒有的那一項就直接說還看不出來，不要猜\n' +
        '③ 你從資料看出來的一個規律（例如哪個時段最容易漏、睡眠和步數的關係），或是跟前幾週比有什麼變化\n' +
        '④ 下週只要做的一件具體小事' + memoryAsk;
      format = '{"title":"12 字內的標題","text":"內容","memory":"更新後的長期觀察筆記"}';
    } else if (kind === 'monthly') {
      var firstOfThisMonth = ctx.today.slice(0, 8) + '01';
      var lastMonthEnd = addDays(firstOfThisMonth, -1);
      var lastMonthStart = lastMonthEnd.slice(0, 8) + '01';
      ask = '上個月（' + lastMonthStart.slice(0, 7) + '）的統計：\n' + JSON.stringify(periodStats(state, lastMonthStart, lastMonthEnd)) +
        '\n\n請寫上個月的月總結，250 字以內，包含三件事：\n' +
        '① 整個月看下來的變化（要引用統計數字和你之前的週總結）\n' +
        '② 做得最穩的一件事，和最常漏掉的一件事\n' +
        '③ 這個月值得試的一個調整' + memoryAsk;
      format = '{"title":"12 字內的標題","text":"內容","memory":"更新後的長期觀察筆記"}';
    } else {
      ask = (text(question) ? '他問你：「' + text(question).slice(0, 300) + '」\n' : '他想聽聽你的意見。\n') +
        '請根據資料給 2 到 3 個今天或這週就能做的具體建議，150 字以內。資料不夠判斷就直接說還看不出來，並告訴他多記錄什麼會有幫助。\n' +
        '如果他這次說了值得長期記住的事（目標、喜好、限制、生活上的變動），在 remember 欄位用一句話記下來；沒有就留空字串。';
      format = '{"title":"12 字內的標題","text":"內容","remember":""}';
    }
    var user = '目前狀況：\n' + JSON.stringify(context(state, ctx)) + '\n\n' + ask + '\n\n輸出格式：' + format;
    return { system: system, user: user };
  }

  /** 幫照片取名、分類用的題目（會連同照片一起送給 AI） */
  function labelPrompt(info) {
    info = info || {};
    var system = '你在幫使用者整理他親自拍下的現實生活紀錄。用繁體中文。只描述照片裡看得到的東西，' +
      '不要辨識或猜測任何人的身分、姓名。只輸出 JSON，不要多餘文字。';
    var user = '這是他剛拍的照片。' +
      (text(info.place) ? '拍攝地點附近：' + text(info.place) + '。' : '') +
      (text(info.note) ? '他寫的一句話：「' + text(info.note) + '」。' : '') +
      '\n請幫這筆紀錄取一個 10 個字以內的名稱，並分類。' +
      '\n分類只能選：place（地點、風景、建築）、people（人、聚會）、food（食物、飲料、店）、first（明顯是第一次做的事）、work（他自己做出來的作品、筆記、成果）、other（其他）。' +
      '\n輸出格式：{"name":"…","category":"place|people|food|first|work|other"}';
    return { system: system, user: user };
  }

  /** 把 AI 回的文字轉成物件。AI 偶爾會在前後多包東西，這裡盡量救回來。失敗回 null。 */
  function parseAiJson(reply) {
    var s = String(reply || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(s); } catch (e) { /* 繼續試 */ }
    var a = s.indexOf('{');
    var b = s.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try { return JSON.parse(s.slice(a, b + 1)); } catch (e2) { /* 放棄 */ }
    }
    return null;
  }

  // ───────────────────────── 給畫面用的整理結果 ─────────────────────────

  function view(state, ctx) {
    var s = state.status;
    var today = ctx.today;
    var time = ctx.time || '23:59';
    var week = mondayOf(today);

    var cur = levelFor(s.xp);
    var next = null;
    for (var i = 0; i < LEVELS.length; i++) {
      if (LEVELS[i].lv === cur.lv + 1) next = LEVELS[i];
    }
    var level = {
      lv: cur.lv, title: cur.title, xp: s.xp, floor: cur.xp,
      next_xp: next ? next.xp : null, next_title: next ? next.title : null,
      to_next: next ? next.xp - s.xp : 0,
      pct: next ? Math.round(((s.xp - cur.xp) / (next.xp - cur.xp)) * 100) : 100
    };

    var todayQuests = state.quests
      .filter(function (q) { return q.date === today && q.status !== 'void'; })
      .map(function (q) {
        var slot = SLOTS[q.slot] || SLOTS.morning;
        return {
          id: q.id, slot: q.slot, slot_label: slot.label, title: q.title,
          normal: q.normal, hard: q.hard, lazy: q.lazy,
          status: q.status, chosen_tier: q.chosen_tier, user_note: q.user_note, xp_awarded: q.xp_awarded,
          opens: slot.opens, locked: q.status === 'open' && time < slot.opens,
          bedsheet: isBedsheetQuest(q),
          source: q.source,
          can_reroll: q.status === 'open' && (q.slot === 'morning' || q.slot === 'evening' || q.slot === 'explore') && !/reroll/.test(q.source)
        };
      })
      .sort(function (a, b) {
        var d = SLOTS[a.slot].order - SLOTS[b.slot].order;
        return d !== 0 ? d : questNo(a.id) - questNo(b.id);
      });

    var weekDone = 0;
    state.quests.forEach(function (q) {
      if (q.status === 'done' && q.date >= week && q.date <= today) weekDone += 1;
    });

    var todayRow = null;
    var workouts = 0;
    state.metrics.forEach(function (m) {
      if (m.date === today) todayRow = m;
      if (m.date >= week && m.date <= today && num(m.workout_minutes) > 0) workouts += 1;
    });

    var boss = null;
    if (hasValue(s.boss_target)) {
      var target = num(s.boss_target);
      var baseline = num(s.boss_baseline);
      if (baseline <= target) baseline = target * 1.5;
      var logged = hasValue(s.boss_current);
      var current = logged ? num(s.boss_current) : null;
      // 手機自動累計的那種：數字是「這週到目前為止用了多少」，要換算成「照這個速度整週會用多少」才能跟目標比
      var week = mondayOf(today);
      var sunday = addDays(week, 6);
      var manual = state.metrics.some(function (m) { return m.date >= week && m.date <= sunday && hasValue(m.screen_hours_week); });
      var auto = logged && !manual && weekScreenMinutes(state, week) > 0;
      var projected = current;
      if (auto) {
        var clock = String(ctx.time || '12:00').split(':');
        var elapsed = diffDays(week, today) + (num(clock[0]) + num(clock[1]) / 60) / 24;
        projected = round1(current / (Math.max(1, Math.min(7, elapsed)) / 7));
      }
      var hp = 100;
      if (s.boss_defeated) hp = 0;
      else if (logged) hp = Math.max(0, Math.min(100, Math.round(((projected - target) / (baseline - target)) * 100)));
      boss = {
        title: s.boss_title, target: target, baseline: baseline, current: current,
        logged: logged, auto: auto, projected: logged ? projected : null, hp_pct: hp, defeated: !!s.boss_defeated,
        over: logged ? Math.max(0, round1(projected - target)) : null
      };
    }

    var sinceWash = s.last_bedsheet_date ? diffDays(s.last_bedsheet_date, today) : 0;

    var byCategory = {};
    Object.keys(CATEGORIES).forEach(function (k) { byCategory[k] = 0; });
    var collectWeek = 0, collectToday = 0, rewardedToday = 0;
    state.collection.forEach(function (c) {
      byCategory[c.category] += 1;
      if (c.date >= week && c.date <= today) collectWeek += 1;
      if (c.date === today) {
        collectToday += 1;
        if (num(c.xp_awarded) > 0) rewardedToday += 1;
      }
    });
    var latestInsight = null;
    state.insights.forEach(function (x) { if (x.kind !== 'memory') latestInsight = x; });

    return {
      today: today,
      time: time,
      level: level,
      coins: s.coins,
      coins_pending: s.coins_pending,
      streak: s.streak,
      streak_hold: s.streak_hold,
      crit: s.streak >= CRIT_STREAK,
      crit_at: CRIT_STREAK,
      warmup: s.miss_streak >= WARMUP_MISSES,
      miss_streak: s.miss_streak,
      makeup_open: todayQuests.some(function (q) { return q.slot === 'makeup' && q.status === 'open'; }),
      main_quest: s.main_quest,
      boss: boss,
      attrs: { body: s.body, radius: s.radius, link: s.link, order: s.order, craft: s.craft },
      purpose: s.purpose,
      skills: skillList(s),
      week: { start: week, done: weekDone, workouts: workouts, workout_target: WORKOUT_TARGET },
      health: {
        steps: todayRow && hasValue(todayRow.steps) ? num(todayRow.steps) : null,
        sleep_hours: todayRow && hasValue(todayRow.sleep_hours) ? num(todayRow.sleep_hours) : null,
        step_goal: STEP_GOAL, sleep_goal: SLEEP_GOAL
      },
      bedsheet: {
        last: s.last_bedsheet_date, days: sinceWash,
        state: sinceWash >= BEDSHEET_OVERDUE ? 'overdue' : sinceWash >= BEDSHEET_DUE ? 'due' : 'ok'
      },
      weather_today: todayRow && text(todayRow.weather)
        ? { weather: todayRow.weather, temp_max: hasValue(todayRow.temp_max) ? num(todayRow.temp_max) : null, temp_min: hasValue(todayRow.temp_min) ? num(todayRow.temp_min) : null }
        : null,
      collection: {
        total: state.collection.length, week: collectWeek, today: collectToday,
        rewards_left: Math.max(0, COLLECT_DAILY_REWARDS - rewardedToday),
        xp_each: COLLECT_XP, by_category: byCategory
      },
      insight: latestInsight,
      coach_memory: latestMemory(state),
      today_quests: todayQuests
    };
  }

  // ───────────────────────── 長期追蹤圖表用的整理結果 ─────────────────────────

  /** 一週拿幾顆星：達成率到 50%、70%、90% 各一顆 */
  var STAR_RATES = [50, 70, 90];
  function starsFor(rate) {
    if (rate === null) return 0;
    var n = 0;
    STAR_RATES.forEach(function (t) { if (rate >= t) n += 1; });
    return n;
  }
  /** 達成率換成評等：S（90 以上）A（75）B（60）C（40）D */
  function gradeFor(rate) {
    if (rate === null) return null;
    return rate >= 90 ? 'S' : rate >= 75 ? 'A' : rate >= 60 ? 'B' : rate >= 40 ? 'C' : 'D';
  }
  var STEP_KM = 0.0007; // 一步大約 70 公分

  /**
   * 把紀錄整理成可以直接畫圖的數列。range 是要看幾週（4 到 104），或 'all' 看全部。
   *
   * 達成率的算法：只算「已經有結果」的早起／晚間／北屯副本任務，完成 ÷（完成＋過期作廢）。
   * 今天還沒做的不算、被「換一張」換掉的不算、補考和家務不算。沒有任務的那一週 rate 是 null。
   * 每週另外給 stars（0 到 3 顆）、built（那週做出幾件帶得走的東西：練功任務＋作品收藏）、work_hours、avg_daylight、bench_kg、row_kg；各時段、各星期與總計另外給 grade（S／A／B／C／D）。
   */
  function trends(state, ctx, range) {
    var today = ctx.today;
    var thisMonday = mondayOf(today);
    var n;
    if (range === 'all') {
      var earliest = today;
      state.quests.forEach(function (q) { if (q.date && q.date < earliest) earliest = q.date; });
      state.metrics.forEach(function (m) { if (m.date < earliest) earliest = m.date; });
      state.collection.forEach(function (c) { if (c.date && c.date < earliest) earliest = c.date; });
      n = Math.floor(diffDays(mondayOf(earliest), thisMonday) / 7) + 1;
    } else {
      n = Math.round(num(range, 12));
    }
    n = Math.max(4, Math.min(104, n));
    var first = addDays(thisMonday, -7 * (n - 1));

    function rate(done, given) { return given > 0 ? Math.round((done / given) * 100) : null; }
    function isCore(q) {
      return (q.slot === 'morning' || q.slot === 'evening' || q.slot === 'explore') && !/-swapped$/.test(q.source);
    }
    function isResolved(q) { return q.status === 'done' || q.status === 'void'; }

    var weeks = [];
    var weekIndex = {};
    for (var i = 0; i < n; i++) {
      var start = addDays(first, 7 * i);
      weekIndex[start] = i;
      weeks.push({
        start: start, label: (+start.slice(5, 7)) + '/' + (+start.slice(8, 10)),
        given: 0, done: 0, rate: null, stars: 0, lazy: 0, normal: 0, hard: 0, xp: 0,
        collected: 0, workouts: 0, avg_steps: null, avg_sleep: null, screen_hours: null,
        work_hours: null, avg_daylight: null, bench_kg: null, row_kg: null, built: 0,
        _steps: 0, _stepDays: 0, _sleep: 0, _sleepDays: 0, _screenMin: 0, _workMin: 0, _light: 0, _lightDays: 0
      });
    }
    var days = [];
    var dayIndex = {};
    for (var d = first; d <= today; d = addDays(d, 1)) {
      dayIndex[d] = days.length;
      days.push({ date: d, done: 0, given: 0, collected: 0 });
    }

    var slotNames = ['morning', 'evening', 'explore'];
    var bySlot = slotNames.map(function (k) { return { slot: k, label: SLOTS[k].label, given: 0, done: 0, rate: null }; });
    var weekdayLabels = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
    var byWeekday = weekdayLabels.map(function (l, k) { return { dow: (k + 1) % 7, label: l, given: 0, done: 0, rate: null }; });
    var totals = {
      given: 0, done: 0, rate: null, grade: null, stars: 0, max_stars: 0,
      active_days: 0, best_streak: 0, collected: 0, xp: 0, steps: 0, walk_km: 0, built: 0
    };

    state.quests.forEach(function (q) {
      if (!q.date || q.date < first || q.date > today) return;
      var w = weeks[weekIndex[mondayOf(q.date)]];
      var day = days[dayIndex[q.date]];
      if (q.status === 'done') {
        day.done += 1;
        w.xp += num(q.xp_awarded);
        if (q.attr === 'craft') { w.built += 1; totals.built += 1; }
      }
      if (!isCore(q) || !isResolved(q)) return;
      var isDone = q.status === 'done';
      w.given += 1; day.given += 1; totals.given += 1;
      var slotRow = bySlot[slotNames.indexOf(q.slot)];
      var dayRow = byWeekday[(dayOfWeek(q.date) + 6) % 7];
      slotRow.given += 1; dayRow.given += 1;
      if (isDone) {
        w.done += 1; totals.done += 1; slotRow.done += 1; dayRow.done += 1;
        if (w[q.chosen_tier] !== undefined && TIERS[q.chosen_tier]) w[q.chosen_tier] += 1;
      }
    });

    state.collection.forEach(function (c) {
      if (!c.date || c.date < first || c.date > today) return;
      var w = weeks[weekIndex[mondayOf(c.date)]];
      w.collected += 1; w.xp += num(c.xp_awarded);
      if (c.category === 'work') { w.built += 1; totals.built += 1; }
      days[dayIndex[c.date]].collected += 1;
      totals.collected += 1;
    });

    state.metrics.forEach(function (m) {
      if (m.date < first || m.date > today) return;
      var w = weeks[weekIndex[mondayOf(m.date)]];
      if (hasValue(m.steps)) { w._steps += num(m.steps); w._stepDays += 1; totals.steps += num(m.steps); }
      if (hasValue(m.sleep_hours)) { w._sleep += num(m.sleep_hours); w._sleepDays += 1; }
      if (num(m.workout_minutes) > 0) w.workouts += 1;
      if (hasValue(m.screen_hours_week)) w.screen_hours = num(m.screen_hours_week);
      w._screenMin += num(m.screen_minutes);
      w._workMin += num(m.work_minutes);
      if (hasValue(m.daylight_minutes)) { w._light += num(m.daylight_minutes); w._lightDays += 1; }
      if (num(m.bench_kg) > 0 && (w.bench_kg === null || num(m.bench_kg) > w.bench_kg)) w.bench_kg = num(m.bench_kg);
      if (num(m.row_kg) > 0 && (w.row_kg === null || num(m.row_kg) > w.row_kg)) w.row_kg = num(m.row_kg);
    });

    weeks.forEach(function (w) {
      w.rate = rate(w.done, w.given);
      w.stars = starsFor(w.rate);
      totals.stars += w.stars;
      if (w.rate !== null) totals.max_stars += 3;
      if (w._stepDays) w.avg_steps = Math.round(w._steps / w._stepDays);
      if (w._sleepDays) w.avg_sleep = round1(w._sleep / w._sleepDays);
      if (w.screen_hours === null && w._screenMin > 0) w.screen_hours = round1(w._screenMin / 60);
      if (w._workMin > 0) w.work_hours = round1(w._workMin / 60);
      if (w._lightDays) w.avg_daylight = Math.round(w._light / w._lightDays);
      totals.xp += w.xp;
      delete w._steps; delete w._stepDays; delete w._sleep; delete w._sleepDays; delete w._screenMin;
      delete w._workMin; delete w._light; delete w._lightDays;
    });
    bySlot.forEach(function (x) { x.rate = rate(x.done, x.given); x.grade = gradeFor(x.rate); });
    byWeekday.forEach(function (x) { x.rate = rate(x.done, x.given); x.grade = gradeFor(x.rate); });
    totals.rate = rate(totals.done, totals.given);
    totals.grade = gradeFor(totals.rate);
    totals.walk_km = Math.round(totals.steps * STEP_KM);

    var run = 0;
    days.forEach(function (x) {
      if (x.done > 0) {
        totals.active_days += 1;
        run += 1;
        if (run > totals.best_streak) totals.best_streak = run;
      } else {
        run = 0;
      }
    });

    // 跟前一半期間比：達成率是變好還是變差（資料不夠就是 null）
    var half = Math.floor(n / 2);
    function span(from, to) {
      var g = 0, dn = 0;
      for (var k = from; k < to; k++) { g += weeks[k].given; dn += weeks[k].done; }
      return rate(dn, g);
    }
    var before = span(0, n - half);
    var after = span(n - half, n);
    totals.rate_change = (before === null || after === null) ? null : after - before;

    return {
      range_weeks: n, from: first, to: today,
      weeks: weeks, days: days, by_slot: bySlot, by_weekday: byWeekday, totals: totals
    };
  }

  /**
   * 成就徽章：全部從既有紀錄算出來，不另外存。
   * 每個徽章給 value（目前進度，最多到 goal）、goal、done，還沒拿到的也會列出來，畫面可以顯示「還差多少」。
   */
  function badges(state, ctx) {
    var t = trends(state, ctx, 'all');
    var s = state.status;
    var doneAll = 0, early = 0, explore = 0, hard = 0;
    state.quests.forEach(function (q) {
      if (q.status !== 'done') return;
      doneAll += 1;
      if (q.slot === 'morning') early += 1;
      if (q.slot === 'explore') explore += 1;
      if (q.chosen_tier === 'hard') hard += 1;
    });
    var threeStar = t.weeks.filter(function (w) { return w.stars === 3; }).length;
    var bossWins = 0;
    var target = num(s.boss_target, NaN);
    if (isFinite(target)) {
      state.metrics.forEach(function (m) {
        if (hasValue(m.screen_hours_week) && num(m.screen_hours_week) <= target) bossWins += 1;
      });
    }
    if (s.boss_defeated && bossWins === 0) bossWins = 1;
    var best = Math.max(t.totals.best_streak, num(s.streak));
    var collected = state.collection.length;

    var list = [
      ['first', '踏出第一步', '完成第 1 張任務', 'flag', doneAll, 1],
      ['streak3', '三連勝', '連續 3 天都有完成任務', 'flame', best, 3],
      ['streak7', '一週不斷電', '連續 7 天都有完成任務', 'flame', best, 7],
      ['streak30', '三十天鐵人', '連續 30 天都有完成任務', 'crown', best, 30],
      ['star3', '三星週', '有一週達成率 90% 以上', 'star', threeStar, 1],
      ['early20', '早起鳥', '早起任務完成 20 次', 'sun', early, 20],
      ['explore10', '北屯探險家', '北屯副本完成 10 次', 'compass', explore, 10],
      ['hard10', '進階玩家', '選進階版完成 10 次', 'star', hard, 10],
      ['collect10', '收藏家', '現實收藏滿 10 筆', 'camera', collected, 10],
      ['collect50', '圖鑑大師', '現實收藏滿 50 筆', 'camera', collected, 50],
      ['built10', '帶得走的十件事', '練功任務加作品收藏，累積 10 件', 'bolt', t.totals.built, 10],
      ['built50', '一身本事', '練功任務加作品收藏，累積 50 件', 'medal', t.totals.built, 50],
      ['boss', '魔王獵人', '把四大 App 壓到目標時數以下 1 次', 'shield', bossWins, 1],
      ['done100', '百張任務', '累計完成 100 張任務', 'medal', doneAll, 100]
    ];
    return list.map(function (b) {
      return { id: b[0], name: b[1], desc: b[2], icon: b[3], value: Math.min(b[4], b[5]), goal: b[5], done: b[4] >= b[5] };
    });
  }

  // ───────────────────────── 統一入口 ─────────────────────────

  var ACTIONS = {
    add_quest: addQuest,
    complete_quest: completeQuest,
    log_metrics: logMetrics,
    import_hevy_csv: importHevyCsv,
    add_method: addMethod,
    add_reward: addReward,
    redeem_reward: redeemReward,
    set_week: setWeek,
    auto_event: autoEvent,
    set_purpose: setPurpose,
    import_lifts: importLifts,
    add_collect: addCollect,
    add_insight: addInsight,
    set_memory: setMemory,
    generate_quests: generateQuests,
    reroll_quest: rerollQuest
  };

  /** 執行一個動作。會先跑換日結算，再做事。失敗會丟出帶 userFacing 的 Error。 */
  function run(state, ctx, action, payload) {
    rollover(state, ctx);
    if (action === 'state') return null;
    if (action === 'add_quest' && payload && payload.quests && payload.quests.length) {
      return { quests: payload.quests.map(function (q) { return addQuest(state, ctx, q).quest; }) };
    }
    var fn = ACTIONS[action];
    if (!fn) fail('沒有這個動作：' + action);
    return fn(state, ctx, payload);
  }

  /** 拿掉內部用的暫存欄位，只留 7 張表的內容 */
  function publicState(state) {
    return {
      status: state.status, quests: state.quests, metrics: state.metrics, library: state.library, shop: state.shop,
      collection: state.collection, insights: state.insights
    };
  }

  // ───────────────────────── 試玩用的假資料 ─────────────────────────

  function createDemoState(ctx) {
    var today = ctx.today;
    var state = createInitialState();
    var s = state.status;
    var seed = 20261206;
    function rand() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }

    s.xp = 180; s.coins = 135; s.streak = 4; s.last_active_date = addDays(today, -1);
    s.body = 14; s.radius = 9; s.link = 6; s.order = 17; s.craft = 5;
    s.skills = '英文口說、攝影';
    s.main_quest = '這週去 2 個沒去過的北屯地點';
    s.boss_title = '四大 App 壓到 20 小時以下';
    s.boss_baseline = 31; s.boss_target = 20; s.boss_current = 24.5; s.boss_week = mondayOf(today);
    s.last_bedsheet_date = addDays(today, -22);

    state.shop.push({ id: 'R03', item: '看一場電影', cost: 60, redeemed_count: 1, last_redeemed: addDays(today, -9) });

    // 八週的步數、睡眠、重訓、螢幕時間
    var screen = [34, 33.5, 31, 31.5, 29, 27.5, 26, 24.5];
    var start = addDays(mondayOf(today), -49);
    var bench = 50, row = 45, w = 0;
    for (var d = start; d <= today; d = addDays(d, 1)) {
      var dow = dayOfWeek(d);
      var weekIndex = Math.floor(diffDays(start, d) / 7);
      var m = {
        date: d,
        steps: Math.round(4200 + weekIndex * 380 + rand() * 3600),
        sleep_hours: round1(5.8 + weekIndex * 0.12 + rand() * 1.4),
        workout_minutes: '', screen_hours_week: '', bench_kg: '', row_kg: ''
      };
      if ((dow === 1 || dow === 3 || dow === 5) && d < today && rand() > 0.12) {
        m.workout_minutes = Math.round(48 + rand() * 25);
        if (dow !== 3) { m.bench_kg = bench; if (w % 3 === 2) bench += 2.5; }
        if (dow !== 1) { m.row_kg = row; if (w % 4 === 3) row += 2.5; }
        w += 1;
      }
      if (dow === 0 && d < today) m.screen_hours_week = screen[weekIndex];
      var wobble = ((diffDays(start, d) * 37) % 11) / 11; // 固定的小起伏，不動到上面的亂數順序
      if (dow >= 1 && dow <= 5 && d < today) m.work_minutes = Math.round((10.4 - weekIndex * 0.22 + wobble * 0.9) * 60);
      m.daylight_minutes = Math.round(6 + weekIndex * 2.5 + wobble * 14);
      state.metrics.push(m);
    }
    var lastRow = state.metrics[state.metrics.length - 1];
    lastRow.screen_hours_week = dayOfWeek(today) === 0 ? 24.5 : '';
    lastRow.weather = '多雲'; lastRow.temp_max = 23; lastRow.temp_min = 17;

    // 現實收藏（試玩資料沒有照片）
    [
      [-13, '09:40', 'place', '大坑 9 號步道口', '騎車只要 20 分鐘，早上人不多。', 24.1846, 120.7402, '北屯區 東山路二段', '晴天', 21],
      [-8, '19:10', 'people', '飲料店的店員', '問了一句「這個好喝嗎」，還被多推薦一款。', 24.1712, 120.6889, '北屯區 崇德路二段', '多雲', 19],
      [-6, '12:20', 'food', '敦化路的老麵店', '乾麵加滷蛋，下次帶朋友來。', 24.1785, 120.6731, '北屯區 敦化路一段', '陰天', 20],
      [-4, '21:15', 'work', '第一段英文自我介紹錄音', '錄了三次，第三次沒有看稿。', '', '', '', '', ''],
      [-2, '20:05', 'first', '划船第一次加到 50 公斤', '', '', '', '', '', ''],
      [-1, '17:30', 'place', '四張犁公園', '傍晚很多人遛狗，跟一位阿伯聊了他的柴犬。', 24.1803, 120.7068, '北屯區 后庄路', '大致晴朗', 22]
    ].forEach(function (x, i) {
      state.collection.push({
        id: 'C' + pad(i + 1, 3), date: addDays(today, x[0]), time: x[1], category: x[2], name: x[3], note: x[4],
        photo: '', lat: x[5], lng: x[6], place: x[7], weather: x[8], temp_c: x[9], quest_id: '', xp_awarded: COLLECT_XP
      });
    });

    state.insights.push({
      id: 'N001', date: addDays(mondayOf(today), -1), kind: 'weekly', title: '上週：副本去了兩個新地方',
      text: '上週你完成 6 張任務，其中兩張是北屯副本：大坑 9 號步道口和敦化路的老麵店。重訓三次都有去。' +
        '規律：早起任務有兩天選了保底，都是前一晚睡不到 6 小時的日子。下週只做一件事：睡前把手機放到書桌充電。'
    });

    // 已完成的任務與親手寫的心得
    var past = [
      [-13, 'explore', '北屯副本：走一條沒走過的路', 'normal', '走到大坑 9 號步道口，原來騎車只要 20 分鐘。', 'radius'],
      [-12, 'morning', '早起喝水曬太陽', 'normal', '', 'order'],
      [-11, 'evening', '重訓：照 Hevy 課表練', 'hard', '臥推多推了一組，沒有想像中累。', 'body'],
      [-9, 'evening', '重訓：照 Hevy 課表練', 'normal', '', 'body'],
      [-8, 'evening', '跟店員多聊一句', 'lazy', '只問了一句「這個好喝嗎」，店員還多推薦一款。', 'link'],
      [-6, 'explore', '北屯副本：找一間沒去過的店', 'hard', '敦化路上的老麵店，乾麵加滷蛋，下次帶朋友來。', 'radius'],
      [-5, 'morning', '早起喝水曬太陽', 'normal', '陽台站了 8 分鐘，整個早上比較醒。', 'order'],
      [-4, 'evening', '重訓：照 Hevy 課表練', 'normal', '', 'body'],
      [-3, 'morning', '早起喝水曬太陽', 'lazy', '', 'order'],
      [-2, 'evening', '重訓：照 Hevy 課表練', 'hard', '划船加了 2.5 公斤。', 'body'],
      [-1, 'explore', '北屯副本：去四張犁公園走一圈', 'normal', '傍晚很多人遛狗，跟一位阿伯聊了他的柴犬。', 'radius']
    ];
    var pastKeys = {};
    past.forEach(function (x) { pastKeys[addDays(today, x[0]) + x[1]] = true; });

    // 前幾週的任務紀錄（讓長期圖表有東西看）：完成率慢慢變好
    var historyTitles = {
      morning: ['早起喝水曬太陽', '起床先動一動', '手機晚點再滑', '出門買早餐'],
      evening: ['不喝酒的線下接觸', '晚餐後出門走走', '整理一個小角落', '傳訊息約一個人'],
      explore: ['北屯副本：走一條沒走過的路', '北屯副本：找一個公園', '北屯副本：傳統市場', '北屯副本：往高處走'],
      craft: ['練功：錄一段英文自我介紹', '練功：拍三張同主題的照片', '練功：用英文寫今天的三句話', '練功：修一張照片並寫下調了什麼']
    };
    var history = [];
    for (var hd = start; hd < today; hd = addDays(hd, 1)) {
      var hDow = dayOfWeek(hd);
      var hWeek = Math.floor(diffDays(start, hd) / 7);
      var chance = 0.45 + hWeek * 0.07;
      var slotsOfDay = ['morning', 'evening'];
      if (hDow === 0 || hDow === 6) slotsOfDay.push('explore');
      slotsOfDay.forEach(function (sl) {
        if (pastKeys[hd + sl]) return;
        var workout = sl === 'evening' && (hDow === 1 || hDow === 3 || hDow === 5);
        var practice = sl === 'evening' && (hDow === 2 || hDow === 4);
        var list = historyTitles[practice ? 'craft' : sl];
        var done = rand() < (sl === 'morning' ? chance - 0.1 : chance + (workout ? 0.2 : 0)) || hd >= addDays(today, -4);
        var roll = rand();
        var tier = roll < 0.3 - hWeek * 0.03 ? 'lazy' : roll < 0.8 ? 'normal' : 'hard';
        history.push({
          date: hd, slot: sl, title: workout ? '重訓：照 Hevy 課表練' : list[Math.floor(rand() * list.length)],
          status: done ? 'done' : 'void', tier: done ? tier : '', craft: practice
        });
      });
    }
    history.forEach(function (h, i) {
      state.quests.push({
        id: formatQuestId(i + 1), date: h.date, slot: h.slot, title: h.title,
        normal: '照著做一次', hard: '多做一輪，或加一點難度', lazy: '只做 3 分鐘就收工',
        status: h.status, chosen_tier: h.tier, user_note: '', xp_awarded: h.tier ? TIERS[h.tier].xp : 0,
        attr: h.craft ? 'craft' : defaultAttr(h.slot, h.date), source: 'pool'
      });
    });
    var historyCount = history.length;

    past.forEach(function (x, i) {
      state.quests.push({
        id: formatQuestId(historyCount + i + 1), date: addDays(today, x[0]), slot: x[1], title: x[2],
        normal: '照著做一次', hard: '多做一輪，或加一點難度', lazy: '只做 3 分鐘就收工',
        status: 'done', chosen_tier: x[3], user_note: x[4], xp_awarded: TIERS[x[3]].xp, attr: x[5], source: 'pool'
      });
    });

    // 今天的任務
    var n = historyCount + past.length;
    function todayQuest(slot, title, normal, hard, lazy, attr) {
      n += 1;
      state.quests.push({
        id: formatQuestId(n), date: today, slot: slot, title: title, normal: normal, hard: hard, lazy: lazy,
        status: 'open', chosen_tier: '', user_note: '', xp_awarded: 0, attr: attr, source: 'pool'
      });
    }
    todayQuest('morning', '早起喝水曬太陽', '喝一杯水，到陽台曬 10 分鐘', '喝水後出門走 15 分鐘再回來', '喝一杯水，在窗邊站 3 分鐘', 'order');
    var dowToday = dayOfWeek(today);
    if (dowToday === 1 || dowToday === 3 || dowToday === 5) {
      todayQuest('evening', '重訓：照 Hevy 課表練', '照課表練完', '練完再加一組主項', '到健身房做一組暖身就能走', 'body');
    } else {
      todayQuest('evening', '不喝酒的線下接觸', '找一個人當面聊 5 分鐘', '約人吃飯或一起運動', '跟店員或鄰居多講一句話', 'link');
    }
    if (dowToday === 0 || dowToday === 6) {
      todayQuest('explore', '北屯副本：去一個沒去過的地方', '走路或騎車去，待 20 分鐘', '去兩個地方，其中一個坐下來吃點東西', '出門走到最近沒走過的那條巷子', 'radius');
    }

    // 讓面板上的連勝天數跟上面的紀錄對得起來：從昨天往回數連續有完成任務的天數
    var doneDays = {};
    state.quests.forEach(function (q) { if (q.status === 'done') doneDays[q.date] = true; });
    var run = 0;
    for (var back = addDays(today, -1); doneDays[back]; back = addDays(back, -1)) run += 1;
    s.streak = run;

    state._new = [];
    return state;
  }

  return {
    LEVELS: LEVELS, TIERS: TIERS, SLOTS: SLOTS, ATTRS: ATTRS, SCHEMA: SCHEMA,
    CATEGORIES: CATEGORIES, INSIGHT_KINDS: INSIGHT_KINDS, TWISTS: TWISTS,
    createInitialState: createInitialState,
    createDemoState: createDemoState,
    normalize: normalize,
    rollover: rollover,
    run: run,
    view: view,
    publicState: publicState,
    parseCsv: parseCsv,
    parseHevyCsv: parseHevyCsv,
    parseLifts: parseLifts,
    DEFAULT_PURPOSE: DEFAULT_PURPOSE,
    weatherLabel: weatherLabel,
    dueSlots: dueSlots,
    pickTwist: pickTwist,
    context: context,
    questPrompt: questPrompt,
    reviewPrompt: reviewPrompt,
    labelPrompt: labelPrompt,
    parseAiJson: parseAiJson,
    similarity: similarity,
    similarDrafts: similarDrafts,
    periodStats: periodStats,
    trends: trends,
    badges: badges,
    STAR_RATES: STAR_RATES,
    util: { toDateStr: toDateStr, addDays: addDays, diffDays: diffDays, dayOfWeek: dayOfWeek, mondayOf: mondayOf, num: num, hasValue: hasValue }
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LifeEngine;
