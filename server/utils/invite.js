const crypto = require('crypto');

// 192 位元隨機字串（48 個十六進位字元）。資料庫只用雜湊查詢；另存一份加密後的原文，讓 Owner 之後還能再看到連結
const newToken = () => crypto.randomBytes(24).toString('hex');
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const isTokenFormat = (token) => typeof token === 'string' && /^[0-9a-f]{48}$/.test(token);

module.exports = { newToken, hashToken, isTokenFormat };
