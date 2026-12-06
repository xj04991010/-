/**
 * LIFE OS 前端資料層：畫面只跟這個檔案要資料，不直接碰 fetch 或 localStorage。
 *
 * 兩種模式，回傳格式完全一樣：
 *   - 試玩模式：還沒填 API 網址時，用 engine.js 在手機本機算，資料存在 localStorage
 *   - 正式模式：呼叫 Google Apps Script 的 JSON API（資料在 Google Sheets）
 *
 * 每次呼叫都回傳 Promise，內容是：
 *   成功 { ok: true,  result, view, state }
 *   失敗 { ok: false, error: '給人看的中文原因' }   ← 不會 reject，畫面直接顯示 error 即可
 */
var LifeApi = (function () {
  'use strict';

  var SETTINGS_KEY = 'lifeos.settings.v1';
  var DEMO_KEY = 'lifeos.demo.v1';

  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }

  /** 目前的連線設定：{ url, key }，沒設定過就是空字串 */
  function getSettings() {
    var s = readJson(SETTINGS_KEY) || {};
    return { url: s.url || '', key: s.key || '' };
  }

  function saveSettings(url, key) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ url: String(url || '').trim(), key: String(key || '').trim() }));
  }

  function clearSettings() {
    localStorage.removeItem(SETTINGS_KEY);
  }

  function isDemo() {
    var s = getSettings();
    return !(s.url && s.key);
  }

  /**
   * 支援用網址一次帶入設定：https://你的網址/?api=<Apps Script 網址>&key=<API_KEY>
   * 存好之後會把網址上的金鑰清掉。回傳 true 代表有吃到設定。
   */
  function importSettingsFromUrl() {
    var q = new URLSearchParams(location.search);
    var url = q.get('api');
    var key = q.get('key');
    if (!url || !key) return false;
    saveSettings(url, key);
    q.delete('api');
    q.delete('key');
    var rest = q.toString();
    history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    return true;
  }

  /** 一律用台北時間算「今天」與「現在幾點」 */
  function now() {
    var parts = {};
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
    return { today: parts.year + '-' + parts.month + '-' + parts.day, time: parts.hour + ':' + parts.minute };
  }

  // ── 試玩模式 ──

  function loadDemo(ctx) {
    var saved = readJson(DEMO_KEY);
    if (saved && saved.status && saved.quests) return saved;
    return LifeEngine.createDemoState(ctx);
  }

  function callDemo(action, payload) {
    var ctx = now();
    var state = loadDemo(ctx);
    try {
      var result = LifeEngine.run(state, ctx, action, payload || {});
      localStorage.setItem(DEMO_KEY, JSON.stringify(LifeEngine.publicState(state)));
      return { ok: true, result: result, view: LifeEngine.view(state, ctx), state: LifeEngine.publicState(state) };
    } catch (e) {
      if (e && e.userFacing) return { ok: false, error: e.message };
      return { ok: false, error: '系統出錯：' + (e && e.message) };
    }
  }

  /** 把試玩資料重置回一開始的範例 */
  function resetDemo() {
    localStorage.removeItem(DEMO_KEY);
  }

  // ── 正式模式 ──

  function callRemote(action, payload) {
    var s = getSettings();
    var request;
    if (action === 'state') {
      var sep = s.url.indexOf('?') >= 0 ? '&' : '?';
      request = fetch(s.url + sep + 'action=state&key=' + encodeURIComponent(s.key), { redirect: 'follow' });
    } else {
      var body = { action: action, key: s.key };
      Object.keys(payload || {}).forEach(function (k) { body[k] = payload[k]; });
      // 用 text/plain 送，瀏覽器才不會先發預檢請求（Apps Script 不回應預檢）
      request = fetch(s.url, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body)
      });
    }
    return request
      .then(function (res) { return res.text(); })
      .then(function (txt) {
        try { return JSON.parse(txt); } catch (e) {
          return { ok: false, error: '伺服器回的不是資料，請確認 API 網址是「網頁應用程式」的 /exec 網址' };
        }
      })
      .catch(function () {
        return { ok: false, error: '連不上伺服器，請檢查網路或 API 網址' };
      });
  }

  /**
   * 執行一個動作。action 與 payload 跟後端 API 完全相同：
   *   state / add_quest / complete_quest / log_metrics / import_hevy_csv /
   *   add_method / add_reward / redeem_reward / set_week
   */
  function call(action, payload) {
    if (isDemo()) return Promise.resolve(callDemo(action, payload));
    return callRemote(action, payload);
  }

  return {
    getSettings: getSettings,
    saveSettings: saveSettings,
    clearSettings: clearSettings,
    importSettingsFromUrl: importSettingsFromUrl,
    isDemo: isDemo,
    resetDemo: resetDemo,
    now: now,
    load: function () { return call('state'); },
    call: call
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LifeApi;
