# LIFE OS 前端製作說明（交給 Codex CLI）

請依這份說明，在 `life-os/web/` 做出 LIFE OS 的手機 Web App 畫面。
先讀 `AGENTS.md`（工作守則），再讀 `web/api.js`、`web/engine.js` 裡的 `view()`，然後動工。

## 1. 要交付的檔案

全部放在 `web/`，純靜態、不用框架、不用打包、不連外部 CDN。

| 檔案 | 內容 |
|---|---|
| `index.html` | 單頁結構，依序載入 `config.js`、`icons.js`、`engine.js`、`api.js`、`charts.js`、`app.js` |
| `styles.css` | 全部樣式 |
| `app.js` | 畫面邏輯（渲染、互動、動畫）。圖表不要自己畫，用 `LifeCharts` |
| `manifest.webmanifest` | PWA 設定：`display: standalone`、背景與主題色 `#C9EEFF`、名稱「LIFE OS」 |
| `sw.js` | Service worker：快取同網域的頁面檔案，可離線打開；**不要**攔截或快取跨網域請求（API） |
| `icons/icon-192.png`、`icon-512.png`、`apple-touch-icon.png`（180）、`icon.svg` | 桌面圖示：天空藍底、吉祥物小屯的臉（可從 `charts.js` 的 `drawBuddy` 形狀照畫） |

已經存在、**不要改**：`engine.js`、`api.js`、`icons.js`、`charts.js`、`config.js`（部署時才填 API 網址）。

## 2. 資料怎麼拿

畫面只透過 `LifeApi`（`web/api.js`）拿資料，不直接用 `fetch` 或 `localStorage`。

```js
LifeApi.importSettingsFromUrl();          // 開頁時先呼叫一次（?api=...&key=... 帶入設定，只給開發測試用）
const out = await LifeApi.login(帳號, 密碼);   // 登入。{ ok:true, replaced } 或 { ok:false, error }。成功後這支手機被記住，直接 load()
const res = await LifeApi.load();         // 讀全部資料
const res = await LifeApi.call(action, payload);   // 執行動作
const res = await LifeApi.collect({ file, note });  // 收一筆現實收藏（見 3.5）
// res 一律是 { ok:true, result, view, state, ai } 或 { ok:false, error:'中文原因' }，不會 reject
```

- `res.view`：畫面要用的整理結果（等級、進度、今日任務…），**直接拿來畫，不要自己重算規則**。
- `res.state`：7 張表的原始內容 `{ status, quests, metrics, library, shop, collection, insights }`，圖表、圖鑑、方法庫、商店用這個。
- `res.ai`：有沒有接上 AI。false 時「問 AI」相關的入口顯示成停用並說明「連上自己的資料並設定 AI 金鑰後可用」。
- 每次動作成功後，用回傳的 `view`／`state` 整個重畫，不用再多打一次 `load()`。
- `LifeApi.isDemo()` 為 true 時是試玩模式（沒填 API 設定，資料在手機本機，內建一份範例資料）。
  畫面頂端要有一條不擋操作的小提示：「試玩模式：資料只存在這支手機」＋「連上我的資料」按鈕（開設定）。

### `view` 欄位

```js
{
  today: '2026-12-06', time: '20:15',
  level: { lv: 2, title: '台中拓荒者', xp: 180, floor: 100, next_xp: 250, next_title: '破圈行者', to_next: 70, pct: 53 },
        // 滿級時 next_xp 為 null、pct 為 100
  coins: 135,
  coins_pending: 0,        // 被補考鎖住、還沒入帳的系統幣
  streak: 4,               // 連勝天數
  streak_hold: 0,          // 大於 0 代表昨天漏了一天，這麼多天的連勝保留中，今天清掉補考就接回去
  crit: true,              // 連勝 ≥ 3 天，經驗值 2 倍中
  crit_at: 3,
  warmup: false,           // 連漏 3 天 → 暖身模式
  miss_streak: 0,
  makeup_open: false,      // 今天有補考還沒清
  main_quest: '這週去 2 個沒去過的北屯地點',   // 可能是空字串
  boss: { title: '四大 App 壓到 20 小時以下', target: 20, baseline: 31, current: 24.5,
          logged: true, auto: false, projected: 24.5, hp_pct: 41, defeated: false, over: 4.5 },   // 沒設定週 Boss 時是 null。
          // auto 是 true 代表數字是手機自動累計的「這週到目前用了多少」，projected 是照這個速度整週會用多少；血量已經用 projected 算好
  attrs: { body: 14, radius: 9, link: 6, order: 17, craft: 5 },   // 體魄／半徑／連結／秩序／本事
  purpose: '工作和生活要平衡；工作以外，幫自己累積可以隨時帶走、用得上的能力；把生活過好。',   // 初衷
  skills: ['英文口說', '攝影'],   // 想累積的能力（最多 5 項），沒填是空陣列
  week: { start: '2026-11-30', done: 7, workouts: 2, workout_target: 3 },
  health: { steps: 6234, sleep_hours: 6.9, step_goal: 8000, sleep_goal: 7 },   // 沒資料時 steps / sleep_hours 是 null
  bedsheet: { last: '2026-11-14', days: 22, state: 'overdue' },   // 'ok' | 'due'（滿 14 天）| 'overdue'（滿 21 天）
  today_quests: [{
    id: '#012', slot: 'morning', slot_label: '早起', title: '早起喝水曬太陽',
    normal: '喝一杯水，到陽台曬 10 分鐘', hard: '喝水後出門走 15 分鐘再回來', lazy: '喝一杯水，在窗邊站 3 分鐘',
    status: 'open',            // 'open' | 'done'
    chosen_tier: '', user_note: '', xp_awarded: 0,
    opens: '05:00', locked: false,   // locked=true 代表時段還沒到（例如晚間任務 18:30 才開）
    bedsheet: false,
    source: 'ai',              // 'ai'（AI 出的）｜'pool'（備用題庫）｜'manual'｜'system'｜'ai-reroll'｜'pool-reroll'
    can_reroll: true           // 可以按「換一張」（每張任務只能換一次）
  }],
  weather_today: { weather: '多雲', temp_max: 23, temp_min: 17 },   // 還沒記錄時是 null
  collection: { total: 5, week: 2, today: 0, rewards_left: 3, xp_each: 5,
                by_category: { place: 2, people: 1, food: 1, first: 1, work: 1, other: 0 } },
  insight: { id: 'N001', date: '2026-11-29', kind: 'weekly', title: '上週：副本去了兩個新地方', text: '…' },   // 最新一篇教練的總結或建議，沒有時是 null
  coach_memory: '・早上有曬太陽的日子比較有精神\n・週三晚上最容易漏'   // 教練的長期觀察筆記（多行文字），沒有時是空字串
}
```

slot 有五種：`makeup`（補考）、`morning`（早起）、`evening`（晚間）、`explore`（北屯副本）、`chore`（家務支線）。

### 動作一覽

| action | payload | `result` 重點 |
|---|---|---|
| `complete_quest` | `{ id, tier: 'normal'｜'hard'｜'lazy', note }`（note 可空） | `{ xp, coins, coins_locked, coins_released, crit, streak, streak_restored, attr, attr_gain, level_up: {from,to,title}｜null }` |
| `add_quest` | `{ slot, title, normal, hard, lazy, date?, attr? }` | `{ quest, duplicate }` |
| `log_metrics` | `{ date?, steps?, sleep_hours?, workout_minutes?, screen_hours_week? }` | `{ row, boss_defeated, xp?, coins?, level_up }` |
| `import_hevy_csv` | `{ points, lifts, workouts }`（見下） | `{ workouts, days, days_changed, lifts: {bench, row} }` |
| `add_method` | `{ category, title, how, source? }` | `{ method, updated }` |
| `add_reward` | `{ item, cost }` | `{ reward }` |
| `redeem_reward` | `{ id }` | `{ reward, coins_left }` |
| `set_week` | `{ main_quest?, boss_title?, boss_target?, boss_baseline? }` | — |
| `set_purpose` | `{ purpose?, skills? }`（skills：「英文口說、攝影」這種字串或陣列，最多 5 項） | `{ purpose, skills: [...] }` |
| `import_lifts` | `{ text }`（使用者貼上的整段文字） | `{ rows, days, days_changed, skipped, other, bench_names, row_names }`；看不懂會回中文錯誤 |
| `generate_quests` | `{}`（出現在該有的時段）或 `{ slots: ['morning'] }` | `{ quests: [...], slots: [...] }`，已經有任務的時段不會重複出 |
| `reroll_quest` | `{ id }` | `{ quest, replaced }`：舊的作廢、換一張新的。換過的不能再換 |
| `ask_ai` | `{ question? }` 問問題，或 `{ kind: 'weekly' }`／`{ kind: 'monthly' }` 要總結 | `{ insight: { id, date, kind, title, text }, memory_updated }`；要等 3 到 15 秒，記得顯示等待狀態 |
| `set_memory` | `{ text }`（空字串＝清空） | `{ coach_memory }`：使用者自己改寫教練記得的事 |

**現實收藏**不要直接呼叫 `add_collect`，一律用 `LifeApi.collect({ file, note, category, name, quest_id })`（全部選填，但照片和一句話至少要有一個）。
它會自動縮小照片、問手機定位、帶上時間，並補上天氣與地名；正式模式還會請 AI 看照片取名、分類。
回傳的 `result` 是 `{ entry, xp, attr, level_up, total, rewards_left }`。整個過程可能要 3 到 10 秒。

`state.collection` 每筆：`{ id:'C001', date, time:'17:30', category, name, note, photo, lat, lng, place:'北屯區 后庄路', weather:'多雲', temp_c:22, quest_id, xp_awarded }`，
沒有的欄位是空字串。顯示照片用 `LifeApi.photoUrl(entry, 寬度)`（沒照片回空字串），開地圖用 `LifeApi.mapUrl(entry)`（沒座標回空字串）。
顯示名稱的順序：`name` → `place` → 分類名稱。

**Hevy CSV 匯入**：使用者選檔後，在瀏覽器先用 `LifeEngine.parseHevyCsv(csv文字)` 解析
（格式不對會丟出帶中文訊息的 Error，直接顯示 `e.message`），再把回傳的 `{ points, lifts, workouts }` 送給 `import_hevy_csv`。
這樣不用把整份 CSV 傳上網。完成後顯示：「匯入 N 次訓練，更新 M 天。臥推追蹤：xxx／划船追蹤：yyy」。

### 固定設定（從引擎拿，不要寫死）

- `LifeEngine.TIERS`：`{ lazy:{label:'超懶保底',xp:5,coins:5}, normal:{label:'一般版',xp:10,coins:10}, hard:{label:'進階版',xp:20,coins:20} }`
- `LifeEngine.LEVELS`：五階稱號與門檻
- `LifeEngine.SLOTS`、`LifeEngine.ATTRS`：時段與四維屬性的中文名稱
- `LifeEngine.CATEGORIES`：收藏分類 `place 地點／people 人／food 吃的／first 第一次／work 作品／other 其他`
- `LifeEngine.INSIGHT_KINDS`：`weekly 本週總結／monthly 月總結／advice 教練的建議／memory 長期觀察筆記`
  （`state.insights` 裡 `kind === 'memory'` 的列是教練的筆記歷史，**不要**混在總結列表裡顯示）
- 日期工具：`LifeEngine.util.addDays / diffDays / mondayOf / dayOfWeek / num / hasValue`

## 3. 畫面結構：底部 4 個分頁

底部固定分頁列（拇指好按，至少 56px 高，考慮 iPhone 底部安全區 `env(safe-area-inset-bottom)`）：
**主面板**（layout-dashboard）、**任務**（list-checks，有未完成任務時顯示數字）、**數據**（chart-line）、**商店**（store）。
分頁列正中間多一顆凸出的圓形**收藏鈕**（camera 圖示），不是分頁，按了直接開相機（見 3.5）。這是全站最常用的動作，要最好按。
右上角一個設定鈕（settings）。

### 3.1 主面板

0. **初衷**：主面板最上面用一行小字顯示 `view.purpose`（太長就兩行），點了可以改（見 3.6）。這是整個 App 的方向，要一直看得到，但不要搶戲。
1. **角色卡**：等級方框（LV＋數字，這是全站唯一的視覺主角）、稱號、經驗值進度條（「180 / 250」＋「再 70 升級成 破圈行者」）、
   系統幣餘額（coins 圖示，琥珀金）、連勝天數（flame 圖示；`crit` 為 true 時標示「經驗 2 倍中」，否則顯示「再 N 天開始 2 倍」）。
   `coins_pending > 0` 時加一行小字：「有 N 枚被鎖住，清掉補考就入帳」。
   `streak_hold > 0` 時連勝那格改顯示：「N 天連勝保留中，今天清掉補考就接回去」。
2. **提醒區**（有才顯示，紅色系）：
   - `makeup_open`：「昨天整天沒進度，先清 3 分鐘補考」→ 點了跳到任務分頁。
     `streak_hold > 0` 時補一句「清掉就能保住 N 天連勝」
   - `bedsheet.state === 'overdue'`：「床單已經 N 天沒洗」；`'due'` 用較溫和的提示
   - `warmup`：「連續漏了幾天，今天任務都降成暖身版」（用天藍，不是珊瑚紅，這是鼓勵不是懲罰）
3. **本週焦點**：唯一主線（`main_quest`，空的時候顯示「這週還沒設主線」＋設定鈕）＋「本週已完成 N 個任務」。
   **週 Boss**（target 圖示）：紅色血條（`hp_pct`），文字「目前 24.5 小時，還要再壓 4.5 小時」；
   `logged` 為 false 顯示「這週還沒回報螢幕時間，週日截圖給 AI 就會扣血」；`defeated` 顯示打倒狀態。
   主線與 Boss 可在這裡開一個小表單修改（`set_week`）。
4. **教練**（sparkles 圖示）：這是一位會長期記得你的生活教練，不是一次性的聊天機器人，畫面要有「同一個人一直在」的感覺。
   - 顯示 `view.insight` 最新一篇的標題與內文（超過 4 行先收合，可展開），標示種類與日期（「本週總結　12/13」）。
   - 一個輸入框「想問什麼？例如：我最近為什麼都起不來」＋「問教練」按鈕（`ask_ai` 帶 `question`）。
     等待時顯示「教練正在看你的紀錄…」。`result.memory_updated` 為 true 時，回答下方加一行小字「教練把這件事記下來了」。
   - 「看全部總結」：開一頁列出 `state.insights` 中 `kind` 不是 `memory` 的全部紀錄（新到舊），可用 本週總結／月總結／建議 篩選。
     頁面上方兩顆按鈕「現在寫本週總結」（`kind: 'weekly'`）、「寫上個月總結」（`kind: 'monthly'`）。
   - 「教練記得的事」：顯示 `view.coach_memory`（多行文字，照換行顯示）。旁邊有「修改」可直接編輯後存檔（`set_memory`），以及「清空」。
     說明文字：「這是教練對你的長期觀察，每次寫總結時會自己更新。寫錯的地方你可以直接改。」空的時候：「教練還在認識你，寫過第一次週總結後這裡會有內容。」
   - `insight` 是 null 時顯示「累積幾天紀錄後，教練會在週日晚上幫你寫第一篇總結」。
   角色卡附近用一行小字顯示今天天氣（`weather_today`：「多雲　17–23°C」），沒資料就不顯示。
5. **屬性與健康**：五維雷達圖（體魄 dumbbell／半徑 compass／連結 messages-square／秩序 sun／本事 zap，每個軸標示名稱與數值）；
   今日步數、昨晚睡眠、本週重訓（N / 3）三條進度條。沒資料時顯示「還沒有今天的資料」而不是 0。

### 3.2 任務

- 列出 `today_quests`。依序：補考 → 早起 → 晚間 → 北屯副本 → 家務支線。
- 每張卡：流水號（`#012`，等寬數字）、時段、標題、三個**大按鈕**直接排在卡片上：
  一般版 `+10`、進階版 `+20`、超懶保底 `+5`，每個按鈕上要看得到那個版本的具體做法。
- `crit` 為 true 時，按鈕上的經驗值顯示 2 倍後的數字並標示暴擊。
- `locked` 的卡片變淡、不能按，顯示「18:30 開放」。
- `can_reroll` 為 true 的卡片右上角有一顆小的「換一張」（refresh-cw 圖示，`reroll_quest`）。換的時候卡片顯示抽牌中的狀態，換完新卡片要有一個明顯的翻面或替換效果。
  `source` 是 `ai` 或 `ai-reroll` 時，流水號旁標一個小的 sparkles 圖示，表示這張是 AI 依今天狀況出的。
- 補考卡（`slot === 'makeup'`）只有一個按鈕。
- `warmup` 為 true 時：卡片預設只顯示一個大的「暖身版（3 分鐘）」按鈕（送出 tier `lazy`），下面一個小連結「我想做完整版」可展開三個按鈕。
- 點版本按鈕 → 從底部滑出面板：顯示選的版本與做法、一個**選填**的心得輸入框（提示文字：「想寫就寫一句，空白也可以」）、
  大的「完成任務」按鈕。心得空白要能直接送出。
- 送出成功 → **結算動畫**：`+20 經驗`（天藍貼紙）、`+10 系統幣`（金色貼紙）從按鈕位置浮起淡出；
  暴擊時多一個「連勝暴擊 ×2」；`coins_locked` 時改顯示「系統幣先鎖住，清掉補考就入帳」；
  `coins_released > 0` 顯示「補考完成，發還 N 枚系統幣」；`streak_restored` 顯示「連勝接回來了，現在 N 天」；`level_up` 不為 null 時全螢幕升級畫面（新等級＋新稱號，點一下關閉）。
- 已完成的卡片收到下方「今天已完成」，顯示選的版本、拿到的經驗、心得。
- 完成任務的面板裡多一個選項「順便拍一張收進圖鑑」（camera 圖示）：選了照片就在完成任務後接著呼叫 `LifeApi.collect({ file, note, quest_id })`，心得同時當作收藏的一句話。
- 沒任務時：「今天還沒有任務。」＋大按鈕「幫我出今天的任務」（`generate_quests`，不帶參數）＋小按鈕「自己加一張」。
- 頁尾一個「自己加一張任務」按鈕（表單：時段、標題、三個版本的做法，`add_quest`）。

### 3.3 數據（上方三個子分頁：冒險紀錄／現實圖鑑／方法庫）

**冒險紀錄**：長期追蹤，但長得像遊戲畫面，不像報表。**不要自己畫圖表**，全部用 `web/charts.js` 的 `LifeCharts`，
資料全部從引擎拿，畫面不重算：

```js
var now = LifeApi.now();
var t = LifeEngine.trends(state, now, range);   // range：4、12 或 'all'
var badges = LifeEngine.badges(state, now);
```

`docs/charts-preview.html` 是可以直接用瀏覽器打開的完整示範（含白天／夜晚切換），**照它的呼叫方式和排列順序做**。

`t` 的內容：
- `t.weeks[]`：`{ start, label:'11/9', given, done, rate(0–100 或 null), stars(0–3), lazy, normal, hard, xp, collected, workouts, avg_steps, avg_sleep, screen_hours, work_hours, avg_daylight, bench_kg, row_kg, built }`（沒資料的是 null）
- `t.days[]`：`{ date, done, given, collected }`
- `t.by_slot[]`：`{ slot, label, given, done, rate, grade }`；`t.by_weekday[]`：`{ label:'週一', given, done, rate, grade }`
- `t.totals`：`{ given, done, rate, grade, stars, max_stars, active_days, best_streak, collected, xp, steps, walk_km, built, rate_change }`
- 達成率＝完成 ÷ 有結果的早起／晚間／北屯副本任務。星星門檻在 `LifeEngine.STAR_RATES`（50／70／90），不要寫死。

由上到下：

| 區塊 | 元件 | 內容 |
|---|---|---|
| 小屯說一句話 | `LifeCharts.buddy(el, { mood, text })` | 句子**用數字組出來**（幾顆星、比前半段多幾分、哪天最弱），不要寫死的勵志句。mood：達成率 65 以上 `happy`、40 以上 `ok`、其他 `sleepy` |
| 期間切換 | 三顆按鈕：4 週／12 週／全部 | 預設「全部」 |
| 四個數字 | 星星 `stars/max_stars`、最長連勝、達成率＋評等、現實收藏 | 四塊不同顏色的貼紙 |
| 關卡地圖 | `LifeCharts.stageMap` | 一週一關、最多三顆星，小屯站在這一週。可以左右滑 |
| 集章本 | `LifeCharts.stamps` | 一天一個章，最近 8 週 |
| **章節「平衡」** | 章節標題＋一行小字「工作和生活，哪邊佔得多」 | 三個章節對應初衷的三件事，標題要比卡片標題大 |
| 本週魔王 | `LifeCharts.boss(el, view.boss)` ＋ `LifeCharts.line`（每週使用時間，帶目標線） | 沒設週 Boss 時整塊改成一句話：「每週一設定一隻魔王，這裡會出現牠的血條。」 |
| 每週工作幾小時 | `LifeCharts.line`（`work_hours`，`zoom: true`）＋一句話 | 「上週工作 N 小時、四大 App M 小時、完成 K 張任務。」 |
| **章節「累積」** | 章節標題＋「工作以外，帶得走的能力」 | |
| 每週做出幾件帶得走的東西 | `view.skills` 排成小標籤 ＋ `LifeCharts.stack`（`built`，單一數列） | `skills` 是空的時候顯示按鈕「填上想累積的能力」（開 3.6 的表單） |
| **章節「生活」** | 章節標題＋「把日子過好」 | |
| 三個時段的戰績 | `LifeCharts.gauges` | 早起 `sun`、晚間 `moon`、北屯副本 `compass` |
| 星期幾最穩 | `LifeCharts.pillars` | 最高的戴皇冠、最低的標「最常漏」 |
| 每週疊了幾塊積木 | `LifeCharts.stack` | 保底／一般／進階 |
| 體力 | 三張 `LifeCharts.line`（睡眠 `zoom`、日光 `avg_daylight`、步數 `zoom`）＋一句換算 | 「一共走了大約 N 公里，等於從台中走到台北 X 趟」（`walk_km ÷ 170`） |
| 力量 | 兩張 `LifeCharts.line`（`bench_kg`、`row_kg`，`zoom`） | 資料來自每週貼上的重量紀錄 |
| 徽章牆 | `LifeCharts.badges(el, { items: badges })` | 上方寫「已經拿到 N／14 個」（總數用陣列長度，不要寫死） |

規則：
- 每個元件都已經內建點按顯示數字、資料不足時的說明文字（傳 `empty`）、給螢幕閱讀器的隱藏表格，不用再包一層。
- 顏色用 CSS 變數換（見 `charts.js` 檔頭），不要改 `charts.js`。
- **這一頁不放任何手動輸入的表單。** 步數、睡眠、重訓分鐘、螢幕時間、起床時間都是手機自動送進來的（見 `docs/AUTOMATION.md`）。
  每週一次的「貼上這週的重量」放在設定頁（見 3.6）；「手動補數據」（`log_metrics`）和「匯入 Hevy CSV」放設定頁最下面的「備用工具」，平常收合。

**現實圖鑑**：使用者在現實世界收集到的東西。上方再分三個切換：收藏／足跡／心得。

- **收藏**（預設）：`state.collection` 新到舊排成**照片卡片牆**（兩欄）。
  - 頂部一行統計：「已收集 N 筆，這週 +M」，以及分類篩選（全部／地點／人／吃的／第一次／作品／其他，顯示各自數量，數量 0 的分類不顯示）。
  - 有照片的卡片：照片為主，下方疊名稱、日期、天氣與溫度（「多雲 22°C」）、地名。
  - 沒照片的卡片：用分類圖示＋名稱＋一句話，版型要跟照片卡片並排時也好看（不要留一塊灰色空白）。
  - 點卡片開詳細：大圖、名稱、一句話、日期時間、天氣、地名、「在地圖上看」（`LifeApi.mapUrl`，沒座標就不顯示）、
    如果有 `quest_id` 顯示來自哪張任務。
  - 照片用 `loading="lazy"`；載入失敗時退回沒照片的版型，不要顯示破圖圖示。
  - 空的時候：「按下面的相機鈕，拍下你今天在現實裡遇到的東西。」
- **足跡**：把有座標的收藏畫成一張**足跡圖**——手寫 SVG，依經緯度相對位置畫點（不載入地圖圖磚、不用外部地圖服務），
  同一區域去越多次點越亮或越大；點一個點顯示那筆收藏的名稱與日期。下方列出去過的地名與次數（依 `place` 分組）。
  少於 2 個有座標的收藏時顯示：「收藏時允許定位，這裡會畫出你踩過的範圍。」
- **心得**：時間軸（新到舊）列出 `state.quests` 中 `status === 'done'` 的紀錄。
  有寫心得的顯示日期、`#流水號`、標題、心得；只打勾沒寫字的用較小的一行帶過。
  空的時候：「完成任務時寫的一句話，會留在這裡。」

**方法庫**：`state.library`（`category, title, how, source`）依分類分組，卡片顯示標題＋一句話做法＋來源。
頁尾「新增一個方法」表單（`add_method`）。

### 3.4 商店

- 頂部大大顯示系統幣餘額。
- `state.shop`（`id, item, cost, redeemed_count, last_redeemed`）每個獎勵一張卡：名稱、要幾枚、已兌換幾次。
  幣夠 → 「兌換」按鈕；不夠 → 按鈕停用並顯示「還差 N 枚」。
- 點兌換先跳確認（「用 100 枚系統幣兌換『吃一頓好料』？」），成功後扣幣動畫＋提示「兌換成功，去好好享受」。
- 頁尾「新增獎勵」表單（`add_reward`）。

### 3.5 收藏流程（正中間的相機鈕）

目標：**從按下按鈕到收好，不打字也能完成，10 秒內結束。**

1. 按相機鈕 → 直接開手機相機（`<input type="file" accept="image/*" capture="environment">`）。
   長按或旁邊的小字「不拍照，只寫一句」可以跳過拍照。
2. 拍完從底部滑出面板：照片預覽、一個選填的一句話輸入框（「想寫就寫，空白也可以」）、
   一排選填的分類小按鈕（不選也行，正式模式 AI 會自動分類）、大的「收進圖鑑」按鈕。
   面板上用小字列出會自動帶上的東西：「時間、位置、天氣會自動記下來」。
3. 按下「收進圖鑑」→ 呼叫 `LifeApi.collect(...)`。等待期間按鈕停用並顯示「正在收進圖鑑…」（定位＋上傳要幾秒）。
   第一次使用時瀏覽器會問定位權限；使用者拒絕也要能正常收藏（只是沒有位置和天氣）。
4. 成功 → 一張**新卡片入手**的結算畫面：照片、AI 取的名稱、分類、天氣、地名，以及 `+5 經驗`（`result.xp` 為 0 時改顯示「今天的收藏經驗已領完，照樣收進圖鑑」）。
   點一下關閉，或按「去圖鑑看」。`level_up` 不為 null 時接著顯示升級畫面。

### 3.6 設定（右上角）

- **初衷與想累積的能力**：一個多行欄位改初衷、一個欄位填能力（「英文口說、攝影」，用頓號或逗號分開，最多 5 項），
  存檔用 `set_purpose`。說明文字：「教練出任務和寫總結都會看這兩件事。能力填了之後，週二、週四晚上會出練功任務。」
- **登入**（見 3.8）：已登入時顯示「這支手機已經登入」＋「登出」（`LifeApi.logout()`，按下前先問一次）。
  **不要**顯示「API 金鑰」輸入欄位（金鑰只給捷徑用，不放在網頁裡）。
- **貼上這週的重量**：一個大的多行欄位＋「匯入」按鈕（`import_lifts`，`{ text }`）。
  成功後顯示：「讀到 N 筆，更新了 M 天」；`other > 0` 時補「另外 K 筆不是臥推或划船，沒有記」；`skipped > 0` 時補「有 J 行看不懂，跳過了」。
- 白天／夜晚切換。
- 試玩模式下多一顆「重置試玩資料」（`LifeApi.resetDemo()`）。
- 簡短說明如何加到 iPhone 主畫面（Safari → 分享 → 加入主畫面）。
- 最下面收合的「備用工具」：手動補數據、匯入 Hevy CSV。

### 3.7 共通狀態

- 首次載入：骨架畫面或簡單的載入指示，不要白屏。
- `res.ok === false`：畫面上方跳出提示條顯示 `res.error`，幾秒後自動消失；不要用 `alert()`。
- 按鈕送出期間停用，避免連點重複送出。
- 回到前景（`visibilitychange`）時重新 `load()` 一次。

### 3.8 登入畫面

- 開頁時：`LifeApi.isLoggedIn()` 為 true 直接進主面板；否則顯示登入畫面（小屯＋「LIFE OS」＋兩個欄位）。
- 欄位：帳號（`autocomplete="username"`、`autocapitalize="off"`）、密碼（`type="password"`、`autocomplete="current-password"`），
  讓 iPhone 的密碼管理可以自動填。`LifeApi.hasApiUrl()` 為 false 時多一個「API 網址」欄位（當作 `login` 的第三個參數）。
- 按鈕「登入」→ `LifeApi.login(帳號, 密碼)`。等待時按鈕停用並顯示「登入中…」。
  失敗把 `error` 顯示在欄位下方（例如「帳號或密碼不對（還可以試 3 次）」），密碼欄清空、帳號保留。
  成功後 `replaced` 為 true 時跳一句「原本登入的那支手機已經登出」。
- 登入畫面下方一個次要按鈕「先試玩看看」：不登入，用試玩資料進主面板（`LifeApi.isDemo()` 為 true 的狀態）。
- 之後任何一次呼叫回 `ok:false` 且 `error` 含「登入已經失效」：`LifeApi.logout()` 後回到登入畫面並顯示那句話。
- 密碼不要存進 localStorage、不要寫進網址、不要 `console.log`。

## 4. 視覺規格

**定位**：可愛、圓滾滾、有彈性的冒險遊戲感——粉彩天空、粗外框、像貼紙一樣的色塊，讓別人一看會想點點看。
**不是**暗黑科技面板，也不要做成一般的健康 App 報表。全站跟 `docs/charts-preview.html` 同一套長相。

吉祥物是原創角色「小屯」（頭上長芽的黃色小圓包，畫法在 `charts.js` 的 `drawBuddy`）。
**不要使用或模仿任何現有遊戲的角色、圖案、音效**，風格靠顏色、外框和動作做出來。

| 用途 | 白天 | 夜晚（`data-theme="night"`） |
|---|---|---|
| 背景 | 天空藍 `#C9EEFF` 漸層到奶油 `#FFF4D9` | `#1A1338` 到 `#2A1F55` |
| 卡片 | 奶油白 `#FFFDF5` | `#2C2354` |
| 粗外框與文字 | 深梅紫 `#3A2B52` | 外框 `#120C26`、文字 `#F6F0FF` |
| 次要文字 | `#8474A6` | `#B9ADDB` |
| 糖果色（兩版相同） | 金 `#FFD44D`、薄荷 `#62D9B0`、天藍 `#4FB8FF`、珊瑚 `#FF8A7A`、葡萄 `#B79CFF` | |

- **卡片與按鈕的做法**：2.5px 深色外框＋正下方 3 到 4px 的實心硬陰影（`box-shadow: 0 4px 0 外框色`），圓角 18px；
  按鈕按下去時往下沉、陰影消失。**不要用模糊的灰色陰影、不要漸層當裝飾。**
- **顏色的工作**：金＝獎勵、星星、最好的那個；珊瑚＝警示、魔王血條、最常漏；薄荷與天藍＝一般進度；葡萄＝保底與魔王。
  壓在糖果色上的字一律用深梅紫 `#3A2B52`（夜晚版也是）。
- **字體**：圓體優先 `ui-rounded, "SF Pro Rounded", "Yuanti TC", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif`，
  標題粗到 800 以上。所有數字用 `font-variant-numeric: tabular-nums`。
- **圖示**：一般介面用 `icon('名稱')`（`web/icons.js`），線條加粗到 2px；圖表與徽章用 `charts.js` 內建的。
  可用名稱：`dumbbell compass messages-square sun flame coins target book-open map-pin layout-dashboard list-checks
  chart-line store settings upload plus check x lock zap bed footprints moon triangle-alert gift clock pencil-line
  circle-check refresh-cw scroll-text camera sparkles cloud-sun image`。不要用 emoji 當圖示。
- **版面**：手機優先（設計基準 390px 寬），桌機上內容置中、最大寬度約 480px。
  按鈕至少 44px 高。頂部與底部要避開瀏海與 Home 條（`viewport-fit=cover` ＋ `env(safe-area-inset-*)`）。
- **動效**：會自己動的只有兩個——小屯輕輕跳、關卡地圖的星星一顆顆蹦出來。其餘只在「回應使用者動作」時動
  （按鈕下沉、結算時星星和數字彈出、升級畫面、點魔王牠會晃）。不要每張卡都做進場動畫。尊重 `prefers-reduced-motion`。
- **結算要有獎勵感**：完成任務時讓小屯開心、經驗值和系統幣用彈出的貼紙顯示；拿到新徽章或新的一顆星時單獨跳一張慶祝卡。
- **用語**：全部繁體中文大白話，句子短。按鈕寫清楚會發生什麼事（「完成任務」「兌換」「存起來」），
  不要「提交」「確認操作」這類字眼。錯誤訊息要說明發生什麼事、怎麼解決。
- 夜晚版：設定頁給一個「白天／夜晚」切換，預設跟著手機的深色模式。

## 5. 驗收清單

做完請自己逐項檢查（建議用 Playwright 或瀏覽器開 `npm run serve` 實際點過）：

- [ ] `npm test` 全過；沒有改到 `engine.js`、`api.js`、`icons.js`、`charts.js`、`apps-script/`
- [ ] 沒填設定時自動進試玩模式，四個分頁都有內容
- [ ] 任務：三種版本都能完成；心得空白可送出；結算動畫出現；完成後數值即時更新
- [ ] 晚間任務在 18:30 前顯示鎖住；補考卡只有一個按鈕
- [ ] `streak_hold > 0` 時主面板與補考卡都有提示，清掉補考後連勝數字接回
- [ ] 把試玩資料的經驗值推過 250 會出現升級畫面
- [ ] 商店：幣不夠時不能兌換並顯示差額；兌換成功後餘額減少、次數加一
- [ ] 收藏：不打字只拍照可以收進圖鑑；拒絕定位也能收；收完出現新卡片畫面；圖鑑的數量與分類即時更新
- [ ] 收藏：只寫一句話不拍照也能收；沒照片的卡片版型正常
- [ ] 任務：「換一張」會換出不同的任務，換過的卡片沒有「換一張」；沒任務時「幫我出今天的任務」會出任務
- [ ] 試玩模式按「問教練」顯示中文說明而不是壞掉
- [ ] 「教練記得的事」可以修改、清空，存檔後畫面更新；筆記不會出現在總結列表裡
- [ ] 足跡圖在試玩資料下畫得出點；點得到每個點
- [ ] 冒險紀錄：內容與 `docs/charts-preview.html` 一致；4 週／12 週／全部切換正常；點任何一關、一個章、一根柱子、一個徽章都會跳出數字
- [ ] 冒險紀錄整頁沒有手動輸入的表單；全新帳號（沒有任何紀錄）時每一塊都顯示說明文字而不是空白
- [ ] 白天與夜晚兩版都看得清楚
- [ ] 冒險紀錄有「平衡／累積／生活」三個章節；設定頁可以改初衷和想累積的能力，改完主面板與冒險紀錄立刻更新
- [ ] 沒登入時看到登入畫面；帳密錯顯示中文原因；登入成功後關掉重開不用再登入；設定頁可以登出；全站沒有金鑰輸入欄位
- [ ] 密碼沒有被存進 localStorage、網址或 console
- [ ] 「貼上這週的重量」：貼範例文字後力量圖更新；貼亂碼顯示中文錯誤
- [ ] 設定頁「備用工具」：Hevy CSV 選檔後資料更新；選錯檔案顯示中文錯誤
- [ ] 390×844（iPhone）畫面沒有橫向捲動、文字不被裁切、底部分頁不被 Home 條擋住
- [ ] 斷網時能打開（service worker），API 失敗顯示中文提示
- [ ] 瀏覽器 console 沒有錯誤
- [ ] 全站沒有簡體字、沒有 emoji 圖示、沒有生硬名詞
