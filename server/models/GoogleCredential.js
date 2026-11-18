const mongoose = require('mongoose');

// 只允許後端存取。refreshTokenEnc 預設不會被查詢出來，必須明確 select('+refreshTokenEnc')
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    refreshTokenEnc: { type: String, required: true, select: false },
    scopes: [String],
    status: { type: String, enum: ['active', 'invalid', 'revoked'], default: 'active' },
    grantedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model('GoogleCredential', schema);
