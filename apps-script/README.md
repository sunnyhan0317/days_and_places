# Days & Places - Apps Script

由「平台專用 Google 帳號」建立並部署。檔案：`Code.gs`、`SheetsService.gs`、`Validation.gs`、`appsscript.json`。

## Actions

| action | 用途 |
|---|---|
| ping | 連線測試，不接觸任何試算表 |
| validateSheet | 檢查試算表格式（不修改） |
| initSheet | 補建缺少的工作表、格式、驗證、初始資料、觸發器 |
| getVersion | 輕量版本檢查 |
| getAll | 讀取 TripInfo / Schedule / Notes / Settings，回傳 JSON |
| installTrigger / removeTrigger | 安裝或移除 onEdit、onChange 觸發器 |

## 安全
- 每個請求都需 HMAC-SHA256 簽章（含時間戳、nonce、action、spreadsheetId、payload）
- 時間戳誤差上限 5 分鐘，nonce 只能使用一次
- 除 ping / initSheet / validateSheet 外，讀取前都會比對試算表 Settings 的 trip_id
- 密鑰存放於指令碼屬性 `HMAC_SECRET`

## 更新程式後
Web App 只執行「已部署的版本」。修改程式後必須：部署 → 管理部署作業 → 編輯 → 版本選「新版本」→ 部署。網址不會變。
