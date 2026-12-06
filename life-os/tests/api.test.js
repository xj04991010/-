// 用假的 Google 服務把 Code.gs + Engine.gs 整個跑一遍，確認 API 與試算表讀寫沒壞
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fakeSheet(name) {
  const sh = {
    name, grid: [], formats: {}, frozen: 0, maxRows: 5, maxCols: 3,
    getLastRow() { let n = 0; this.grid.forEach((r, i) => { if (r.some((v) => v !== '')) n = i + 1; }); return n; },
    getLastColumn() { let n = 0; this.grid.forEach((r) => r.forEach((v, i) => { if (v !== '' && i + 1 > n) n = i + 1; })); return n; },
    getMaxRows() { return this.maxRows; },
    getMaxColumns() { return this.maxCols; },
    insertRowsAfter(_, n) { this.maxRows += n; },
    insertColumnsAfter(_, n) { this.maxCols += n; },
    setFrozenRows(n) { this.frozen = n; },
    getDataRange() { return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); },
    getRange(r, c, nr, nc) {
      if (r + nr - 1 > sh.maxRows || c + nc - 1 > sh.maxCols) throw new Error('範圍超出工作表大小：' + name);
      const cell = (i, j) => (sh.grid[r - 1 + i] && sh.grid[r - 1 + i][c - 1 + j] !== undefined ? sh.grid[r - 1 + i][c - 1 + j] : '');
      const each = (fn) => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) fn(i, j); };
      const put = (i, j, v) => {
        while (sh.grid.length < r + i) sh.grid.push([]);
        const row = sh.grid[r - 1 + i];
        while (row.length < c + j) row.push('');
        row[c - 1 + j] = v;
      };
      return {
        getValues() { const out = []; for (let i = 0; i < nr; i++) { out.push([]); for (let j = 0; j < nc; j++) out[i].push(cell(i, j)); } return out; },
        setValues(vals) { assert.strictEqual(vals.length, nr); each((i, j) => { assert.strictEqual(vals[i].length, nc); put(i, j, vals[i][j]); }); },
        clearContent() { each((i, j) => put(i, j, '')); },
        setNumberFormat(f) { for (let j = 0; j < nc; j++) sh.formats[c + j] = f; }
      };
    }
  };
  return sh;
}

function boot(now) {
  const sheets = {};
  const props = {};
  const pushes = [];
  const triggers = [];
  const clock = { now: now || '2026-12-07T04:00:00Z' }; // 台北 12:00，週一
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = fakeSheet(n)),
    getSpreadsheetTimeZone: () => 'Asia/Taipei'
  };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.now); }
  }
  const fmt = (d, tz, pattern) => {
    const p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach((x) => { p[x.type] = x.value; });
    return pattern === 'HH:mm' ? `${p.hour}:${p.minute}` : `${p.year}-${p.month}-${p.day}`;
  };
  const sandbox = {
    Date: FakeDate, JSON, Math, Object, String, Number, Array, Error, isFinite, parseInt, isNaN,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, getUi: () => ({ alert() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
    Utilities: { formatDate: fmt, getUuid: () => 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' },
    UrlFetchApp: { fetch: (url, opt) => { pushes.push({ url, opt, body: JSON.parse(opt.payload) }); return { getResponseCode: () => 200, getContentText: () => '{}' }; } },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(), deleteTrigger(t) { triggers.splice(triggers.indexOf(t), 1); },
      newTrigger: (fn) => ({ timeBased() { return this; }, everyMinutes() { return this; }, create() { triggers.push({ getHandlerFunction: () => fn }); } })
    },
    Logger: { log() {} }
  };
  vm.createContext(sandbox);
  ['Engine.gs', 'Code.gs'].forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script', f), 'utf8'), sandbox, { filename: f });
  });
  const KEY = 'aaaaaaaabbbbccccddddeeeeeeeeeeee';
  const get = (params) => JSON.parse(sandbox.doGet({ parameter: Object.assign({ key: KEY }, params) }).text);
  const post = (body, raw) => JSON.parse(sandbox.doPost({ parameter: {}, postData: { contents: raw || JSON.stringify(Object.assign({ key: KEY }, body)) } }).text);
  return { sandbox, sheets, props, pushes, triggers, clock, get, post };
}

test('還沒 setup、金鑰錯、用 GET 改資料都會被擋', () => {
  const app = boot();
  assert.match(app.get({ action: 'state' }).error, /setup/);
  app.sandbox.setup();
  assert.match(app.get({ action: 'state', key: 'x' }).error, /金鑰不對/);
  assert.match(app.get({ action: 'add_quest', title: 't', slot: 'morning' }).error, /POST/);
  assert.match(app.post({ action: 'nope' }).error, /沒有這個動作/);
});

test('setup 建好 5 張表、標題列、預設資料與定時器，重跑不會洗資料', () => {
  const app = boot();
  app.sandbox.setup();
  assert.deepStrictEqual(Object.keys(app.sheets).sort(), ['library', 'metrics', 'quests', 'shop', 'status']);
  assert.deepStrictEqual(app.sheets.quests.grid[0].slice(0, 11),
    ['id', 'date', 'slot', 'title', 'normal', 'hard', 'lazy', 'status', 'chosen_tier', 'user_note', 'xp_awarded']);
  assert.strictEqual(app.sheets.status.grid[1][app.sheets.status.grid[0].indexOf('title')], '脫網新手');
  assert.strictEqual(app.sheets.quests.formats[2], '@');
  assert.strictEqual(app.triggers.length, 1);
  app.post({ action: 'add_quest', slot: 'morning', title: '早起喝水' });
  app.sandbox.setup();
  assert.strictEqual(app.get({ action: 'state' }).state.quests.length, 1);
  assert.strictEqual(app.triggers.length, 1, '定時器不會越裝越多');
});

test('完整流程：開任務 → LINE 推播 → 結算 → 記數據 → 兌換，資料都寫回試算表', () => {
  const app = boot();
  app.sandbox.setup();
  app.props.LINE_CHANNEL_ACCESS_TOKEN = 'tok';
  app.props.LINE_USER_ID = 'U123';
  app.props.WEB_APP_URL = 'https://life-os.example.com/';

  const added = app.post({ action: 'add_quest', slot: 'morning', title: '早起喝水曬太陽', normal: '曬 10 分鐘', hard: '出門走 15 分鐘', lazy: '窗邊站 3 分鐘' });
  assert.strictEqual(added.ok, true);
  assert.strictEqual(added.result.quest.id, '#001');
  assert.strictEqual(app.pushes.length, 1);
  const msg = app.pushes[0].body.messages[0];
  assert.strictEqual(app.pushes[0].body.to, 'U123');
  assert.strictEqual(app.pushes[0].opt.headers.Authorization, 'Bearer tok');
  assert.match(msg.altText, /#001/);
  assert.strictEqual(msg.contents.footer.contents[0].action.uri, 'https://life-os.example.com/');

  // 明天的任務不會現在推
  app.post({ action: 'add_quest', date: '2026-12-08', slot: 'evening', title: '重訓' });
  assert.strictEqual(app.pushes.length, 1);

  const done = app.post({ action: 'complete_quest', id: '#001', tier: 'hard', note: '今天有出門', compact: true });
  assert.strictEqual(done.result.xp, 20);
  assert.strictEqual(done.view.coins, 20);
  assert.strictEqual(done.state, undefined);

  app.post({ action: 'log_metrics', steps: 9000, sleep_hours: 7.2, workout_minutes: 60 });
  app.post({ action: 'add_reward', item: '手搖飲', cost: 20 });
  const redeemed = app.post({ action: 'redeem_reward', id: 'R03' });
  assert.strictEqual(redeemed.result.coins_left, 0);

  // 重新從「試算表」讀出來，內容要一致
  const s = app.get({ action: 'state' });
  assert.strictEqual(s.state.status.xp, 20);
  assert.strictEqual(s.state.quests[0].user_note, '今天有出門');
  assert.strictEqual(s.state.quests[0].status, 'done');
  assert.strictEqual(s.state.metrics[0].steps, 9000);
  assert.strictEqual(s.state.shop[2].redeemed_count, 1);
  assert.strictEqual(s.view.health.steps, 9000);
  const qh = app.sheets.quests.grid[0];
  assert.strictEqual(app.sheets.quests.grid[1][qh.indexOf('chosen_tier')], 'hard');
});

test('Gemini 直接寫進表的任務：定時檢查會補編號並推 LINE；半夜不吵', () => {
  const app = boot();
  app.sandbox.setup();
  app.props.LINE_CHANNEL_ACCESS_TOKEN = 'tok';
  app.props.LINE_USER_ID = 'U123';
  const sh = app.sheets.quests;
  // 模擬 Gemini 用試算表的日期格式寫入，而且自己多加了一欄
  sh.maxRows = 50; sh.maxCols = 20;
  sh.grid[0].push('my_extra');
  sh.grid[1] = ['', new Date('2026-12-06T16:00:00Z'), '晚間', '重訓：照 Hevy 課表練', '照課表練完', '多加一組', '做一組暖身', '', '', '', '', '', '保留我'];

  app.clock.now = '2026-12-06T20:00:00Z'; // 台北 04:00
  app.sandbox.tick();
  assert.strictEqual(app.pushes.length, 0);
  assert.strictEqual(sh.grid[1][0], '');

  app.clock.now = '2026-12-07T10:35:00Z'; // 台北 18:35
  app.sandbox.tick();
  assert.strictEqual(sh.grid[1][0], '#001');
  assert.strictEqual(sh.grid[1][1], '2026-12-07');
  assert.strictEqual(sh.grid[1][2], 'evening');
  assert.strictEqual(sh.grid[1][sh.grid[0].indexOf('my_extra')], '保留我');
  assert.strictEqual(app.pushes.length, 1);
  app.sandbox.tick();
  assert.strictEqual(app.pushes.length, 1, '同一張不會推第二次');
});

test('iPhone 捷徑那種純 JSON POST、以及壞掉的內容', () => {
  const app = boot();
  app.sandbox.setup();
  const r = app.post(null, JSON.stringify({ action: 'log_metrics', key: 'aaaaaaaabbbbccccddddeeeeeeeeeeee', date: '2026-12-07', steps: '7,654', sleep_hours: '6.8' }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.result.row.steps, 7654);
  assert.match(app.post(null, 'not json').error, /金鑰不對/);
});
