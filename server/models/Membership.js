const mongoose = require('mongoose');

const membershipSchema = new mongoose.Schema(
  {
    tripId: { type: mongoose.Schema.Types.ObjectId, ref: 'Trip', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['Owner', 'Editor', 'Viewer'], required: true },
    status: { type: String, enum: ['active', 'revoked'], default: 'active' },
    joinedAt: { type: Date, default: Date.now },
    revokedAt: { type: Date },
    // 離開的原因：owner＝被擁有者撤銷；left＝自己退出
    revokedReason: { type: String, enum: ['owner', 'left', ''], default: '' },
    // Phase 6：Google 試算表編輯權限的同步狀態（網站權限與試算表權限是兩件事，分開追蹤）
    sheetShareStatus: { type: String, enum: ['none', 'granted', 'failed', 'revoke_failed'], default: 'none' },
    sheetShareError: { type: String, default: '' },
    sheetPermissionId: { type: String, default: '' },
  },
  { timestamps: true }
);

// 同一使用者在同一旅行只會有一筆關係；被撤銷後重新加入是「更新同一筆」
membershipSchema.index({ tripId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1, status: 1 });

module.exports = mongoose.model('Membership', membershipSchema);
