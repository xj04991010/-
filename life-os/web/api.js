/**
 * LIFE OS 前端資料層：畫面只跟這個檔案要資料，不直接碰 fetch 或 localStorage。
 *
 * 兩種模式，回傳格式完全一樣：
 *   - 試玩模式：還沒填 API 網址時，用 engine.js 在手機本機算，資料存在 localStorage
 *   - 正式模式：呼叫 Google Apps Script 的 JSON API（資料在 Google Sheets）
 *
 * 每次呼叫都回傳 Promise，內容是：
 *   成功 { ok: true,  result, view, state, ai }   ← ai：有沒有接上 AI（試玩模式一律 false）
 *   失敗 { ok: false, error: '給人看的中文原因' }   ← 不會 reject，畫面直接顯示 error 即可
 *
 * 現實收藏請用 LifeApi.collect()，它會自己處理照片壓縮、定位、天氣。
 */
var LifeApi = (function () {
  'use strict';

  var SETTINGS_KEY = 'lifeos.settings.v1';
  var DEMO_KEY = 'lifeos.demo.v1';

  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }

  /**
   * 目前的連線設定：{ url, key, device }，沒設定過就是空字串。
   * url 沒存過時用 config.js 裡寫的 API 網址；device 是這支手機登入後拿到的通行碼，有它就不需要 key。
   */
  function getSettings() {
    var s = readJson(SETTINGS_KEY) || {};
    var configured = (typeof window !== 'undefined' && window.LIFEOS_API_URL) || '';
    return { url: s.url || String(configured).trim(), key: s.key || '', device: s.device || '' };
  }

  function saveSettings(url, key, device) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      url: String(url || '').trim(), key: String(key || '').trim(), device: String(device || '').trim()
    }));
  }

  function clearSettings() {
    localStorage.removeItem(SETTINGS_KEY);
  }

  function isDemo() {
    var s = getSettings();
    return !(s.url && (s.key || s.device));
  }

  /** 這支手機是不是已經登入 */
  function isLoggedIn() {
    var s = getSettings();
    return !!(s.url && s.device);
  }

  /** 有沒有設定 API 網址（config.js 或以前存過）。沒有的話登入畫面要多一個「API 網址」欄位 */
  function hasApiUrl() {
    return !!getSettings().url;
  }

  /**
   * 用帳號密碼登入。成功後這支手機會被記住，之後不用再輸入；密碼不會存在手機裡。
   * apiUrl 可省略（用 config.js 的）。回傳 Promise：
   *   { ok: true, replaced }   登入成功（replaced：有沒有把原本登入的那支手機擠掉）
   *   { ok: false, error }     失敗，把 error 顯示給使用者
   */
  function login(user, password, apiUrl) {
    var url = String(apiUrl || getSettings().url || '').trim();
    if (!url) return Promise.resolve({ ok: false, error: '還沒設定 API 網址' });
    var name = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '手機';
    return fetch(url, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'login', user: user, password: password, name: name })
    })
      .then(function (res) { return res.json(); })
      .then(function (out) {
        if (!out || !out.ok) return { ok: false, error: (out && out.error) || '登入失敗，請再試一次' };
        saveSettings(url, '', out.result.device_token);
        return { ok: true, replaced: !!out.result.replaced };
      })
      .catch(function () {
        return { ok: false, error: '連不上伺服器，請檢查網路' };
      });
  }

  /** 登出這支手機（回到試玩模式） */
  function logout() {
    clearSettings();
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
    if (action === 'ask_ai') {
      return { ok: false, error: '試玩模式沒有接 AI。連上自己的資料並設定 GEMINI_API_KEY 之後就能用' };
    }
    var ctx = now();
    var state = loadDemo(ctx);
    try {
      var result = LifeEngine.run(state, ctx, action, payload || {});
      try {
        localStorage.setItem(DEMO_KEY, JSON.stringify(LifeEngine.publicState(state)));
      } catch (full) {
        return { ok: false, error: '試玩模式的空間滿了（照片太多）。連上自己的資料後，照片會改存到雲端硬碟' };
      }
      return { ok: true, result: result, view: LifeEngine.view(state, ctx), state: LifeEngine.publicState(state), ai: false };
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
    // 登入過的手機一律用 POST，通行碼不會出現在網址上
    if (action === 'state' && !s.device) {
      var sep = s.url.indexOf('?') >= 0 ? '&' : '?';
      request = fetch(s.url + sep + 'action=state&key=' + encodeURIComponent(s.key), { redirect: 'follow' });
    } else {
      var body = { action: action };
      if (s.device) body.device = s.device; else body.key = s.key;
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

  // ── 現實收藏：照片、定位、天氣 ──

  /** 把手機拍的照片縮小成 JPEG（長邊最多 maxSide），回傳 data URL。失敗回 null。 */
  function shrinkPhoto(file, maxSide, quality) {
    return new Promise(function (resolve) {
      if (!file) return resolve(null);
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        try { resolve(canvas.toDataURL('image/jpeg', quality)); } catch (e) { resolve(null); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  /** 問手機現在的位置。使用者不允許、或 8 秒內拿不到，就回 null（不會卡住也不會報錯）。 */
  function locate() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) return resolve(null);
      var done = false;
      function finish(v) { if (!done) { done = true; resolve(v); } }
      setTimeout(function () { finish(null); }, 8000);
      navigator.geolocation.getCurrentPosition(
        function (pos) { finish({ lat: pos.coords.latitude, lng: pos.coords.longitude }); },
        function () { finish(null); },
        { enableHighAccuracy: false, timeout: 7000, maximumAge: 120000 }
      );
    });
  }

  /** 試玩模式用：直接跟 Open-Meteo 查現在的天氣。正式模式由後端查。失敗回 null。 */
  function demoWeather(geo) {
    if (!geo) return Promise.resolve(null);
    return fetch('https://api.open-meteo.com/v1/forecast?latitude=' + geo.lat + '&longitude=' + geo.lng +
      '&current=temperature_2m,weather_code&timezone=Asia%2FTaipei')
      .then(function (r) { return r.json(); })
      .then(function (d) { return { weather: LifeEngine.weatherLabel(d.current.weather_code), temp_c: d.current.temperature_2m }; })
      .catch(function () { return null; });
  }

  /**
   * 收一筆現實收藏。使用者只要拍照（或寫一句話），其餘自動處理：
   *   input = { file?, note?, category?, name?, quest_id? }   ← file 是 <input type="file"> 拿到的照片
   * 會自動：縮小照片 → 問定位 → 帶上時間 → 補天氣與地名（正式模式還會請 AI 幫照片取名、分類）
   * 回傳跟 call() 一樣，result = { entry, xp, attr, level_up, total, rewards_left }
   */
  function collect(input) {
    input = input || {};
    var demo = isDemo();
    return Promise.all([
      shrinkPhoto(input.file, demo ? 720 : 1440, demo ? 0.7 : 0.82),
      locate()
    ]).then(function (got) {
      var photo = got[0];
      var geo = got[1];
      if (input.file && !photo) return { ok: false, error: '這張照片讀不出來，請重拍一張' };
      var payload = {
        note: input.note || '', category: input.category || '', name: input.name || '', quest_id: input.quest_id || ''
      };
      if (geo) { payload.lat = geo.lat; payload.lng = geo.lng; }
      if (!demo) {
        if (photo) payload.photo_data = photo;
        return callRemote('add_collect', payload);
      }
      if (photo) payload.photo = photo;
      return demoWeather(geo).then(function (w) {
        if (w) { payload.weather = w.weather; payload.temp_c = w.temp_c; }
        return callDemo('add_collect', payload);
      });
    });
  }

  /** 收藏的照片網址，可直接放進 <img src>。沒照片回空字串。width 是想要的寬度（像素）。 */
  function photoUrl(entry, width) {
    var photo = entry && entry.photo ? String(entry.photo) : '';
    if (!photo) return '';
    if (photo.indexOf('data:') === 0 || photo.indexOf('http') === 0) return photo;
    return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(photo) + '&sz=w' + (width || 800);
  }

  /** 在 Google 地圖打開這筆收藏的位置。沒座標回空字串。 */
  function mapUrl(entry) {
    if (!entry || entry.lat === '' || entry.lng === '' || entry.lat == null || entry.lng == null) return '';
    return 'https://www.google.com/maps?q=' + entry.lat + ',' + entry.lng;
  }

  /**
   * 執行一個動作。action 與 payload 跟後端 API 完全相同：
   *   state / add_quest / complete_quest / log_metrics / import_hevy_csv /
   *   add_method / add_reward / redeem_reward / set_week /
   *   generate_quests / reroll_quest / ask_ai
   * （現實收藏請用 collect()，不要直接呼叫 add_collect）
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
    isLoggedIn: isLoggedIn,
    hasApiUrl: hasApiUrl,
    login: login,
    logout: logout,
    resetDemo: resetDemo,
    now: now,
    load: function () { return call('state'); },
    call: call,
    collect: collect,
    photoUrl: photoUrl,
    mapUrl: mapUrl
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LifeApi;
