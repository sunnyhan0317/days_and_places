# 部署到 Render

把 `<你的網址>` 換成 Render 配給你的網址，例如 `https://days-and-places.onrender.com`。

## 1. 推上 GitHub
```bash
git add . && git commit -m "Phase 7" && git push
```
確認 repo 裡沒有 `.env`（`npm run audit` 會檢查）。

## 2. MongoDB Atlas
Network Access 加入 `0.0.0.0/0`。Render 免費方案沒有固定 IP，無法只開單一 IP。資料庫仍受帳號密碼保護，請使用高強度密碼。

## 3. 建立 Render 服務
1. Render → New → Blueprint → 選這個 repo（會讀取 `render.yaml`），或 New → Web Service 手動設定：Build `npm install`、Start `npm start`。
2. Environment 填入 `render.yaml` 列出的每個變數，值沿用本機 `.env`，但下列三項要改：
   - `NODE_ENV=production`
   - `GOOGLE_REDIRECT_URI=<你的網址>/api/auth/google/callback`
   - `GOOGLE_SHEETS_REDIRECT_URI=<你的網址>/api/google/callback`
3. `SESSION_SECRET`、`TOKEN_ENC_KEY` 建議沿用本機的值。若換了 `TOKEN_ENC_KEY`，所有已儲存的 Sheets 授權會失效，Owner 要重新授權，邀請連結也要重新產生。

## 4. Google Cloud 設定
- OAuth 用戶端 → 已授權的重新導向 URI 加入上面兩個網址。
- OAuth 用戶端 → 已授權的 JavaScript 來源加入 `<你的網址>`（Picker 需要）。
- `PICKER_API_KEY` 的網站限制加入 `<你的網址>/*`。
- `MAPS_EMBED_API_KEY`（若有用）的網站限制也加入 `<你的網址>/*`。
- OAuth 同意畫面維持「測試中」，展示用的帳號都要在測試使用者清單內。

## 5. 驗證
- 開 `<你的網址>/api/health`，應回 `{"ok":true,"db":"connected"}`。
- 依 `docs/TEST_CHECKLIST.md` 走一輪。

## 注意
- 免費方案閒置約 15 分鐘會休眠，第一次開啟需等數十秒。展示前先開一次網站。
- 啟動時若 production 的回呼網址不是 https 或指向 localhost，伺服器會直接報錯停止，避免登入出問題。
