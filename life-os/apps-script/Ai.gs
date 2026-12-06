/**
 * LIFE OS — 需要連到外面的功能：AI（Gemini）、天氣、地名、照片存雲端硬碟
 *
 * 這些都是「加分」功能：任何一個連不上，核心的任務系統照常運作
 * （AI 沒回應就從備用題庫出任務；查不到天氣或地名就留空）。
 *
 * AI 有三個工作：出每天的任務（可上網搜尋真實地點與活動）、當長期教練寫週／月總結與建議、幫收藏的照片取名。
 * 教練的「長期記憶」是 insights 表裡 kind=memory 的那幾列：每次寫總結時它會改寫一份新的觀察筆記，之後每次都會讀到。
 *
 * 隱私提醒：填了 GEMINI_API_KEY 之後，任務紀錄、心得、收藏的文字和你拍的照片會送到 Google 的 Gemini 服務處理。
 * 座標不會送給 AI，只會拿去查天氣（Open-Meteo）和地名（Google 地圖）。
 */

// ───────────────────────── AI（Gemini）─────────────────────────

function aiEnabled_() {
  return !!props_().getProperty('GEMINI_API_KEY');
}

/** 能不能讓 AI 上網搜尋。AI_SEARCH=off 可以關掉；搜尋被拒絕過的話，6 小時內先不再試。 */
function searchAllowed_() {
  if (props_().getProperty('AI_SEARCH') === 'off') return false;
  return !CacheService.getScriptCache().get('ai_search_blocked');
}

/**
 * 問 AI 一次，回傳它回的文字。
 *   image  可省略：{ mime, base64 }
 *   opts   可省略：{ search: true } 讓 AI 用 Google 搜尋找真實、最新的資料
 * 帶搜尋的請求如果被拒絕（例如這個金鑰的方案不含搜尋），會自動改成不搜尋再問一次。
 */
function gemini_(system, user, image, opts) {
  var p = props_();
  var model = p.getProperty('GEMINI_MODEL') || 'gemini-flash-latest';
  var parts = [{ text: user }];
  if (image) parts.push({ inlineData: { mimeType: image.mime, data: image.base64 } });
  var useSearch = !!(opts && opts.search);

  function ask(withSearch) {
    var body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: parts }],
      generationConfig: { temperature: 1 }
    };
    // 搜尋和「強制 JSON 格式」不一定能同時用，所以搜尋時改靠題目要求它只回 JSON
    if (withSearch) body.tools = [{ google_search: {} }];
    else body.generationConfig.responseMimeType = 'application/json';
    return UrlFetchApp.fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': p.getProperty('GEMINI_API_KEY') },
        payload: JSON.stringify(body),
        muteHttpExceptions: true
      });
  }

  var res = ask(useSearch);
  if (useSearch && res.getResponseCode() !== 200) {
    Logger.log('帶搜尋的請求被拒絕（' + res.getResponseCode() + '），改成不搜尋：' + res.getContentText().slice(0, 300));
    CacheService.getScriptCache().put('ai_search_blocked', '1', 21600);
    res = ask(false);
  }
  var code = res.getResponseCode();
  if (code === 429) throw userError_('AI 今天的免費額度用完了，晚點再試');
  if (code !== 200) {
    Logger.log('Gemini ' + code + '：' + res.getContentText().slice(0, 500));
    throw userError_('AI 沒回應（代碼 ' + code + '），請確認 GEMINI_API_KEY 和 GEMINI_MODEL');
  }
  var data = JSON.parse(res.getContentText());
  var out = '';
  try {
    data.candidates[0].content.parts.forEach(function (x) { if (x.text) out += x.text; });
  } catch (err) {
    throw userError_('AI 這次沒有回內容，請再試一次');
  }
  return out;
}

/**
 * 請 AI 為指定時段出任務草稿。
 * 出完會檢查有沒有跟以前做過的太像；太像的退回去請它重出一次（還是太像就交給備用題庫）。
 * 任何失敗都回空陣列，外層會改用備用題庫。
 */
function aiQuestDrafts_(state, ctx, slots) {
  if (!aiEnabled_() || !slots || !slots.length) return [];
  try {
    var search = searchAllowed_();
    var twist = LifeEngine.pickTwist();
    var prompt = LifeEngine.questPrompt(state, ctx, slots, twist, { search: search });
    var reply = LifeEngine.parseAiJson(gemini_(prompt.system, prompt.user, null, { search: search }));
    var drafts = (reply && reply.quests && reply.quests.length) ? reply.quests : [];

    var tooSimilar = LifeEngine.similarDrafts(state, ctx, drafts);
    if (tooSimilar.length) {
      var redo = tooSimilar.map(function (x) { return x.slot; });
      var again = LifeEngine.questPrompt(state, ctx, redo, LifeEngine.pickTwist(), {
        search: searchAllowed_(), avoid: tooSimilar.map(function (x) { return x.title; })
      });
      var reply2 = LifeEngine.parseAiJson(gemini_(again.system, again.user, null, { search: searchAllowed_() }));
      var better = (reply2 && reply2.quests) || [];
      drafts = drafts.filter(function (d) { return redo.indexOf(String(d.slot)) < 0; }).concat(better);
    }
    return drafts;
  } catch (err) {
    Logger.log('AI 出任務失敗，改用備用題庫：' + err.message);
    return [];
  }
}

/** 請 AI 寫總結或建議，回傳 { kind, title, text, memory, remember }（後兩個是它要長期記住的事） */
function aiReview_(state, ctx, kind, question) {
  var prompt = LifeEngine.reviewPrompt(state, ctx, kind, question);
  var reply = LifeEngine.parseAiJson(gemini_(prompt.system, prompt.user));
  if (!reply || !reply.text) throw userError_('AI 這次沒有好好回答，請再試一次');
  return { kind: kind, title: reply.title, text: reply.text, memory: reply.memory, remember: reply.remember };
}

/** 週日晚上 9 點後，這週還沒有總結就寫一篇。回傳新寫的那篇（沒寫就回 null）。 */
function weeklyReview_(state, ctx) {
  if (!aiEnabled_()) return null;
  if (LifeEngine.util.dayOfWeek(ctx.today) !== 0 || ctx.time < '21:00') return null;
  var monday = LifeEngine.util.mondayOf(ctx.today);
  var done = state.insights.some(function (x) { return x.kind === 'weekly' && x.date >= monday; });
  if (done) return null;
  try {
    return LifeEngine.run(state, ctx, 'add_insight', aiReview_(state, ctx, 'weekly')).insight;
  } catch (err) {
    Logger.log('本週總結失敗：' + err.message);
    return null;
  }
}

/** 每月 1 號早上 9 點後，寫上個月的月總結。回傳新寫的那篇（沒寫就回 null）。 */
function monthlyReview_(state, ctx) {
  if (!aiEnabled_()) return null;
  if (ctx.today.slice(8) !== '01' || ctx.time < '09:00') return null;
  var done = state.insights.some(function (x) { return x.kind === 'monthly' && x.date >= ctx.today; });
  if (done) return null;
  try {
    return LifeEngine.run(state, ctx, 'add_insight', aiReview_(state, ctx, 'monthly')).insight;
  } catch (err) {
    Logger.log('月總結失敗：' + err.message);
    return null;
  }
}

// ───────────────────────── 天氣與地名 ─────────────────────────

/** 查某個位置現在與今天的天氣（Open-Meteo，免費、不用金鑰）。失敗回 null。 */
function weather_(lat, lng) {
  try {
    var res = UrlFetchApp.fetch(
      'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lng +
      '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min' +
      '&timezone=Asia%2FTaipei&forecast_days=1', { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return null;
    var d = JSON.parse(res.getContentText());
    return {
      now: { weather: LifeEngine.weatherLabel(d.current.weather_code), temp_c: d.current.temperature_2m },
      day: {
        weather: LifeEngine.weatherLabel(d.daily.weather_code[0]),
        temp_max: d.daily.temperature_2m_max[0],
        temp_min: d.daily.temperature_2m_min[0]
      }
    };
  } catch (err) {
    Logger.log('查天氣失敗：' + err.message);
    return null;
  }
}

/** 每天記一次今天的天氣（位置用 HOME_LAT / HOME_LNG，預設台中北屯） */
function logDailyWeather_(state, ctx) {
  var has = state.metrics.some(function (m) { return m.date === ctx.today && String(m.weather || '') !== ''; });
  if (has) return;
  var p = props_();
  var w = weather_(p.getProperty('HOME_LAT') || '24.182', p.getProperty('HOME_LNG') || '120.706');
  if (!w || !w.day.weather) return;
  LifeEngine.run(state, ctx, 'log_metrics', { weather: w.day.weather, temp_max: w.day.temp_max, temp_min: w.day.temp_min });
}

/** 座標轉成簡短地名，例如「北屯區 崇德路二段」。查不到回空字串。 */
function placeName_(lat, lng) {
  try {
    var res = Maps.newGeocoder().setLanguage('zh-TW').reverseGeocode(lat, lng);
    if (!res || !res.results || !res.results.length) return '';
    var district = '';
    var road = '';
    var poi = '';
    res.results[0].address_components.forEach(function (c) {
      var t = c.types || [];
      if (!poi && (t.indexOf('point_of_interest') >= 0 || t.indexOf('park') >= 0 || t.indexOf('establishment') >= 0)) poi = c.long_name;
      if (!road && t.indexOf('route') >= 0) road = c.long_name;
      if (!district && (t.indexOf('administrative_area_level_3') >= 0 || t.indexOf('administrative_area_level_2') >= 0 || t.indexOf('locality') >= 0)) district = c.long_name;
    });
    var name = [district, poi || road].filter(function (x) { return x; }).join(' ');
    return name || String(res.results[0].formatted_address || '').slice(0, 40);
  } catch (err) {
    Logger.log('查地名失敗：' + err.message);
    return '';
  }
}

// ───────────────────────── 現實收藏：照片與自動補資料 ─────────────────────────

function photoFolder_() {
  var p = props_();
  var id = p.getProperty('PHOTO_FOLDER_ID');
  if (id) {
    try {
      return DriveApp.getFolderById(id);
    } catch (err) {
      // 資料夾被刪掉了，重新建一個
    }
  }
  var folder = DriveApp.createFolder('LIFE OS 照片');
  p.setProperty('PHOTO_FOLDER_ID', folder.getId());
  return folder;
}

/** 把照片存進雲端硬碟的「LIFE OS 照片」資料夾，回傳檔案 ID */
function savePhoto_(image) {
  var ext = image.mime.split('/')[1].replace('jpeg', 'jpg');
  var name = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '.' + ext;
  var file = photoFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(image.base64), image.mime, name));
  try {
    // 設成「知道連結的人可以看」，手機 App 才顯示得出來。連結很長、猜不到，只有拿得到你資料的人看得到。
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    Logger.log('照片存好了，但沒辦法設定分享：' + err.message);
  }
  return file.getId();
}

/**
 * 收藏送進來時，使用者只給了照片、座標、頂多一句話。這裡把其他資料補齊：
 * 照片存雲端硬碟 → 查當下天氣 → 查地名 → 請 AI 看照片取名與分類。
 */
function prepareCollect_(p) {
  var image = null;
  if (p.photo_data) {
    var m = String(p.photo_data).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+\/=]+)$/);
    delete p.photo_data;
    if (!m) throw userError_('照片格式看不懂，請重拍一張');
    if (m[2].length > 6000000) throw userError_('照片太大了，請重拍一張');
    image = { mime: m[1], base64: m[2] };
    try {
      p.photo = savePhoto_(image);
    } catch (err) {
      throw userError_('照片存不進雲端硬碟：' + err.message);
    }
  }

  var lat = Number(p.lat);
  var lng = Number(p.lng);
  if (p.lat !== undefined && p.lat !== '' && isFinite(lat) && isFinite(lng)) {
    if (!p.weather) {
      var w = weather_(lat, lng);
      if (w) {
        p.weather = w.now.weather;
        p.temp_c = w.now.temp_c;
      }
    }
    if (!p.place) p.place = placeName_(lat, lng);
  }

  if (image && aiEnabled_() && (!p.name || !p.category)) {
    try {
      var prompt = LifeEngine.labelPrompt({ place: p.place, note: p.note });
      var label = LifeEngine.parseAiJson(gemini_(prompt.system, prompt.user, image));
      if (label) {
        if (!p.name && label.name) p.name = label.name;
        if (!p.category && label.category) p.category = label.category;
      }
    } catch (err) {
      Logger.log('AI 取名失敗：' + err.message);
    }
  }
  if (!p.name && p.place) p.name = p.place;
}
