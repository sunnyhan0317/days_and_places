const mongoose = require('mongoose');

// 日期一律用 "YYYY-MM-DD" 字串儲存，與 Google Sheets 格式一致，避免時區造成日期偏移
// 注意：title / destination / 日期 / description 目前只是「顯示快取」，
// Phase 4 之後旅行內容的正式來源是 Google Sheets 的 TripInfo
const tripSchema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    destination: { type: String, required: true, trim: true, maxlength: 80 },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    description: { type: String, default: '', trim: true, maxlength: 1000 },
    coverUrl: { type: String, default: '', trim: true, maxlength: 500 },
    // Owner 在建立時選擇的 Sheets 方式，Phase 4 才會實際執行
    sheetMode: { type: String, enum: ['new', 'existing'], required: true },
    status: { type: String, enum: ['active', 'archived', 'deleted'], default: 'active' },
    // Phase 6：邀請連結。只存雜湊用於比對；加密後的原文供 Owner 重新查看連結（見 invite.js / crypto.js）
    inviteEnabled: { type: Boolean, default: false },
    inviteTokenHash: { type: String, unique: true, sparse: true, select: false },
    inviteTokenEnc: { type: String, select: false },
    // 邀請碼（與邀請連結同時啟用、同時失效）。存 HMAC 供查詢，加密原文供 Owner 查看
    inviteCodeHash: { type: String, unique: true, sparse: true, select: false },
    inviteCodeEnc: { type: String, select: false },
  },
  { timestamps: true }
);

tripSchema.index({ ownerId: 1, status: 1 });

module.exports = mongoose.model('Trip', tripSchema);
