const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    // Google 提供的穩定識別碼（不會因信箱變更而改變）
    googleSub: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, trim: true, lowercase: true },
    avatar: { type: String, default: '' },
    lastLoginAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
