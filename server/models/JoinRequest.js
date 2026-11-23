const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    tripId: { type: mongoose.Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    message: { type: String, default: '', trim: true, maxlength: 200 },
    status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Revoked'], default: 'Pending' },
    assignedRole: { type: String, enum: ['Editor', 'Viewer'] },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
  },
  { timestamps: true }
);

// 同一個人對同一個旅行同時只能有一筆待審核申請（資料庫層級保證，避免重複送出或同時送出）
schema.index({ tripId: 1, userId: 1 }, { unique: true, partialFilterExpression: { status: 'Pending' } });
schema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('JoinRequest', schema);
