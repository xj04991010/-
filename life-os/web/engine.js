/**
 * LIFE OS 規則引擎（純 JavaScript，不依賴任何平台）
 *
 * 同一份檔案會用在兩個地方：
 *   1. web/engine.js            → 手機 Web App（試玩模式、解析 Hevy CSV）
 *   2. apps-script/Engine.gs    → Google Apps Script（正式資料寫進 Google Sheets）
 * 兩份內容必須一模一樣，改完請跑 `npm run sync` 同步。
 *
 * 資料長相：state = { status:{}, quests:[], metrics:[], library:[], shop:[] }
 * 對應 Google Sheets 的 5 張工作表。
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
    order: { label: '秩序' }
  };

  var ATTR_ALIASES = { '體魄': 'body', '半徑': 'radius', '連結': 'link', '秩序': 'order' };

  var SCHEMA = {
    status: [
      'level', 'title', 'xp', 'coins', 'streak',
      'body', 'radius', 'link', 'order',
      'main_quest', 'last_bedsheet_date',
      'boss_title', 'boss_baseline', 'boss_target', 'boss_current', 'boss_week', 'boss_defeated',
      'coins_pending', 'miss_streak', 'streak_hold', 'last_active_date', 'last_rollover_date'
    ],
    quests: ['id', 'date', 'slot', 'title', 'normal', 'hard', 'lazy', 'status', 'chosen_tier', 'user_note', 'xp_awarded', 'attr'],
    metrics: ['date', 'steps', 'sleep_hours', 'workout_minutes', 'screen_hours_week', 'bench_kg', 'row_kg'],
    library: ['category', 'title', 'how', 'source'],
    shop: ['id', 'item', 'cost', 'redeemed_count', 'last_redeemed']
  };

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

  function isBedsheetQuest(q) {
    return /床單/.test(text(q.title));
  }

  // ───────────────────────── 建立與整理資料 ─────────────────────────

  function defaultStatus() {
    return {
      level: 1, title: LEVELS[0].title, xp: 0, coins: 0, streak: 0,
      body: 0, radius: 0, link: 0, order: 0,
      main_quest: '', last_bedsheet_date: '',
      boss_title: '', boss_baseline: '', boss_target: '', boss_current: '', boss_week: '', boss_defeated: false,
      coins_pending: 0, miss_streak: 0, streak_hold: 0, last_active_date: '', last_rollover_date: ''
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
    var state = { status: defaultStatus(), quests: [], metrics: [], library: defaultLibrary(), shop: defaultShop() };
    state._dirty = { status: true, quests: true, metrics: true, library: true, shop: true };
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
    ['xp', 'coins', 'streak', 'body', 'radius', 'link', 'order', 'coins_pending', 'miss_streak', 'streak_hold'].forEach(function (k) {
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
        normal: step, hard: step, lazy: step, attr: 'order'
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
        attr: 'order'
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
      attr: normalizeAttr(p.attr)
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
    var row = { date: date, steps: '', sleep_hours: '', workout_minutes: '', screen_hours_week: '', bench_kg: '', row_kg: '' };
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

    var keys = Object.keys(values);
    if (!keys.length) fail('至少要帶一個數字（steps、sleep_hours、workout_minutes、screen_hours_week）');
    keys.forEach(function (k) {
      if (!isFinite(values[k]) || values[k] < 0) fail(k + ' 要是 0 以上的數字');
    });

    var row = metricsRow(state, date);
    keys.forEach(function (k) { row[k] = values[k]; });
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
          bedsheet: isBedsheetQuest(q)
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
      var hp = 100;
      if (s.boss_defeated) hp = 0;
      else if (logged) hp = Math.max(0, Math.min(100, Math.round(((current - target) / (baseline - target)) * 100)));
      boss = {
        title: s.boss_title, target: target, baseline: baseline, current: current,
        logged: logged, hp_pct: hp, defeated: !!s.boss_defeated,
        over: logged ? Math.max(0, round1(current - target)) : null
      };
    }

    var sinceWash = s.last_bedsheet_date ? diffDays(s.last_bedsheet_date, today) : 0;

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
      attrs: { body: s.body, radius: s.radius, link: s.link, order: s.order },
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
      today_quests: todayQuests
    };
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
    set_week: setWeek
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

  /** 拿掉內部用的暫存欄位，只留 5 張表的內容 */
  function publicState(state) {
    return { status: state.status, quests: state.quests, metrics: state.metrics, library: state.library, shop: state.shop };
  }

  // ───────────────────────── 試玩用的假資料 ─────────────────────────

  function createDemoState(ctx) {
    var today = ctx.today;
    var state = createInitialState();
    var s = state.status;
    var seed = 20261206;
    function rand() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }

    s.xp = 180; s.coins = 135; s.streak = 4; s.last_active_date = addDays(today, -1);
    s.body = 14; s.radius = 9; s.link = 6; s.order = 17;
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
      state.metrics.push(m);
    }
    state.metrics[state.metrics.length - 1].screen_hours_week = dayOfWeek(today) === 0 ? 24.5 : '';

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
    past.forEach(function (x, i) {
      state.quests.push({
        id: formatQuestId(i + 1), date: addDays(today, x[0]), slot: x[1], title: x[2],
        normal: '照著做一次', hard: '多做一輪，或加一點難度', lazy: '只做 3 分鐘就收工',
        status: 'done', chosen_tier: x[3], user_note: x[4], xp_awarded: TIERS[x[3]].xp, attr: x[5]
      });
    });

    // 今天的任務
    var n = past.length;
    function todayQuest(slot, title, normal, hard, lazy, attr) {
      n += 1;
      state.quests.push({
        id: formatQuestId(n), date: today, slot: slot, title: title, normal: normal, hard: hard, lazy: lazy,
        status: 'open', chosen_tier: '', user_note: '', xp_awarded: 0, attr: attr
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

    state._new = [];
    return state;
  }

  return {
    LEVELS: LEVELS, TIERS: TIERS, SLOTS: SLOTS, ATTRS: ATTRS, SCHEMA: SCHEMA,
    createInitialState: createInitialState,
    createDemoState: createDemoState,
    normalize: normalize,
    rollover: rollover,
    run: run,
    view: view,
    publicState: publicState,
    parseCsv: parseCsv,
    parseHevyCsv: parseHevyCsv,
    util: { toDateStr: toDateStr, addDays: addDays, diffDays: diffDays, dayOfWeek: dayOfWeek, mondayOf: mondayOf, num: num, hasValue: hasValue }
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LifeEngine;
