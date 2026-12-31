# Days & Places

多人協作旅行行程規劃網站。行程資料存放在 **Google Sheets**，由 **Google Apps Script** 負責驗證與時間衝突檢查；網站負責登入、成員與權限管理，並以時間軸與地圖唯讀呈現行程。

> 網站**不提供任何行程內容的新增、修改、刪除功能**（Owner、Editor、Viewer 皆同）。行程只能在 Google Sheets 編輯。

課程：計算機與雲端應用（個人作業）

## 架構
```
瀏覽器（僅持有 Session Cookie）
   │
Express（登入、成員身分、角色檢查）
   ├─ MongoDB Atlas：使用者、旅行、成員、加入申請、活動紀錄、加密後的授權
   ├─ Google OAuth 2.0 / Drive API：登入、建立試算表、分享權限
   └─ Apps Script Web App（HMAC 簽章）
          └─ Google Sheets：旅行資訊 / 行程 / 備註 / 系統設定
```

## 技術
| 項目 | 使用 |
|------|------|
| 前端 | HTML / CSS / JavaScript / Bootstrap 5 |
| 後端 | Node.js、Express、Mongoose |
| 資料庫 | MongoDB Atlas（只存使用者與權限，不存行程） |
| 驗證 | Google OAuth 2.0（state + PKCE、ID Token 驗證） |
| 行程資料 | Google Sheets + Google Apps Script |
| 權限同步 | Google Drive API |
| 地圖 | Google Maps URLs、Maps Embed API（選用） |
| 部署 | Render |

## 角色與加入流程
- **Owner**：建立旅行、連結試算表、產生邀請連結、審核申請、管理成員。
- **Editor**：網站可瀏覽；擁有 Google Sheets 編輯權限。
- **Viewer**：網站唯讀；沒有試算表編輯權限。

邀請連結 → 登入 → 送出申請（Pending）→ Owner 核准（指定 Editor／Viewer）或拒絕。被撤銷的成員必須重新申請。Owner 不能被改角色或撤銷。

## 加入方式
擁有者可以用「邀請連結」或「邀請碼」（8 碼，格式 ABCD-2345，在個人首頁輸入）邀請朋友。兩者綁在一起，重新產生或停用時同時失效；邀請碼的查詢有次數限制，防止亂猜。成員可以自己退出旅行；擁有者要退出前必須先轉移擁有權。擁有者可以在「成員與申請管理」看到完整的活動紀錄。

## 旅行資訊與試算表
- **試算表全中文**：工作表名稱（旅行資訊、行程、備註、系統設定）、欄位標題、交通方式選單都是中文。座標、地點代碼等系統用的欄位會隱藏，不需要也不應該手動填寫；位置只要在「Google 地圖連結」欄位貼上 Google Maps 地點連結，系統就會自動取得。
- **旅行基本資訊雙向同步**：試算表的「旅行資訊」是正式來源，網站每次讀取（頁面開著時每分鐘一次）都會把名稱、目的地、日期、介紹同步回網站。擁有者也可以在網站按「編輯旅行資訊」修改：會先寫入試算表，成功後才更新網站，失敗就都不改。景點與時間等**行程內容**仍然只能在 Google Sheets 修改。
- **移動時間不用自己估**：網站會向 Google 地圖（透過 Apps Script 內建的地圖服務，不需要 API 金鑰或付費）估算相鄰景點之間的移動時間，條件是兩個景點都有位置、且下一站填了交通方式。查不到或超過每日用量時就不顯示，不會用猜的數字代替。若估算的移動時間比兩站的間隔還長，會出現「移動時間可能不夠」的提醒。
- 舊的英文試算表仍然可以讀取；在旅行頁按「升級試算表」會改成中文，已填寫的內容不會被刪除或更動。

## 旅行手帳功能
- 旅行卡片與旅行頁顯示倒數（還有 N 天出發／旅行中・第 N 天／回憶）。
- 旅行期間的「今日行程」：現在在哪一站、下一站幾點、一鍵導航（需填開始／結束時間或停留時間）。
- 景點分類章：在 description 加上 `#餐飲 #景點 #住宿 #交通 #購物 #其他` 可指定，否則依名稱關鍵字推測；不需要新增試算表欄位。
- 天氣：每天顯示 Open-Meteo 預報（約未來兩週）。只由後端查詢，只送出四捨五入的座標（或目的地名稱），不含任何使用者資料。
- 首頁的「目前位置的天氣」：按下按鈕、允許瀏覽器定位後，就會顯示你所在地現在的天氣與未來兩天預報（每 30 分鐘更新）；導覽列也會出現小天氣。位置只在當下用來查天氣，不會儲存；後端先把座標四捨五入到約 10 公里的精度再查，回應也不含座標。結果快取 30 分鐘；Open-Meteo 被限流（HTTP 429）時自動改用挪威氣象局 MET Norway（需標示出處），都失敗時沿用 6 小時內的舊資料。定位不能用時只會顯示原因與「重試」按鈕，沒有手動輸入城市的功能。
- 右上角頭像選單：顯示帳號與信箱，可以編輯顯示名稱、上傳頭像（瀏覽器先縮成 160×160 小圖，存在資料庫）或改回 Google 頭像，以及登出。信箱由 Google 提供，不能修改。
- 旅行回顧頁：旅行結束後可看統計與每日摘要，並可列印；只加總有填寫的數值。

## 安全設計
- 前端沒有任何密鑰；Google Client Secret、Refresh Token、資料庫連線字串只存在後端。
- Refresh Token 以 AES-256-GCM 加密，並綁定擁有者 ID。
- 每個旅行 API 都由後端檢查成員身分與角色；非成員一律回 404。
- Apps Script 請求以 HMAC-SHA256 簽章，含時間窗、nonce 防重放與旅行綁定檢查。
- 邀請連結只存雜湊與密文；重新產生後舊連結立即失效。
- 網站權限優先於 Google 權限；Google 同步失敗會標示並可重試，也可用「檢查並同步」對帳。
- 加上 helmet（CSP）、Origin 檢查、HttpOnly／SameSite／Secure Cookie。

## 本機執行
```bash
npm install
cp .env.example .env    # 依說明填入各項設定
npm run dev             # http://localhost:3000
```
各環境變數的取得方式見 `.env.example`；Apps Script 的部署見 `apps-script/README.md`。

## 測試
```bash
npm test                # 協作邏輯測試 + 靜態安全檢查（不需連網）
```
手動驗收清單：`docs/TEST_CHECKLIST.md`

## 部署
見 `docs/DEPLOY.md` 與 `render.yaml`。

## 目錄
```
client/          前端頁面、JS、CSS
server/          routes、controllers、models、services、middleware、utils
apps-script/     Google Apps Script 原始碼（Code / SheetsService / Validation / MapLinks / Conflicts）
scripts/         測試與安全檢查
docs/            部署與驗收文件
```

## 已知限制
- Google OAuth 同意畫面為「測試中」，只有測試使用者清單內的帳號能登入（上限 100 人）。
- Render 免費方案閒置會休眠，首次開啟較慢。
- 地圖與時間軸為單向連動（時間軸 → 地圖）。
- Apps Script 在平台專用的 Google 帳號下執行，受 Google 每日配額限制。

## 版權
© 2026 Sunny Han. All rights reserved.（見 `LICENSE`）


## 高德地圖（選用）

- 旅行擁有者可在「編輯旅行資訊」把「地圖服務」改成高德：移動時間改向高德估算，景點卡片多一個「在高德地圖開啟」。預設仍是 Google。
- 需要在伺服器設定環境變數 `AMAP_KEY`（高德 Web 服務金鑰；金鑰只在後端使用，不會送到前端）。
- 高德使用 GCJ-02 座標：中國境內的 Google 地圖連結可直接使用；境外地點會有偏移，所以只建議用在中國境內的旅行。
- 這部分只用高德的路徑規劃與城市代碼查詢，行程內容仍只存在 Google Sheets。
- 網頁上的高德互動地圖需要另一把「Web 端（JS API）」Key（`AMAP_JS_KEY`）與其安全密鑰（`AMAP_JS_SECURITY_CODE`）。Key 依高德設計會出現在瀏覽器，請在高德後台設定網域白名單；安全密鑰只留在伺服器，需要簽署的請求經 `/api/amap-service` 代理補上，不會送到前端。沒有設定時，高德旅行的地圖會退回 Google 地圖。
- 地圖上景點之間是依順序連的虛線，不是實際道路路線。
