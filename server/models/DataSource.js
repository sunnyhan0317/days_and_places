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
    platformPermissionId: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('DataSource', schema);
