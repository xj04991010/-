# LIFE OS — 給 AI 開發助手的工作守則

**初衷（所有設計都要回到這三件事）：工作和生活要平衡；工作以外累積可以隨時帶走、用得上的能力；把生活過好。**

LIFE OS 是個人用的「現實升級系統」：把重訓、早起、北屯探索、家務做成任務，完成拿經驗值與系統幣。
資料放在 Google Sheets，後端是 Google Apps Script，前端是手機 PWA。

## 目前狀態

| 部分 | 檔案 | 狀態 |
|---|---|---|
| 遊戲規則引擎（含現實收藏、隨機任務、給 AI 的題目） | `web/engine.js`（= `apps-script/Engine.gs`） | 完成，有測試 |
| 後端 API | `apps-script/Code.gs` | 完成，有測試 |
| AI、天氣、地名、照片 | `apps-script/Ai.gs` | 完成，有模擬測試 |
| 前端資料層（含拍照、定位、帳號密碼登入） | `web/api.js`、`web/config.js` | 完成 |
| 圖示 | `web/icons.js`（Lucide） | 完成 |
| 遊戲風圖表元件（關卡地圖、集章本、魔王血條、徽章牆、吉祥物） | `web/charts.js`，示範頁 `docs/charts-preview.html` | 完成 |
| **前端畫面** | `web/index.html`、`web/styles.css`、`web/app.js`、PWA 檔案 | **待製作，規格見 `docs/FRONTEND_BRIEF.md`** |

## 不能違反的規則

1. **不要改遊戲規則。** `web/engine.js`、`apps-script/Engine.gs`、`apps-script/Code.gs`、`apps-script/Ai.gs`、`web/api.js`、`web/charts.js` 的行為已經定案。
   畫面需要的資料如果真的缺，先在回覆裡說明缺什麼，不要自己改規則或在畫面裡重算一套。
2. `web/engine.js` 和 `apps-script/Engine.gs` 必須一模一樣。若獲准修改引擎，改 `web/engine.js` 後跑 `npm run sync`。
3. 改完任何東西都要跑 `npm test`，必須全過。
4. 前端不用框架、不用打包工具、不連外部 CDN：純 HTML＋CSS＋JavaScript，檔案放進 `web/` 就能直接部署成靜態網站。
5. 畫面上所有文字用**繁體中文大白話**。禁用生硬名詞（例如「同步失敗」要寫成「連不上伺服器，請檢查網路」）。
6. 範圍只有「總控面板＋任務系統＋現實收藏」。不要做重訓紀錄功能（那是 Hevy 的事），不要做多條主線或目標樹。
   這不是套版軟體：任務由 AI 依當天狀況出題，畫面文案也不要寫死成固定的勵志句子。
7. 資料以「自動進來」為主：不要新增要使用者手動填數字或貼資料的畫面（清單見 `docs/AUTOMATION.md`）。
8. 視覺是可愛的冒險遊戲風（規格見 `docs/FRONTEND_BRIEF.md` 第 4 節）。吉祥物是原創的「小屯」，不要使用或模仿任何現有遊戲的角色與圖案。
9. 金鑰不可寫進程式碼或提交進 git。API 網址與金鑰只存在使用者手機的 localStorage（`web/api.js` 已處理）；
   AI 金鑰只放在 Apps Script 的指令碼屬性，前端永遠不直接呼叫 AI。

## 常用指令

```bash
npm test          # 跑全部測試（引擎 + 模擬 Google 服務的 API 測試）
npm run serve     # 本機預覽：http://localhost:8787 （沒填 API 設定時自動進試玩模式）
npm run sync      # 把 web/engine.js 複製成 apps-script/Engine.gs
```
