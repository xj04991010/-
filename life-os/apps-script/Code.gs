/**
 * LIFE OS — Google Apps Script 後端
 *
 * 掛在存放資料的那份 Google Sheets 上（擴充功能 → Apps Script）。
 * 這個檔案負責：讀寫 7 張工作表、對外的 JSON API、LINE 推播、定時檢查。
 * 遊戲規則都在 Engine.gs（和 web/engine.js 是同一份）；AI、天氣、照片在 Ai.gs。
 *
 * 第一次使用：在編輯器上方選 setup 這個函式 → 按「執行」，照畫面授權即可。
 *
 * 指令碼屬性（專案設定 → 指令碼屬性）：
 *   API_KEY                    setup 會自動產生。給 iPhone 捷徑、GPT 這些自動化用，不要給別人
 *   DEVICE_HASH                配對手機後自動寫入（只存指紋，不存通行碼本身）。一次只認一支手機
 *   LINE_CHANNEL_ACCESS_TOKEN  （選填）LINE Messaging API 的 Channel access token
 *   LINE_USER_ID               （選填）你自己的 LINE userId（U 開頭那串）
 *   WEB_APP_URL                （選填）手機 Web App 的網址，LINE 卡片的按鈕會打開它
 *   GEMINI_API_KEY             （選填）Google AI Studio 的金鑰。填了才有 AI 出任務、AI 總結、照片自動取名
 *   GEMINI_MODEL               （選填）要用的模型，預設 gemini-flash-latest
 *   AUTO_QUESTS                （選填）on＝每天自動出任務；off＝不要自動出。沒填時：有 GEMINI_API_KEY 就自動出
 *   AI_SEARCH                  （選填）off＝出任務時不要上網搜尋。沒填＝會搜尋（金鑰方案不支援時自動退回不搜尋）
 *   HOME_LAT / HOME_LNG        （選填）記錄每日天氣用的位置，預設台中北屯
 */

var TABLES = ['status', 'quests', 'metrics', 'library', 'shop', 'collection', 'insights'];
var TZ = 'Asia/Taipei';
var QUIET_BEFORE = '07:00'; // 這個時間之前不做定時檢查，免得半夜跳 LINE

// ───────────────────────── 對外 API ─────────────────────────

function doGet(e) {
  var p = (e && e.parameter) || {};
  return respond_(handle_(p.action || 'state', p, 'GET'));
}

function doPost(e) {
  var p = {};
  var params = (e && e.parameter) || {};
  Object.keys(params).forEach(function (k) { p[k] = params[k]; });
  if (e && e.postData && e.postData.contents) {
    try {
      var body = JSON.parse(e.postData.contents);
      Object.keys(body).forEach(function (k) { p[k] = body[k]; });
    } catch (err) {
      // 不是 JSON 就只用網址上的參數
    }
  }
  return respond_(handle_(p.action, p, 'POST'));
}

function respond_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(action, p, method) {
  var key = props_().getProperty('API_KEY');
  if (!key) return { ok: false, error: '還沒初始化：請先在 Apps Script 編輯器執行一次 setup' };
  if (action === 'pair') return pair_(p, method);
  var okKey = String(p.key || '') === key;
  if (!okKey && !deviceOk_(p.device)) {
    return { ok: false, error: p.device ? '這支手機沒有被綁定，或已經換綁到別支。請重新配對' : '金鑰不對，請檢查 API_KEY' };
  }
  if (!action) return { ok: false, error: '請帶 action，例如 action=state' };
  if (method === 'GET' && action !== 'state' && action !== 'context') return { ok: false, error: '修改資料請用 POST' };

  // 存照片、查天氣和地名、請 AI 取名都比較慢，先在排隊鎖外面做完
  if (action === 'add_collect') {
    try {
      prepareCollect_(p);
    } catch (err) {
      return { ok: false, error: err.userFacing ? err.message : '系統出錯：' + err.message };
    }
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return { ok: false, error: '系統正在忙，請再試一次' };
  }
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var state = loadState_(ss);
    var ctx = ctx_();
    var result = runAction_(state, ctx, action, p);
    saveState_(ss, state);
    pushNewQuests_(state, ctx);
    var out = { ok: true, result: result, view: LifeEngine.view(state, ctx), ai: aiEnabled_() };
    if (!isTrue_(p.compact)) out.state = LifeEngine.publicState(state);
    return out;
  } catch (err) {
    return { ok: false, error: err.userFacing ? err.message : '系統出錯：' + err.message };
  } finally {
    lock.releaseLock();
  }
}

/** 需要 AI 的動作先在這裡問完 AI，再交給規則引擎；其他動作直接交給引擎 */
function runAction_(state, ctx, action, p) {
  if (action === 'context') {
    LifeEngine.rollover(state, ctx);
    return LifeEngine.context(state, ctx);
  }

  if (action === 'generate_quests') {
    LifeEngine.rollover(state, ctx);
    var slots = LifeEngine.dueSlots(state, ctx, toList_(p.slots));
    if (!slots.length) return { quests: [], slots: [] };
    return LifeEngine.run(state, ctx, action, { slots: slots, drafts: aiQuestDrafts_(state, ctx, slots) });
  }

  if (action === 'reroll_quest') {
    LifeEngine.rollover(state, ctx);
    var no = parseInt((String(p.id || '').match(/\d+/) || ['0'])[0], 10);
    var target = null;
    state.quests.forEach(function (q) {
      if (parseInt(String(q.id).replace(/\D/g, ''), 10) === no) target = q;
    });
    var draft = null;
    if (target && target.status === 'open' && target.date === ctx.today && !/reroll/.test(target.source)) {
      draft = aiQuestDrafts_(state, ctx, [target.slot])[0] || null;
    }
    return LifeEngine.run(state, ctx, action, { id: p.id, draft: draft });
  }

  if (action === 'ask_ai') {
    if (!aiEnabled_()) throw userError_('還沒接上 AI：請在 Apps Script 的指令碼屬性填 GEMINI_API_KEY');
    LifeEngine.rollover(state, ctx);
    var kind = (p.kind === 'weekly' || p.kind === 'monthly') ? p.kind : 'advice';
    return LifeEngine.run(state, ctx, 'add_insight', aiReview_(state, ctx, kind, p.question));
  }

  return LifeEngine.run(state, ctx, action, p);
}

function userError_(message) {
  var e = new Error(message);
  e.userFacing = true;
  return e;
}

function toList_(v) {
  if (!v) return [];
  if (Object.prototype.toString.call(v) === '[object Array]') return v;
  return String(v).split(/[,，\s]+/).filter(function (x) { return x; });
}

// ───────────────────────── 只認一支手機 ─────────────────────────
//
// 網頁本身誰都打得開，但沒有通行碼就讀不到任何資料。通行碼的取得方式只有一種：
// 你（登入 Google 帳號的人）在編輯器執行 pairPhone，產生一條 10 分鐘內有效、只能用一次的連結，
// 連結會傳到你的 LINE。用哪支手機打開，那支手機就被記住；再配對一次，舊的那支就失效。

var PAIR_MINUTES = 10;
var PAIR_MAX_FAILS = 5;

function sha_(value) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

function deviceOk_(token) {
  var saved = props_().getProperty('DEVICE_HASH');
  return !!(token && saved && sha_(token) === saved);
}

/** 在編輯器執行：產生配對連結並傳到你的 LINE（沒接 LINE 就到「執行記錄」看）。 */
function pairPhone() {
  var code = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 24);
  CacheService.getScriptCache().put('pair_' + sha_(code), '1', PAIR_MINUTES * 60);
  var web = props_().getProperty('WEB_APP_URL');
  var api = ScriptApp.getService().getUrl();
  var message;
  if (web && api) {
    var link = web.replace(/[#?].*$/, '') + '#pair=' + code + '&api=' + encodeURIComponent(api);
    message = '用你要綁定的那支手機打開這條連結（' + PAIR_MINUTES + ' 分鐘內有效，只能用一次）。打開之後，之前綁定的手機會失效。\n' + link;
  } else {
    message = '還沒填 WEB_APP_URL 或還沒部署成網頁應用程式。配對碼（' + PAIR_MINUTES + ' 分鐘內有效）：' + code;
  }
  lineSend_([{ type: 'text', text: message }]);
  Logger.log(message);
  return message;
}

/** 在編輯器執行：讓目前綁定的手機失效（手機掉了的時候用）。 */
function unpairPhone() {
  var p = props_();
  p.deleteProperty('DEVICE_HASH');
  p.deleteProperty('DEVICE_NAME');
  p.deleteProperty('DEVICE_SINCE');
  Logger.log('已解除綁定。要再用手機登入，請重新執行 pairPhone。');
}

function pair_(p, method) {
  if (method !== 'POST') return { ok: false, error: '配對請用 POST' };
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('pair_fails') || 0);
  if (fails >= PAIR_MAX_FAILS) return { ok: false, error: '試太多次了。請等 10 分鐘，再重新產生一條配對連結' };
  var slot = 'pair_' + sha_(String(p.code || ''));
  if (!p.code || !cache.get(slot)) {
    cache.put('pair_fails', String(fails + 1), PAIR_MINUTES * 60);
    return { ok: false, error: '這條配對連結已經用過或過期了，請重新產生一條' };
  }
  cache.remove(slot);
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var props = props_();
  var replaced = !!props.getProperty('DEVICE_HASH');
  props.setProperty('DEVICE_HASH', sha_(token));
  props.setProperty('DEVICE_NAME', String(p.name || '').slice(0, 60));
  props.setProperty('DEVICE_SINCE', ctx_().today);
  return { ok: true, result: { device_token: token, replaced: replaced } };
}

// ───────────────────────── 初始化與定時檢查 ─────────────────────────

/** 第一次使用時手動執行一次：建好 7 張表、產生 API 金鑰、開啟定時檢查。重複執行不會洗掉資料。 */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var state = loadState_(ss);
  var fresh = LifeEngine.createInitialState();
  if (!state.library.length) state.library = fresh.library;
  if (!state.shop.length) state.shop = fresh.shop;
  LifeEngine.normalize(state);
  state._dirty = {};
  TABLES.forEach(function (name) { state._dirty[name] = true; });
  saveState_(ss, state);
  formatSheets_(ss);

  var p = props_();
  if (!p.getProperty('API_KEY')) {
    p.setProperty('API_KEY', Utilities.getUuid().replace(/-/g, ''));
  }

  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(15).create();

  var msg = '初始化完成。\nAPI_KEY：' + p.getProperty('API_KEY') +
    '\n下一步：右上角「部署 → 新增部署作業 → 網頁應用程式」，存取權選「所有人」。';
  Logger.log(msg);
  return msg;
}

/**
 * 每 15 分鐘跑一次：
 *  - 換日結算、幫直接寫進表的新任務補流水號
 *  - 記錄今天的天氣
 *  - 今天該有任務的時段還沒有任務 → 請 AI 出（AI 沒回應就從備用題庫抽）
 *  - 週日晚上請 AI 寫本週總結；每月 1 號寫上個月的月總結；順便更新教練的長期觀察筆記
 *  - 把今天的新任務推到 LINE
 */
function tick() {
  var ctx = ctx_();
  if (ctx.time < QUIET_BEFORE) return;
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return;
  }
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var state = loadState_(ss);
    LifeEngine.rollover(state, ctx);
    logDailyWeather_(state, ctx);

    var auto = props_().getProperty('AUTO_QUESTS');
    if (auto === 'on' || (auto !== 'off' && aiEnabled_())) {
      var due = LifeEngine.dueSlots(state, ctx);
      if (due.length) {
        LifeEngine.run(state, ctx, 'generate_quests', { slots: due, drafts: aiQuestDrafts_(state, ctx, due) });
      }
    }

    var review = weeklyReview_(state, ctx) || monthlyReview_(state, ctx);
    saveState_(ss, state);
    pushNewQuests_(state, ctx);
    if (review) lineSend_([{ type: 'text', text: '【' + review.title + '】\n' + review.text }]);
  } catch (err) {
    Logger.log('定時檢查出錯：' + err.message);
  } finally {
    lock.releaseLock();
  }
}

/** 在試算表上方加一個選單，方便手動操作 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('LIFE OS')
    .addItem('初始化／修復工作表', 'menuSetup_')
    .addItem('顯示 API 金鑰', 'menuShowKey_')
    .addItem('測試 LINE 推播', 'menuTestLine_')
    .addToUi();
}

function menuSetup_() {
  SpreadsheetApp.getUi().alert(setup());
}

function menuShowKey_() {
  SpreadsheetApp.getUi().alert('API_KEY：' + (props_().getProperty('API_KEY') || '（還沒產生，請先初始化）'));
}

function menuTestLine_() {
  var ok = pushLine_([{
    id: '#000', slot: 'morning', title: 'LINE 推播測試',
    normal: '看到這張卡片就代表設定成功', hard: '點下面按鈕打開 LIFE OS', lazy: '什麼都不用做'
  }]);
  SpreadsheetApp.getUi().alert(ok ? '已送出，請看 LINE。' : '沒送出去：請確認 LINE_CHANNEL_ACCESS_TOKEN 和 LINE_USER_ID 都填了，詳細原因看「執行項目」紀錄。');
}

// ───────────────────────── 試算表讀寫 ─────────────────────────

function props_() {
  return PropertiesService.getScriptProperties();
}

function ctx_() {
  var now = new Date();
  return {
    today: Utilities.formatDate(now, TZ, 'yyyy-MM-dd'),
    time: Utilities.formatDate(now, TZ, 'HH:mm'),
    sec: Number(Utilities.formatDate(now, TZ, 'ss'))
  };
}

function isTrue_(v) {
  return v === true || v === 1 || /^(true|1|yes)$/i.test(String(v));
}

function loadState_(ss) {
  var status = readTable_(ss, 'status');
  return {
    status: status[0] || {},
    quests: readTable_(ss, 'quests'),
    metrics: readTable_(ss, 'metrics'),
    library: readTable_(ss, 'library'),
    shop: readTable_(ss, 'shop'),
    collection: readTable_(ss, 'collection'),
    insights: readTable_(ss, 'insights')
  };
}

function saveState_(ss, state) {
  var dirty = state._dirty || {};
  TABLES.forEach(function (name) {
    if (!dirty[name]) return;
    writeTable_(ss, name, name === 'status' ? [state.status] : state[name]);
  });
  state._dirty = {};
}

/** 把一張工作表讀成物件陣列（第一列是欄位名稱）。日期一律轉成 yyyy-MM-dd 文字。 */
function readTable_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var values = sh.getDataRange().getValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var tz = ss.getSpreadsheetTimeZone() || TZ;
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var obj = {};
    var empty = true;
    for (var c = 0; c < headers.length; c++) {
      if (!headers[c]) continue;
      var v = values[r][c];
      if (Object.prototype.toString.call(v) === '[object Date]') {
        // 試算表會把「20:15」這種文字自動變成 1899 年的時間，這裡轉回來
        v = Utilities.formatDate(v, tz, v.getFullYear() < 1950 ? 'HH:mm' : 'yyyy-MM-dd');
      }
      if (v !== '') empty = false;
      obj[headers[c]] = v;
    }
    if (!empty) rows.push(obj);
  }
  return rows;
}

/** 固定欄位在前，你自己在表上多加的欄位會保留在後面 */
function headersFor_(sh, name) {
  var headers = LifeEngine.SCHEMA[name].slice();
  if (sh.getLastRow() >= 1 && sh.getLastColumn() >= 1) {
    var existing = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    existing.forEach(function (h) {
      h = String(h).trim();
      if (h && headers.indexOf(h) < 0) headers.push(h);
    });
  }
  return headers;
}

function writeTable_(ss, name, rows) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var headers = headersFor_(sh, name);
  var data = [headers];
  rows.forEach(function (row) {
    data.push(headers.map(function (h) {
      var v = row[h];
      return v === undefined || v === null ? '' : v;
    }));
  });

  if (sh.getMaxRows() < data.length) sh.insertRowsAfter(sh.getMaxRows(), data.length - sh.getMaxRows());
  if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());

  var lastRow = sh.getLastRow();
  var lastCol = Math.max(sh.getLastColumn(), headers.length);
  if (lastRow > data.length) {
    sh.getRange(data.length + 1, 1, lastRow - data.length, lastCol).clearContent();
  }
  sh.getRange(1, 1, data.length, headers.length).setValues(data);
}

/** 凍結標題列，並把日期與編號欄設成純文字，避免試算表自動改格式 */
function formatSheets_(ss) {
  var textColumns = /(^id$|date$|_week$|^last_redeemed$|time$|^quest_id$|^photo$|^app_open$)/;
  TABLES.forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) return;
    sh.setFrozenRows(1);
    var headers = headersFor_(sh, name);
    headers.forEach(function (h, i) {
      if (textColumns.test(h) && h !== 'screen_hours_week') {
        sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@');
      }
    });
  });
}

// ───────────────────────── LINE 推播 ─────────────────────────

/** 把這一輪新出現、而且是今天的任務推到 LINE */
function pushNewQuests_(state, ctx) {
  var fresh = (state._new || []).filter(function (q) {
    return q.date === ctx.today && q.status === 'open';
  });
  state._new = [];
  if (fresh.length) pushLine_(fresh);
}

function pushLine_(quests) {
  var p = props_();
  var token = p.getProperty('LINE_CHANNEL_ACCESS_TOKEN');
  var to = p.getProperty('LINE_USER_ID');
  if (!token || !to) return false;
  var url = p.getProperty('WEB_APP_URL');

  return lineSend_(quests.slice(0, 5).map(function (q) { return questCard_(q, url); }));
}

/** 送出 LINE 訊息（一次最多 5 則）。沒設定 LINE 就什麼都不做。 */
function lineSend_(messages) {
  var p = props_();
  var token = p.getProperty('LINE_CHANNEL_ACCESS_TOKEN');
  var to = p.getProperty('LINE_USER_ID');
  if (!token || !to) return false;
  try {
    var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token },
      payload: JSON.stringify({ to: to, messages: messages }),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code !== 200) Logger.log('LINE 推播失敗 ' + code + '：' + res.getContentText());
    return code === 200;
  } catch (err) {
    Logger.log('LINE 推播失敗：' + err.message);
    return false;
  }
}

function questCard_(q, url) {
  var slot = LifeEngine.SLOTS[q.slot] || { label: '任務' };
  var tiers = LifeEngine.TIERS;
  function line(tier, text) {
    return {
      type: 'box', layout: 'vertical', spacing: 'xs',
      contents: [
        { type: 'text', text: tiers[tier].label + '　+' + tiers[tier].xp + ' 經驗', size: 'xs', color: '#8A97B0' },
        { type: 'text', text: String(text), size: 'sm', color: '#E6EDF7', wrap: true }
      ]
    };
  }
  var rows = q.slot === 'makeup'
    ? [line('lazy', q.lazy)]
    : [line('normal', q.normal), line('hard', q.hard), line('lazy', q.lazy)];

  var bubble = {
    type: 'bubble',
    size: 'kilo',
    styles: { body: { backgroundColor: '#0B0F17' }, footer: { backgroundColor: '#0B0F17' } },
    body: {
      type: 'box', layout: 'vertical', spacing: 'md',
      contents: [
        { type: 'text', text: q.id + '　' + slot.label, size: 'xs', weight: 'bold', color: '#38BDF8' },
        { type: 'text', text: String(q.title), size: 'lg', weight: 'bold', color: '#FFFFFF', wrap: true },
        { type: 'separator', color: '#243049' }
      ].concat(rows)
    }
  };
  if (url && /^https:\/\//.test(url)) {
    bubble.footer = {
      type: 'box', layout: 'vertical',
      contents: [{ type: 'button', style: 'primary', color: '#0284C7', height: 'sm', action: { type: 'uri', label: '打開 LIFE OS 結算', uri: url } }]
    };
  }
  return { type: 'flex', altText: '新任務 ' + q.id + '：' + q.title, contents: bubble };
}
