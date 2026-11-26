# 閃耀體態 v2（shine-body-v2）

**閃耀體態 AI 飲食卡路里管家** — 專為單人日常使用設計的繁體中文（zh-TW）行動優先 PWA，整合體重趨勢、飲食熱量、運動消耗與 Cloudflare Workers AI 食物辨識。

## 功能特色

- **個人存取碼登入（`/login`）**：以常數時間比對存取碼並簽發 HMAC-SHA256 `HttpOnly; Secure; SameSite=Strict` Cookie（30 天效期），搭配登入速率限制與 CSRF `Origin` 驗證。
- **體重追蹤**：新增 / 編輯 / 刪除體重（25–300 kg 驗證）、最新體重與較首筆變化、目標體重參考線與原生 SVG 趨勢折線圖。
- **飲食紀錄**：依「早餐 / 午餐 / 晚餐 / 點心」分類記錄熱量、三大營養素（選填）與備註，對照每日熱量目標。
- **運動紀錄**：內建「快走 / 跑步 / 瑜伽 / 其他」與簡易 MET 熱量消耗估算，自動計入每日淨熱量（攝取 − 運動）。
- **AI 食物分析**：
  - **拍照 / 從相簿選**：提供「拍照」與「從相簿選」雙操作（支援 iPhone HEIC 自動轉 JPEG），前端自動縮放至最長邊 1024px JPEG，透過 Workers AI 視覺模型辨識餐點名稱、分項明細、熱量與營養素，並具備多模型備援與穩健 JSON 抽取。
  - **文字描述**：輸入餐點描述即可估算分項明細與總營養素，支援微調各項克數／熱量與「份數 / 人數」分食除法後再加入餐別。
- **離線優先同步與雲端備份**：支援離線記錄、跨裝置 LWW 合併、頁面關閉 `keepalive` 推送、自動快照備份與一鍵還原。

---

## 系統架構與同步設計

### 技術堆疊

- **前端**：Vite + React 19 + TypeScript + Tailwind CSS v4 + PWA（`manifest.webmanifest` + 離線 App Shell `sw.js`，絕不快取 `/api/*`）。
- **後端**：單一 Cloudflare Worker（`worker/index.ts`），靜態資源由 `ASSETS` 綁定提供（SPA fallback），`/api/*` 優先進入 Worker。
- **持久化儲存**：單一 Durable Object 實例（`idFromName("default")`，類別 `ShineStore`）搭配 SQLite 儲存（`ctx.storage.sql`）：
  - `records(id, kind, updated_at, deleted, data)`
  - `record_versions(id, version)`
  - `meta(key, value)`（儲存遞增整數 `version`）
  - `backups(id, created_at, version, payload)`
- **速率限制**：`LOGIN_LIMITER`（每 60 秒 5 次）與 `AI_LIMITER`（每 60 秒 20 次）。
- **目錄結構**：
  - `src/`：前端 React SPA 與同步引擎
  - `worker/`：Cloudflare Worker API、安全驗證、AI 串接與 `ShineStore` Durable Object
  - `shared/`：前後端共用的型別定義、LWW 合併演算法（`shared/merge.ts`）與資料驗證（`shared/validation.ts`）
  - `tests/`：Vitest 單元測試（無需網路）

### 資料模型與 LWW 同步機制

1. 每筆資料（體重、飲食、運動、設定）皆具備 `id`（UUID）、`updatedAt`（毫秒時間戳）、`deleted`（墓碑布林值）與 `data`。
2. **軟刪除（Tombstone）**：本機刪除僅標記 `deleted: true` 並更新 `updatedAt`，同步前絕不物理移除，避免跨裝置復活已刪除資料。
3. **本機持久髒資料（`dirtyIds`）**：本機 `localStorage` 同時保存 `records`、`dirtyIds` 與 `serverVersion`，重新整理或離線後仍完整保留未上傳變更；於 `pagehide` / `visibilitychange (hidden)` 時透過 `fetch(..., { keepalive: true })` 嘗試立即推送。
4. **逐筆 Last-Writer-Wins 合併（`shared/merge.ts`）**：
   - 以 `updatedAt` 較大者勝出；若時間戳相同，則 `deleted: true` 勝出（確保刪除不復活）。
   - 未上傳的本機較新變更絕不會被較舊的雲端資料覆蓋；雙裝置同時新增不同紀錄皆會保留。
5. **版本衝突處理（`POST /api/sync`）**：
   - 請求攜帶 `{ baseVersion, changes }`，DO 於單一交易中原子執行 LWW 合併並遞增 `version`。
   - 若 `baseVersion !== currentVersion`，伺服器仍原子完成合併並回傳 `409` 與 `{ version, records }`（自 `baseVersion` 以來的伺服器變更），前端合併後再視需要重試推送。

### 自動備份、還原與清除機制

- **自動備份**：每次寫入前若距離上次快照超過 6 小時，自動將全部紀錄快照至 `backups` 資料表，保留最新 **30 份**。
- **備份列表與還原**：於「設定」頁面可檢視雲端快照列表（`GET /api/backups`）並還原指定快照（`POST /api/backups/:id/restore`）；還原前會先備份當前狀態並遞增版本。
- **本機匯出**：支援「下載備份 JSON」將本機資料匯出保存。
- **分離式清除**：
  - **清除本機資料**：僅清除瀏覽器 `localStorage` 並重新從雲端拉取。
  - **清除雲端資料**：兩段式確認（須手動輸入 `清除雲端`），呼叫 `POST /api/clear-cloud`，系統會先建立雲端備份，再寫入墓碑標記並遞增版本，讓其他裝置也能同步得知清除。

---

## 本機開發設定

### 1. 安裝相依套件

```bash
npm ci
```

### 2. 建立本機密鑰檔 `.dev.vars`

複製範例檔案並填入自訂存取碼與高強度隨機金鑰（請勿提交 `.dev.vars` 至版控）：

```bash
cp .dev.vars.example .dev.vars
```

`.dev.vars` 範例內容：

```env
APP_ACCESS_CODE=your-personal-access-code
SESSION_SECRET=replace-with-a-long-random-secret-at-least-32-chars
```

### 3. 啟動開發環境

開啟兩個終端機視窗分別啟動 Worker 與 Vite 前端（Vite 會自動將 `/api/*` 代理至 `http://127.0.0.1:8787`）：

```bash
# 終端機 1：啟動本機 Cloudflare Worker + Durable Object
npm run dev:worker

# 終端機 2：啟動前端開發伺服器
npm run dev
```

### 4. 型別檢查、測試與建置

```bash
npm run lint
npm test
npm run build
```

---

## Cloudflare 部署方式

### 1. 設定線上 Secrets（僅需首次設定）

```bash
npx wrangler secret put APP_ACCESS_CODE
npx wrangler secret put SESSION_SECRET
```

### 2. 建置並部署

```bash
npm run deploy
```

> `npm run deploy` 會先執行 `vite build` 產出靜態檔案至 `dist/client`，再由 `wrangler deploy` 上傳 Worker、`ShineStore` SQLite Durable Object 遷移與靜態資產。
