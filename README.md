# Days & Places

以 Google Sheets 為行程資料來源，結合 Google Apps Script、MongoDB 與 Google OAuth 的多人協作旅行規劃網站。

## 目前進度
Phase 1：專案初始化（Express + MongoDB 連線 + 基本頁面骨架）

## 本機執行
```bash
npm install
cp .env.example .env     # 填入 MONGODB_URI
npm run dev
```
- 首頁：http://localhost:3000
- 健康檢查：http://localhost:3000/api/health（資料庫連上時回傳 `{"ok":true,...}`）

## 結構
- `client/`  前端（HTML/CSS/JS/Bootstrap），目前由 Express 一併提供
- `server/`  Express API、Mongoose 模型、服務
- `apps-script/`  Google Apps Script 專案（Phase 4）

## 安全提醒
`.env` 已列入 `.gitignore`，不可上傳 GitHub。
