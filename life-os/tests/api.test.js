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
  const files = [];
  const ai = { calls: [], reply: null, status: 200, searchStatus: 200 };
  const cache = {};
  const uuids = [];
  const net = { weather: true };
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
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
    Utilities: {
      formatDate: (d, tz, pattern) => (pattern === 'ss' ? '00' : fmt(d, tz, pattern)),
      getUuid: () => (uuids.length ? uuids.shift() : 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, str) => Array.from(require('node:crypto').createHash(alg).update(str, 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      base64Decode: (b) => Buffer.from(b, 'base64'), newBlob: (bytes, mime, name) => ({ bytes, mime, name })
    },
    UrlFetchApp: {
      fetch: (url, opt) => {
        const reply = (code, body) => ({ getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) });
        if (url.includes('api.line.me')) { pushes.push({ url, opt, body: JSON.parse(opt.payload) }); return reply(200, {}); }
        if (url.includes('open-meteo.com')) {
          if (!net.weather) throw new Error('連不上');
          return reply(200, { current: { temperature_2m: 21.4, weather_code: 61 }, daily: { weather_code: [3], temperature_2m_max: [24.1], temperature_2m_min: [17.2] } });
        }
        if (url.includes('generativelanguage.googleapis.com')) {
          const body = JSON.parse(opt.payload);
          ai.calls.push({ url, key: opt.headers['x-goog-api-key'], body });
          if (ai.status !== 200) return reply(ai.status, 'err');
          if (body.tools && ai.searchStatus !== 200) return reply(ai.searchStatus, 'search not allowed');
          const out = typeof ai.reply === 'function' ? ai.reply(body) : ai.reply;
          return reply(200, { candidates: [{ content: { parts: [{ text: typeof out === 'string' ? out : JSON.stringify(out) }] } }] });
        }
        throw new Error('沒預期的連線：' + url);
      }
    },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'link' }, Permission: { VIEW: 'view' },
      getFolderById: (id) => { if (id !== 'folder1') throw new Error('no folder'); return sandbox.DriveApp._folder; },
      createFolder: (name) => { sandbox.DriveApp._folder.name = name; return sandbox.DriveApp._folder; },
      _folder: {
        getId: () => 'folder1',
        createFile: (blob) => { const f = { id: 'file' + (files.length + 1), blob, shared: null, getId() { return this.id; }, setSharing(a, b) { this.shared = [a, b]; } }; files.push(f); return f; }
      }
    },
    Maps: {
      newGeocoder: () => ({
        setLanguage() { return this; },
        reverseGeocode: () => ({ results: [{ formatted_address: '406台灣台中市北屯區崇德路二段', address_components: [
          { long_name: '崇德路二段', types: ['route'] }, { long_name: '北屯區', types: ['administrative_area_level_3', 'political'] }, { long_name: '台中市', types: ['administrative_area_level_1'] }] }] })
      })
    },
    ScriptApp: {
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/XYZ/exec' }),
      getProjectTriggers: () => triggers.slice(), deleteTrigger(t) { triggers.splice(triggers.indexOf(t), 1); },
      newTrigger: (fn) => ({ timeBased() { return this; }, everyMinutes() { return this; }, create() { triggers.push({ getHandlerFunction: () => fn }); } })
    },
    Logger: { log() {} }
  };
  vm.createContext(sandbox);
  ['Engine.gs', 'Ai.gs', 'Code.gs'].forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script', f), 'utf8'), sandbox, { filename: f });
  });
  const KEY = 'aaaaaaaabbbbccccddddeeeeeeeeeeee';
  const get = (params) => JSON.parse(sandbox.doGet({ parameter: Object.assign({ key: KEY }, params) }).text);
  const post = (body, raw) => JSON.parse(sandbox.doPost({ parameter: {}, postData: { contents: raw || JSON.stringify(Object.assign({ key: KEY }, body)) } }).text);
  return { sandbox, sheets, props, pushes, triggers, files, ai, net, cache, clock, uuids, get, post };
}

test('還沒 setup、金鑰錯、用 GET 改資料都會被擋', () => {
  const app = boot();
  assert.match(app.get({ action: 'state' }).error, /setup/);
  app.sandbox.setup();
  assert.match(app.get({ action: 'state', key: 'x' }).error, /金鑰不對/);
  assert.match(app.get({ action: 'add_quest', title: 't', slot: 'morning' }).error, /POST/);
  assert.match(app.post({ action: 'nope' }).error, /沒有這個動作/);
});

test('setup 建好 7 張表、標題列、預設資料與定時器，重跑不會洗資料', () => {
  const app = boot();
  app.sandbox.setup();
  assert.deepStrictEqual(Object.keys(app.sheets).sort(), ['collection', 'insights', 'library', 'metrics', 'quests', 'shop', 'status']);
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
  sh.grid[1] = ['', new Date('2026-12-06T16:00:00Z'), '晚間', '重訓：照 Hevy 課表練', '照課表練完', '多加一組', '做一組暖身', '', '', '', '', '', '', '保留我'];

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

  // 捷徑在 App 打開／關閉、鬧鐘關掉時自動回報
  const key = 'aaaaaaaabbbbccccddddeeeeeeeeeeee';
  assert.strictEqual(app.post(null, JSON.stringify({ action: 'auto_event', key, type: 'app_open', app: 'IG' })).ok, true);
  const closed = app.post(null, JSON.stringify({ action: 'auto_event', key, type: 'app_close', app: 'IG' }));
  assert.strictEqual(closed.ok, true);
  assert.ok(closed.result.counted_minutes >= 0);
  assert.match(app.post(null, JSON.stringify({ action: 'auto_event', key, type: 'wake' })).result.wake_time, /^\d\d:\d\d$/);
});

const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-bytes').toString('base64');

test('現實收藏：只給照片和座標，系統自動補上雲端硬碟、天氣、地名，AI 幫忙取名分類', () => {
  const app = boot();
  app.sandbox.setup();
  app.props.GEMINI_API_KEY = 'gk';
  app.ai.reply = { name: '路邊的老榕樹', category: 'place' };

  const r = app.post({ action: 'add_collect', photo_data: PHOTO, lat: 24.17123456, lng: 120.68891234 });
  assert.strictEqual(r.ok, true, r.error);
  const e = r.result.entry;
  assert.deepStrictEqual(
    [e.id, e.photo, e.name, e.category, e.place, e.weather, e.temp_c, e.lat, e.lng, e.time],
    ['C001', 'file1', '路邊的老榕樹', 'place', '北屯區 崇德路二段', '小雨', 21.4, 24.17123, 120.68891, '12:00']);
  assert.strictEqual(r.result.xp, 5);
  assert.strictEqual(r.view.attrs.radius, 1);
  assert.strictEqual(r.ai, true);
  assert.deepStrictEqual(app.files[0].shared, ['link', 'view']);
  assert.strictEqual(app.files[0].blob.bytes.toString(), 'fake-jpeg-bytes');
  assert.strictEqual(app.props.PHOTO_FOLDER_ID, 'folder1');
  // 照片有送給 AI，但座標沒有
  const sent = app.ai.calls[0].body;
  assert.strictEqual(app.ai.calls[0].key, 'gk');
  assert.ok(sent.contents[0].parts[1].inlineData.data.length > 0);
  assert.ok(!JSON.stringify(sent).includes('24.17'));
  // 試算表裡沒有存照片本體，時間欄是文字格式
  const sh = app.sheets.collection;
  assert.ok(!JSON.stringify(sh.grid).includes('base64'));
  assert.strictEqual(sh.formats[sh.grid[0].indexOf('time') + 1], '@');

  // 自己有填名稱和分類就不問 AI；天氣查不到也照收
  app.net.weather = false;
  const r2 = app.post({ action: 'add_collect', name: '巷口阿伯', category: '人', note: '聊了他的柴犬', lat: 24.18, lng: 120.7 });
  assert.strictEqual(r2.ok, true, r2.error);
  assert.strictEqual(app.ai.calls.length, 1);
  assert.deepStrictEqual([r2.result.entry.category, r2.result.entry.weather, r2.view.attrs.link], ['people', '', 1]);

  // 每天前 3 筆有經驗值
  app.post({ action: 'add_collect', note: '第三筆' });
  const r4 = app.post({ action: 'add_collect', note: '第四筆' });
  assert.deepStrictEqual([r4.result.xp, r4.view.collection.total, r4.view.collection.rewards_left, r4.view.level.xp], [0, 4, 0, 15]);

  assert.match(app.post({ action: 'add_collect' }).error, /至少拍一張照/);
  assert.match(app.post({ action: 'add_collect', photo_data: 'data:text/html;base64,AAAA' }).error, /照片格式/);
});

test('AI 出任務：帶著天氣、最近紀錄和隨機題目牌去問，AI 壞掉就用備用題庫', () => {
  const app = boot();
  app.sandbox.setup();
  app.props.GEMINI_API_KEY = 'gk';
  app.props.GEMINI_MODEL = 'my-model';
  app.props.LINE_CHANNEL_ACCESS_TOKEN = 'tok';
  app.props.LINE_USER_ID = 'U123';
  app.ai.reply = (body) => {
    const wantEvening = body.contents[0].parts[0].text.includes('evening（晚間');
    return '```json\n' + JSON.stringify({ quests: [wantEvening
      ? { slot: 'evening', title: '去健身房報到', normal: '照課表練完', hard: '多一組', lazy: '做一組暖身', attr: 'body' }
      : { slot: 'morning', title: '去巷口看那棵老榕樹', normal: '走過去站 10 分鐘', hard: '繞公園一圈', lazy: '走到門口', attr: 'radius' }] }) + '\n```';
  };

  app.clock.now = '2026-12-07T00:10:00Z'; // 台北週一 08:10
  app.sandbox.tick();
  let s = app.get({ action: 'state' });
  assert.deepStrictEqual(s.view.today_quests.map((q) => [q.id, q.slot, q.title, q.source, q.can_reroll]),
    [['#001', 'morning', '去巷口看那棵老榕樹', 'ai', true]]);
  assert.deepStrictEqual(s.view.weather_today, { weather: '陰天', temp_max: 24.1, temp_min: 17.2 });
  assert.strictEqual(app.pushes.length, 1);
  const asked = app.ai.calls[0];
  assert.match(asked.url, /models\/my-model:generateContent/);
  const prompt = asked.body.contents[0].parts[0].text;
  assert.ok(prompt.includes('"weather":"陰天"') && prompt.includes('週一') && prompt.includes('題目牌'));
  assert.ok(app.sandbox.LifeEngine.TWISTS.some((t) => prompt.includes(t)));

  app.sandbox.tick(); // 已經有早起任務，不會再問 AI
  assert.strictEqual(app.ai.calls.length, 1);

  // 換一張：只能換一次
  app.ai.reply = { quests: [{ slot: 'morning', title: '買早餐順便曬太陽', normal: 'a', hard: 'b', lazy: 'c' }] };
  const re = app.post({ action: 'reroll_quest', id: '#001' });
  assert.deepStrictEqual([re.result.replaced, re.result.quest.id, re.result.quest.title, re.result.quest.source], ['#001', '#002', '買早餐順便曬太陽', 'ai-reroll']);
  assert.deepStrictEqual(re.view.today_quests.map((q) => [q.id, q.can_reroll]), [['#002', false]]);
  assert.match(app.post({ action: 'reroll_quest', id: '#002' }).error, /已經是換過的/);

  // 晚上 AI 壞掉 → 備用題庫（週一是重訓日）
  app.ai.status = 500;
  app.clock.now = '2026-12-07T10:40:00Z'; // 18:40
  app.sandbox.tick();
  s = app.get({ action: 'state' });
  const evening = s.view.today_quests.find((q) => q.slot === 'evening');
  assert.deepStrictEqual([evening.title, evening.source], ['重訓：照 Hevy 課表練', 'pool']);

  // AUTO_QUESTS=off 就不自動出
  const off = boot();
  off.sandbox.setup();
  off.props.GEMINI_API_KEY = 'gk';
  off.props.AUTO_QUESTS = 'off';
  off.clock.now = '2026-12-07T00:10:00Z';
  off.sandbox.tick();
  assert.strictEqual(off.get({ action: 'state' }).view.today_quests.length, 0);
  assert.strictEqual(off.ai.calls.length, 0);
  // 但可以手動叫它出；指定的時段已經有任務就不會多出別的
  const manual = off.post({ action: 'generate_quests', slots: 'morning' });
  assert.deepStrictEqual(manual.result.quests.map((q) => q.slot), ['morning']);
  assert.deepStrictEqual(off.post({ action: 'generate_quests', slots: ['morning'] }).result.quests, []);
});

test('AI 總結與建議：存進 insights；週日晚上自動寫本週總結並推 LINE；沒接 AI 會說清楚', () => {
  const app = boot();
  app.sandbox.setup();
  assert.match(app.post({ action: 'ask_ai', question: '我該怎麼早起' }).error, /GEMINI_API_KEY/);

  app.props.GEMINI_API_KEY = 'gk';
  app.props.AUTO_QUESTS = 'off';
  app.props.LINE_CHANNEL_ACCESS_TOKEN = 'tok';
  app.props.LINE_USER_ID = 'U123';
  app.post({ action: 'add_quest', slot: 'morning', title: '早起喝水' });
  app.post({ action: 'complete_quest', id: '#001', tier: 'normal', note: '今天七點就醒了' });

  app.ai.reply = { title: '先顧睡眠', text: '你這週只有一天早起成功，那天前一晚有睡滿七小時。' };
  const r = app.post({ action: 'ask_ai', question: '我該怎麼早起' });
  assert.strictEqual(r.ok, true, r.error);
  assert.deepStrictEqual([r.result.insight.id, r.result.insight.kind, r.result.insight.title], ['N001', 'advice', '先顧睡眠']);
  assert.strictEqual(r.view.insight.text, '你這週只有一天早起成功，那天前一晚有睡滿七小時。');
  const prompt = app.ai.calls[0].body.contents[0].parts[0].text;
  assert.ok(prompt.includes('我該怎麼早起') && prompt.includes('今天七點就醒了'));

  app.ai.status = 429;
  assert.match(app.post({ action: 'ask_ai' }).error, /免費額度/);
  app.ai.status = 200;
  app.ai.reply = '我不是 JSON';
  assert.match(app.post({ action: 'ask_ai' }).error, /沒有好好回答/);

  // 週日 21:00 前不寫，之後寫一次
  app.ai.reply = { title: '這週完成 1 張', text: '週總結內容' };
  app.clock.now = '2026-12-13T12:30:00Z'; // 週日 20:30
  app.sandbox.tick();
  assert.strictEqual(app.get({ action: 'state' }).state.insights.length, 1);
  app.clock.now = '2026-12-13T13:05:00Z'; // 週日 21:05
  app.sandbox.tick();
  app.sandbox.tick();
  const st = app.get({ action: 'state' }).state;
  assert.deepStrictEqual(st.insights.map((x) => x.kind), ['advice', 'weekly']);
  const text = app.pushes.filter((x) => x.body.messages[0].type === 'text');
  assert.strictEqual(text.length, 1);
  assert.match(text[0].body.messages[0].text, /這週完成 1 張/);

  // 給外部 AI（GPT、Codex）用的精簡資料
  const c = app.get({ action: 'context' });
  assert.strictEqual(c.result.weekday, '週日');
  assert.ok(Array.isArray(c.result.recent_quests) && c.result.collection_total === 0);
});

test('上網搜尋：出任務時帶 Google 搜尋；被拒絕就自動退回不搜尋，之後先不再試；AI_SEARCH=off 可關掉', () => {
  const app = boot();
  app.sandbox.setup();
  app.props.GEMINI_API_KEY = 'gk';
  app.props.AUTO_QUESTS = 'off';
  app.ai.reply = { quests: [{ slot: 'explore', title: '去逛北屯兒童公園的週末市集', normal: 'a', hard: 'b', lazy: 'c' }] };

  let r = app.post({ action: 'generate_quests', slots: ['explore'] });
  assert.strictEqual(r.result.quests[0].source, 'ai');
  let sent = app.ai.calls[0].body;
  assert.deepStrictEqual(sent.tools, [{ google_search: {} }]);
  assert.strictEqual(sent.generationConfig.responseMimeType, undefined);
  assert.ok(sent.systemInstruction.parts[0].text.includes('你可以上網搜尋'));

  // 這把金鑰不給搜尋：同一次請求自動改成不搜尋，任務照樣出得來
  const blocked = boot();
  blocked.sandbox.setup();
  blocked.props.GEMINI_API_KEY = 'gk';
  blocked.props.AUTO_QUESTS = 'off';
  blocked.ai.searchStatus = 403;
  blocked.ai.reply = { quests: [{ slot: 'explore', title: '走一條沒走過的河堤', normal: 'a', hard: 'b', lazy: 'c' }] };
  r = blocked.post({ action: 'generate_quests', slots: ['explore'] });
  assert.strictEqual(r.result.quests[0].title, '走一條沒走過的河堤');
  assert.strictEqual(blocked.ai.calls.length, 2);
  assert.ok(blocked.ai.calls[0].body.tools && !blocked.ai.calls[1].body.tools);
  assert.strictEqual(blocked.ai.calls[1].body.generationConfig.responseMimeType, 'application/json');
  blocked.post({ action: 'generate_quests', slots: ['morning'] });
  assert.ok(!blocked.ai.calls[2].body.tools, '被擋過之後先不再帶搜尋');
  assert.ok(!blocked.ai.calls[2].body.systemInstruction.parts[0].text.includes('你可以上網搜尋'));

  const off = boot();
  off.sandbox.setup();
  off.props.GEMINI_API_KEY = 'gk';
  off.props.AUTO_QUESTS = 'off';
  off.props.AI_SEARCH = 'off';
  off.ai.reply = { quests: [{ slot: 'morning', title: '早上去買豆漿', normal: 'a', hard: 'b', lazy: 'c' }] };
  off.post({ action: 'generate_quests', slots: ['morning'] });
  assert.ok(!off.ai.calls[0].body.tools);
});

test('不出太像的任務：跟以前做過的太像會退回請 AI 重出，再像就改用備用題庫', () => {
  const app = boot('2026-12-08T04:00:00Z'); // 週二 12:00
  app.sandbox.setup();
  app.props.GEMINI_API_KEY = 'gk';
  app.props.AUTO_QUESTS = 'off';
  app.props.AI_SEARCH = 'off';
  app.post({ action: 'add_quest', slot: 'morning', title: '去巷口看那棵老榕樹' });
  app.post({ action: 'complete_quest', id: '#001', tier: 'normal' });

  // 隔天 AI 第一次出了幾乎一樣的，第二次才換方向
  app.clock.now = '2026-12-09T04:00:00Z';
  let n = 0;
  app.ai.reply = (body) => {
    n += 1;
    const text = body.contents[0].parts[0].text;
    if (n === 1) return { quests: [{ slot: 'morning', title: '去巷口看老榕樹', normal: 'a', hard: 'b', lazy: 'c' }] };
    assert.ok(text.includes('被退回了') && text.includes('去巷口看老榕樹'));
    return { quests: [{ slot: 'morning', title: '到頂樓看日出方向', normal: 'a', hard: 'b', lazy: 'c' }] };
  };
  let r = app.post({ action: 'generate_quests', slots: ['morning'] });
  assert.deepStrictEqual([r.result.quests[0].title, r.result.quests[0].source, n], ['到頂樓看日出方向', 'ai', 2]);
  // 給 AI 的資料裡有「以前做過的」清單
  assert.ok(app.ai.calls[0].body.contents[0].parts[0].text.includes('"done_before":["去巷口看那棵老榕樹"]'));

  // 再隔天 AI 兩次都出很像的 → 用備用題庫
  app.clock.now = '2026-12-10T04:00:00Z';
  app.ai.reply = { quests: [{ slot: 'morning', title: '到頂樓看日出的方向', normal: 'a', hard: 'b', lazy: 'c' }] };
  r = app.post({ action: 'generate_quests', slots: ['morning'] });
  assert.strictEqual(r.result.quests[0].source, 'pool');
  assert.notStrictEqual(r.result.quests[0].title, '到頂樓看日出的方向');
});

test('長期教練：週總結會更新長期觀察筆記，之後每次都帶著它；月總結；自己可以改或清空筆記', () => {
  const app = boot('2026-12-13T13:05:00Z'); // 週日 21:05
  app.sandbox.setup();
  app.props.GEMINI_API_KEY = 'gk';
  app.props.AUTO_QUESTS = 'off';
  app.props.LINE_CHANNEL_ACCESS_TOKEN = 'tok';
  app.props.LINE_USER_ID = 'U123';

  app.ai.reply = { title: '第一週', text: '這週做了三張任務。', memory: '・早上有曬太陽的日子比較有精神\n・週三晚上最容易漏' };
  app.sandbox.tick();
  let st = app.get({ action: 'state' });
  assert.deepStrictEqual(st.state.insights.map((x) => x.kind), ['weekly', 'memory']);
  assert.strictEqual(st.view.insight.title, '第一週', '畫面上顯示的是總結，不是筆記');
  assert.ok(st.view.coach_memory.includes('週三晚上最容易漏'));

  // 之後問問題：AI 看得到自己的筆記和上次的總結，並可以多記一句
  app.ai.reply = { title: '先固定睡覺時間', text: '建議內容', remember: '他說明年想去爬合歡山' };
  const r = app.post({ action: 'ask_ai', question: '我明年想去爬合歡山，現在該怎麼準備' });
  const prompt = app.ai.calls[1].body.contents[0].parts[0].text;
  assert.ok(prompt.includes('週三晚上最容易漏') && prompt.includes('"past_reviews":[{"date":"2026-12-13","kind":"weekly","title":"第一週"'));
  assert.ok(prompt.includes('"last_30_days"'));
  assert.strictEqual(r.result.memory_updated, true);
  assert.ok(r.view.coach_memory.includes('週三晚上最容易漏') && r.view.coach_memory.includes('他說明年想去爬合歡山'));

  // 每月 1 號寫月總結（帶上個月統計），推 LINE
  app.clock.now = '2027-01-01T01:30:00Z'; // 09:30
  app.ai.reply = (body) => {
    const text = body.contents[0].parts[0].text;
    assert.ok(text.includes('上個月（2026-12）的統計') && text.includes('"from":"2026-12-01","to":"2026-12-31"'));
    return { title: '十二月', text: '月總結內容', memory: '・新的筆記' };
  };
  app.sandbox.tick();
  app.sandbox.tick();
  st = app.get({ action: 'state' });
  assert.strictEqual(st.state.insights.filter((x) => x.kind === 'monthly').length, 1);
  assert.strictEqual(st.view.coach_memory, '・新的筆記');
  assert.ok(app.pushes.some((x) => x.body.messages[0].type === 'text' && /十二月/.test(x.body.messages[0].text)));

  // 自己改寫、清空
  assert.strictEqual(app.post({ action: 'set_memory', text: '・我其實比較喜歡晚上運動' }).view.coach_memory, '・我其實比較喜歡晚上運動');
  assert.strictEqual(app.post({ action: 'set_memory', text: '' }).view.coach_memory, '');
});

test('手機登入：帳號密碼對才進得來，登入後不用金鑰；一次只記住一支手機；連錯 5 次會鎖', () => {
  const app = boot();
  app.sandbox.setup();
  const raw = (body) => app.post(null, JSON.stringify(body));

  assert.match(raw({ action: 'login', user: 'me', password: 'whatever1' }).error, /還沒設定登入帳號密碼/);
  assert.match(app.sandbox.setLogin_('me', 'short'), /至少要 8 個字/);
  assert.match(app.sandbox.setLogin_('', 'long-enough-1'), /帳號不能空白/);
  assert.match(app.sandbox.setLogin_('Me', 'correct horse 9'), /設定好了/);
  assert.ok(!JSON.stringify(app.props).includes('correct horse 9'), '後端不存密碼本身');

  assert.match(raw({ action: 'login', user: 'me', password: 'wrong-password' }).error, /帳號或密碼不對（還可以試 4 次）/);
  assert.match(raw({ action: 'login', user: 'someone', password: 'correct horse 9' }).error, /帳號或密碼不對/);

  app.uuids.push('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');
  const first = raw({ action: 'login', user: ' me ', password: 'correct horse 9', name: 'iPhone' });
  assert.strictEqual(first.ok, true);
  const token = first.result.device_token;
  assert.strictEqual(token.length, 64);
  assert.strictEqual(first.result.replaced, false);
  assert.ok(!JSON.stringify(app.props).includes(token), '後端只存通行碼的指紋');

  // 登入過的手機不用金鑰；亂猜的通行碼進不來；什麼都沒帶也進不來
  assert.strictEqual(raw({ action: 'state', device: token }).ok, true);
  assert.strictEqual(raw({ action: 'add_quest', device: token, slot: 'morning', title: '早起喝水' }).ok, true);
  assert.match(raw({ action: 'state', device: 'f'.repeat(64) }).error, /登入已經失效/);
  assert.match(raw({ action: 'state' }).error, /金鑰不對/);

  // 在另一支手機登入：原本那支失效
  app.uuids.push('33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444');
  const second = raw({ action: 'login', user: 'me', password: 'correct horse 9' });
  assert.strictEqual(second.result.replaced, true);
  assert.match(raw({ action: 'state', device: token }).error, /登入已經失效/);
  assert.strictEqual(raw({ action: 'state', device: second.result.device_token }).ok, true);

  // 手機掉了：從後台登出；改密碼也會把手機登出
  app.sandbox.logoutPhone();
  assert.match(raw({ action: 'state', device: second.result.device_token }).error, /登入已經失效/);
  const third = raw({ action: 'login', user: 'me', password: 'correct horse 9' });
  app.sandbox.setLogin_('me', 'a brand new one');
  assert.match(raw({ action: 'state', device: third.result.device_token }).error, /登入已經失效/);
  assert.match(raw({ action: 'login', user: 'me', password: 'correct horse 9' }).error, /帳號或密碼不對/);

  // 連錯 5 次：鎖住，這時連正確的密碼也要等
  for (let i = 0; i < 4; i++) raw({ action: 'login', user: 'me', password: 'guess-' + i });
  assert.match(raw({ action: 'login', user: 'me', password: 'a brand new one' }).error, /錯太多次/);
  delete app.cache.login_fails; // 過了 10 分鐘
  assert.strictEqual(raw({ action: 'login', user: 'me', password: 'a brand new one' }).ok, true);
});
