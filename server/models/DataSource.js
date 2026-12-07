const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    tripId: { type: mongoose.Schema.Types.ObjectId, ref: 'Trip', required: true, unique: true },
    provider: { type: String, enum: ['google_sheets'], default: 'google_sheets' },
    spreadsheetId: { type: String, default: '' },
    connectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // 資料讀取狀態（pending 同時作為「建立中」的鎖）
    status: {
      type: String,
      enum: ['pending', 'active', 'not_found', 'schema_invalid', 'unreachable'],
      default: 'pending',
    },
    statusDetail: { type: String, default: '', maxlength: 500 },
    // Owner 的 Google 授權狀態（與資料讀取狀態分開，因為授權失效時，已分享給平台帳號的試算表仍可能讀得到）
    ownerAuthStatus: { type: String, enum: ['ok', 'revoked'], default: 'ok' },
    schemaVersion: { type: String, default: '' },
    lastVersion: { dataVersion: Number, scheduleRows: Number },
    lastSyncedAt: { type: Date },
    triggerInstalled: { type: Boolean, default: false },
    // 試算表功能：mapUrl = 是否有 map_url 欄位（false 可升級；null 表示該欄位被其他資料佔用，無法自動升級）
    // chinese = 工作表名稱與欄位標題是否已是中文（false 可升級）
    features: { mapUrl: { type: Boolean }, chinese: { type: Boolean } },
    platformPermissionId: { type: String, default: '' },
    // 平台帳號的編輯權限是否由本系統新增（解除連結時，只移除自己新增的權限）
    platformShareCreatedByUs: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('DataSource', schema);
