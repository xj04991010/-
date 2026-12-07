# LIFE OS — 個人現實升級系統

> **第一次看這個資料夾：先看 `START_HERE.md`**（交辦總表：剩下哪些工作、誰做、怎麼交辦、做完長什麼樣）。

把空白時段從演算法拉回現實：早起喝水曬太陽、一三五重訓、北屯探索、不喝酒的線下接觸、定期家務，
全部做成任務，完成就拿經驗值和系統幣。重訓現場紀錄繼續用 Hevy。

## 初衷

**工作和生活要平衡；工作以外，幫自己累積可以隨時帶走、用得上的能力；把生活過好。**

整套系統都對著這三件事：

| 初衷 | 系統怎麼對應 | 資料怎麼來 |
|---|---|---|
| 平衡 | 每週工時、下班後四大 App 用多久（週 Boss）、睡眠。工時高的那天任務會自動變輕；任務不會是工作的延伸 | 手機自動記 |
| 累積 | 你填上想累積的能力，週二、週四晚上出「練功」任務：每次做出一件留得下來的小成果，拍照收進圖鑑的「作品」。第五個屬性「本事」 | 完成任務、拍照 |
| 生活 | 早起、重訓、北屯探索、線下接觸、家務 | 完成任務、Apple 健康與 Apple Watch |

教練每週的總結會對著這三件事各講一句。初衷和想累積的能力隨時可以改（`set_purpose`）。

四個核心：

- **任務系統**：每天的任務由 AI 出題。它會上網搜尋北屯和台中現在真的有的地點、小店、活動，看當天天氣，並拿到你以前做過的任務和去過的地方清單，
  被要求不能重複；系統還會再檢查一次，太像以前的會退回重出。每次再抽一張隨機題目牌。不喜歡可以換一張。
- **現實收藏**：拍一張照就收進圖鑑，時間、位置、當下天氣、地名自動帶上，AI 幫照片取名分類，不用打字。
- **長期生活教練**：每週日寫週總結、每月 1 號寫月總結，平常可以直接問它。它有一份自己維護的「長期觀察筆記」，
  每次都會讀到，所以會記得幾個月前的事、會回頭看上次的建議你有沒有做到。筆記你看得到，也可以自己改。
- **冒險紀錄**：長期追蹤做成遊戲畫面——一週一關的關卡地圖（達成率換星星）、一天一個章的集章本、
  螢幕時間變成魔王血條、12 個成就徽章。用瀏覽器打開 `docs/charts-preview.html` 可以先看長相。

資料以自動進來為主：步數、睡眠、運動、起床時間、四大 App 使用時間都由手機自己送，不用填表。清單與設定方式見 `docs/AUTOMATION.md`。

## 目前進度

| 部分 | 狀態 |
|---|---|
| 遊戲規則引擎（等級、連勝暴擊、補考、暖身、床單、週 Boss、Hevy CSV、現實收藏、隨機任務、相似度檢查、教練記憶） | 完成，有測試 |
| Apps Script JSON API ＋ Google Sheets 讀寫 ＋ LINE 推播 | 完成，模擬測試 |
| AI（Gemini）出任務／總結／照片取名、天氣、地名、照片存雲端硬碟 | 完成，模擬測試 |
| 前端資料層（試玩模式／正式模式、拍照壓縮、定位） | 完成 |
| 遊戲風圖表元件＋長期追蹤資料（每週星星、評等、徽章） | 完成，有測試 |
| 手機自動回報（App 打開／關閉計時、起床時間、工時、日光時間） | 完成，有測試；捷徑端還沒在真的手機上試過 |
| 手機用帳號密碼登入（登入一次就記住，一次只認一支手機） | 完成，模擬測試 |
| **前端 4 分頁畫面（PWA）** | **待製作** → 在本機用 Codex CLI 做，見下一節 |

> 後端全部只用「模擬的 Google 服務」測過，還沒在真的 Google 帳號上跑過。Gemini、Open-Meteo 天氣、Google 地圖地名、
> 雲端硬碟照片這四個對外連線，第一次部署時請各試一次；有問題把 Apps Script「執行項目」裡的錯誤訊息貼給我。

## 在本機用 Codex CLI 做前端

```bash
git fetch origin claude/life-os-system-ut26yk
git checkout claude/life-os-system-ut26yk
cd life-os
npm test            # 先確認 32 項測試都過（需要 Node.js 20 以上）
codex               # 在 life-os 資料夾啟動 Codex，它會自動讀 AGENTS.md
```

進 Codex 後貼這句：

> 請照 docs/FRONTEND_BRIEF.md 製作前端畫面。做完後跑 npm test，並用 npm run serve 打開畫面逐項核對驗收清單。

做好後 `npm run serve`，用瀏覽器開 <http://localhost:8787> 就能看到（沒填 API 設定會自動進試玩模式，有一份範例資料可以玩）。

## 資料夾

```
life-os/
├─ START_HERE.md           交辦總表（從這裡開始）
├─ AGENTS.md               給 AI 開發助手的工作守則
├─ firebase.json           Firebase Hosting 設定（把 web/ 放上 Google 免費空間）
├─ docs/SPEC.md            全覽：每個畫面、設計、資料庫、設定
├─ docs/FRONTEND_BRIEF.md  前端畫面規格（交給 Codex）
├─ docs/AUTOMATION.md      哪些資料可以自動進來、捷徑怎麼設
├─ docs/charts-preview.html 遊戲風圖表示範頁（直接用瀏覽器打開）
├─ apps-script/
│  ├─ Code.gs              API、試算表讀寫、LINE 推播、定時檢查
│  ├─ Ai.gs                AI（Gemini）、天氣、地名、照片存雲端硬碟
│  ├─ Engine.gs            遊戲規則（和 web/engine.js 同一份）
│  └─ appsscript.json
├─ web/
│  ├─ engine.js            遊戲規則
│  ├─ api.js               前端資料層
│  ├─ config.js            部署時填 API 網址（不是密碼）
│  ├─ icons.js             Lucide 圖示
│  └─ charts.js            遊戲風圖表元件
└─ tests/                  npm test
```

## 後端上線（Phase 1）

1. **建試算表**：開一份新的 Google Sheets（名稱隨意，例如 LIFE OS）。
2. **貼程式**：擴充功能 → Apps Script。把 `apps-script/Code.gs` 的內容貼進 `Code.gs`；
   再新增兩個檔案 `Engine` 和 `Ai`，分別貼上 `apps-script/Engine.gs`、`apps-script/Ai.gs` 的內容。專案設定裡把時區設為「台北」。
3. **初始化**：上方函式選 `setup` → 執行 → 照畫面授權（會要求試算表、雲端硬碟、連線到外部服務的權限）。
   它會建好七張表（`status`、`quests`、`metrics`、`library`、`shop`、`collection`、`insights`）、產生 API 金鑰、開啟每 15 分鐘的定時檢查。
   金鑰在「執行記錄」裡，或回到試算表重新整理後從選單「LIFE OS → 顯示 API 金鑰」看。
4. **部署**：部署 → 新增部署作業 → 類型選「網頁應用程式」→ 執行身分「我」、存取權「所有人」→ 部署。
   複製結尾是 `/exec` 的網址，這就是 API 網址。之後改程式要「管理部署作業 → 編輯 → 新版本」才會生效。
5. **測試**：瀏覽器開 `你的網址?action=state&key=你的金鑰`，看到 `{"ok":true,...}` 就成功了。

> 金鑰等於這份資料的密碼，只給 iPhone 捷徑和你自己的 GPT 用，不要貼到公開的地方。手機上的 App 不用金鑰，用下面的帳號密碼登入。要換金鑰：專案設定 → 指令碼屬性 → 刪掉 `API_KEY` → 再跑一次 `setup`。

### 接上 AI（選用，但隨機任務、總結、照片取名都靠它）

1. 到 Google AI Studio（aistudio.google.com）用 Google 帳號登入 → Get API key → 建立金鑰。有免費額度，個人每天用量很夠。
2. Apps Script → 專案設定 → 指令碼屬性，新增 `GEMINI_API_KEY`，貼上金鑰。
3. 之後系統會自動：
   - 每天早上 7 點後出「早起」任務、18:30 後出「晚間」任務、週末加一張「北屯副本」。該時段已經有任務就不會再出。
     出題時會用 Google 搜尋找真實的地點與近期活動。
   - 週日晚上 9 點後寫本週總結、每月 1 號早上 9 點後寫上個月的月總結，都會推到 LINE，並順便更新教練的長期觀察筆記。
   - 收藏照片時幫你取名、分類。

可調整的指令碼屬性：

| 屬性 | 作用 |
|---|---|
| `GEMINI_MODEL` | 要用的模型，預設 `gemini-flash-latest`。如果 AI 回報找不到模型，到 AI Studio 看目前可用的 Flash 模型名稱填進來 |
| `AUTO_QUESTS` | `off`＝不要自動出任務（例如你想繼續用原本的 Gemini 排程寫表）；`on`＝沒接 AI 也用備用題庫每天出 |
| `AI_SEARCH` | `off`＝出任務時不要上網搜尋。沒填就會搜尋；如果你的金鑰方案不支援搜尋，系統會自動退回不搜尋（任務照出，只是不會用到最新的地點與活動），6 小時後再試 |
| `HOME_LAT`、`HOME_LNG` | 記錄每日天氣的位置，預設台中北屯 |

> **如果你原本有 Gemini 排程在寫任務**：接上 AI 後兩邊會各出一張。二選一：關掉舊排程，或設 `AUTO_QUESTS=off`。

> **隱私**：接上 AI 之後，你的任務紀錄、心得、收藏的文字，以及收藏的照片，會送到 Google 的 Gemini 服務處理；
> 免費額度的內容 Google 可能用來改進模型，介意的話不要拍到證件、他人的臉或私密內容。座標不會送給 AI，只用來查天氣和地名。
> 照片存在你自己雲端硬碟的「LIFE OS 照片」資料夾，設成「知道連結的人可以看」，手機 App 才顯示得出來；連結很長、猜不到。

沒接 AI 也能用：任務改從內建的備用題庫隨機抽（或由你、GPT、Codex 透過 API 新增），收藏照樣能收，只是不會自動取名。

### LINE 推播（選用）

1. 到 LINE Developers 建一個 Messaging API channel（個人官方帳號，免費額度每月 200 則），用手機加它好友。
2. 在 channel 設定頁拿兩個值：**Channel access token**（Messaging API 分頁最下方）與 **Your user ID**（Basic settings 分頁最下方，U 開頭）。
3. Apps Script → 專案設定 → 指令碼屬性，新增：
   - `LINE_CHANNEL_ACCESS_TOKEN`
   - `LINE_USER_ID`
   - `WEB_APP_URL`：手機 Web App 的網址，卡片按鈕會打開它
4. 試算表選單「LIFE OS → 測試 LINE 推播」。

之後只要有「今天的新任務」出現（API 新增、Gemini 直接寫表、系統自動開的補考與洗床單），就會推一張卡片。早上 7 點前不推。

### 前端部署：放到 Google 的免費空間（Firebase Hosting）

`web/` 整個資料夾就是一個靜態網站，放在 Google 的 Firebase Hosting（免費方案有 10 GB 空間，個人用綽綽有餘；流量額度以官方價目頁為準）。
設定檔 `firebase.json` 已經寫好。在自己的電腦上：

```bash
npm install -g firebase-tools
firebase login                      # 用你的 Google 帳號登入
cd life-os
firebase deploy --only hosting --project <你的 Firebase 專案 ID>
```

（先到 console.firebase.google.com 建一個專案，不用開任何付費功能。）部署前把 Apps Script 的 `/exec` 網址填進 `web/config.js`。
部署完會得到 `https://<專案 ID>.web.app`，把它填進 Apps Script 的指令碼屬性 `WEB_APP_URL`（LINE 卡片的按鈕會打開它）。

### 登入：帳號密碼，登入一次就記住這支手機

網頁本身任何人都打得開，但**沒登入讀不到任何資料**，只會看到試玩模式。

1. 打開那份 Google 試算表 → 上方選單「LIFE OS → 設定登入帳號密碼」→ 自己取一組帳號和密碼（密碼至少 8 個字）。
   只有能打開這份試算表的你做得到這一步。
2. 用 iPhone 的 Safari 打開網址 → 分享 → 加入主畫面 → 從主畫面打開 → 輸入帳號密碼。之後不用再輸入。

- **一次只記住一支手機**：在另一支手機登入，原本那支立刻失效。
- **手機掉了**：試算表選單「LIFE OS → 把手機登出」。改密碼也會把手機登出。
- **連錯 5 次鎖 10 分鐘**，防止別人一直猜。
- 密碼不會存在手機裡，也不會存在試算表裡：後端只存它的指紋，手機只存登入後拿到的通行碼。
- 密碼請不要跟別的網站用同一組，也不要貼給我或任何 AI。忘記密碼就從選單重新設定一次。

## 數據接通（Phase 2）

全部靠 iPhone「捷徑」的自動化，設定一次之後不用再動手。完整清單、每一條怎麼設、有哪些坑，見 `docs/AUTOMATION.md`。重點：

- **步數、睡眠、運動分鐘**：觸發條件選「鬧鐘關掉時」（手機鎖著的時候讀不到健康資料，所以不要設半夜），POST：
  ```json
  { "action": "log_metrics", "key": "你的金鑰", "steps": 8123, "sleep_hours": 7.2, "workout_minutes": 55 }
  ```
  睡眠如果只拿得到分鐘，改傳 `sleep_minutes`。Hevy 免費版會把訓練同步到 Apple 健康，所以有沒有去練會跟著進來。
- **曬太陽**：有 Apple Watch 的話，同一筆多帶 `daylight_minutes`（健康 App 的「日光下時間」）。
- **工時**：捷徑「抵達公司」送 `{ "action": "auto_event", "key": "…", "type": "work_start" }`，「離開公司」送 `work_end`。
- **起床時間**：同一條自動化多送一筆 `{ "action": "auto_event", "key": "…", "type": "wake" }`。
- **四大 App 使用時間**：每個 App 設「打開時」送 `app_open`、「關閉時」送 `app_close`：
  ```json
  { "action": "auto_event", "key": "你的金鑰", "type": "app_open", "app": "IG" }
  ```
  後端把中間的時間加起來，週 Boss 的血條每天自己動，換週時自動結算（達標＋50 經驗、＋50 系統幣）。不用再每週回報。
- **臥推／划船重量**（每週一次）：把 Hevy 的訓練截圖丟給 GPT，請它整理成固定格式，再貼進 App 或用分享捷徑送出（`import_lifts`）。
  給 GPT 的指令和格式在 `docs/AUTOMATION.md`。
- **備用**：也可以直接匯入 Hevy 匯出的 CSV；螢幕時間也仍可用 `log_metrics` 的 `screen_hours_week` 手動回報（手動的優先）。

## API 參考（給 GPT／Codex CLI／捷徑）

- 讀取：`GET <API 網址>?action=state&key=<金鑰>`（加 `&compact=1` 只回整理過的 `view`，不回整份資料）
- 給外部 AI 用的精簡資料：`GET <API 網址>?action=context&key=<金鑰>`（今天星期幾、天氣、最近 14 天任務與心得、最近收藏，不含照片與座標）。
  GPT 或 Codex 要幫你出任務、寫總結時，先讀這個再呼叫 `add_quest`。
- 寫入：`POST <API 網址>`，內容是 JSON，一定要帶 `action` 與 `key`
- 回應：`{ "ok": true, "result": …, "view": …, "state": …, "ai": true }` 或 `{ "ok": false, "error": "中文原因" }`

```bash
# 注意要加 -L，而且不要寫 -X POST（Apps Script 會轉址）
curl -L -H 'Content-Type: application/json' \
  -d '{"action":"add_quest","key":"<金鑰>","slot":"morning","title":"早起喝水曬太陽","normal":"喝一杯水，到陽台曬 10 分鐘","hard":"喝水後出門走 15 分鐘","lazy":"喝一杯水，在窗邊站 3 分鐘"}' \
  '<API 網址>'
```

| action | 必填 | 選填 | 說明 |
|---|---|---|---|
| `add_quest` | `slot`、`title` | `normal`、`hard`、`lazy`、`date`、`attr` | `slot`：`morning` 早起／`evening` 晚間／`explore` 北屯副本／`chore` 家務支線。`attr`：`body` 體魄／`radius` 半徑／`link` 連結／`order` 秩序／`craft` 本事。也可用 `quests: [...]` 一次開多張 |
| `complete_quest` | `id` | `tier`（`normal`／`hard`／`lazy`）、`note` | 只能結算今天的任務 |
| `log_metrics` | 至少一個數字 | `date`、`steps`、`sleep_hours`、`sleep_minutes`、`workout_minutes`、`daylight_minutes`、`screen_hours_week`、`final` | 同一天重複送會覆蓋 |
| `import_hevy_csv` | `csv`（整份文字） | | |
| `add_method` | `title`、`how` | `category`、`source` | 同標題會更新 |
| `add_reward` | `item`、`cost` | | |
| `redeem_reward` | `id`（或品項名稱） | | |
| `auto_event` | `type`（`app_open`／`app_close`／`wake`／`work_start`／`work_end`） | `app`（App 名稱，自己取） | 給捷徑自動回報用。打開到關閉的時間會累計成當天的螢幕分鐘數；`wake` 只記當天第一次；`work_start` 到 `work_end` 累計成當天工時 |
| `import_lifts` | `text`（一行一筆：`日期,動作,公斤,次數`） | | 每週貼上重量紀錄。只取臥推和划船每天最重的一組，重複貼不會多資料 |
| `set_purpose` | | `purpose`、`skills`（例如 `"英文口說、攝影"`，最多 5 項） | 改初衷、改想累積的能力。教練出任務和寫總結都會讀 |
| `set_week` | | `main_quest`、`boss_title`、`boss_target`、`boss_baseline` | 每週一設定本週唯一主線與週 Boss |
| `generate_quests` | | `slots`（例如 `["morning"]`） | 幫今天還沒有任務的時段出任務。有接 AI 用 AI，否則用備用題庫 |
| `reroll_quest` | `id` | | 換一張。每張只能換一次 |
| `add_collect` | 照片或一句話至少一個 | `photo_data`（`data:image/jpeg;base64,…`）、`note`、`name`、`category`、`lat`、`lng`、`quest_id` | 收一筆現實收藏。有座標會自動補天氣與地名；有照片會存雲端硬碟並請 AI 取名 |
| `ask_ai` | | `question`、`kind`（`weekly` 本週總結／`monthly` 上個月總結） | 教練的建議或總結，會存進 `insights` 表 |
| `set_memory` | `text` | | 改寫教練的長期觀察筆記（空字串＝清空） |

### Gemini 排程直接寫表的規則

在 `quests` 表最下面加一列，只填 `date`、`slot`、`title`、`normal`、`hard`、`lazy`，**`id` 和 `status` 留空**。
系統 15 分鐘內會自動補上流水號、設成 `open` 並推 LINE。`slot` 可以寫中文（早起／晚間／副本／家務）。
（接上內建 AI 之後通常不需要這個排程了，見上面「接上 AI」。）
不要改 `status` 表的數字，也不要動別人已經有 `id` 的列。

## 規則速查

- 稱號：Lv.1 脫網新手（0）→ Lv.2 台中拓荒者（100）→ Lv.3 破圈行者（250）→ Lv.4 現實掌控者（450）→ Lv.5 伏黑體質覺醒（700）
- 獎勵：超懶保底 ＋5／一般版 ＋10／進階版 ＋20（經驗與系統幣相同）；屬性各加 1／2／3
- 連勝：每天至少完成一張就算。連勝滿 3 天起經驗值 2 倍（系統幣不加倍）
- 過期：當天沒勾的任務隔天作廢，不堆疊
- 補考：有排任務卻整天 0 進度 → 隔天多一張 3 分鐘補考；當天賺的系統幣先鎖住，清掉補考才入帳，沒清就作廢
- 補考救連勝：只漏一天的話連勝先保留，隔天清掉補考就接回去（連今天一起算）；沒清才歸零。先清補考再做其他任務，才吃得到 2 倍
- 暖身：連漏 3 天 → 任務降成暖身版，完成任何一張就恢復
- 床單：滿 14 天自動開洗床單支線，滿 21 天亮紅燈；完成標題含「床單」的任務就重新計算
- 週 Boss：每週一血量回滿；回報螢幕時間會扣血，週日那筆達標才算打倒
- 屬性歸類：早起→秩序、晚間一三五→體魄（其餘晚間→連結）、北屯副本→半徑、家務→秩序；可用 `attr` 指定
- 現實收藏：每筆 ＋5 經驗（每天前 3 筆有經驗，之後照收但不加），「人」加連結、其他分類加半徑；不影響連勝與補考
- 隨機任務：AI 出題時會拿到今天的天氣、最近 14 天做過的任務（要求不重複）、最近的收藏，外加系統隨機抽的一張題目牌（共 20 種，例如「找一個有水的地方」）
- 不出太像的任務：AI 每次都會拿到「以前做完過的任務」（最多 80 個）和「去過的地方」（最多 60 個）清單。出完之後系統再比對標題，
  跟最近 60 天出過的、或半年內做完的太像（相似度 0.6 以上）就退回請 AI 重出一次，還是太像就改用備用題庫。重訓日的晚間任務例外
- 換一張：早起／晚間／北屯副本的任務各可以換一次，換來的那張不能再換；被換掉的不算漏
- 教練的記憶：平常 AI 只看得到最近 14 天的原始紀錄，更久以前的靠三樣東西：長期觀察筆記（每次總結時改寫，1,500 字以內）、
  最近 4 篇總結、最近 30 天的統計。問問題時如果你提到長期目標或喜好，它會在筆記後面多記一句
- 每日天氣：每天自動記一次當天天氣與高低溫到 `metrics` 表
