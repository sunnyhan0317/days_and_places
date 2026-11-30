const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    // Google 提供的穩定識別碼（不會因信箱變更而改變）
    googleSub: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, trim: true, lowercase: true },
    // avatar 是目前實際顯示的頭像（Google 網址，或使用者上傳的小圖 data URL）。
    // googleAvatar 永遠記錄 Google 最新的頭像；avatarCustom 為 true 時，登入不會覆蓋 avatar。
    avatar: { type: String, default: '' },
    googleAvatar: { type: String, default: '' },
    avatarCustom: { type: Boolean, default: false },
    lastLoginAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
