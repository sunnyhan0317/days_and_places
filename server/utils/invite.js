const crypto = require('crypto');
const env = require('../config/env');

// 邀請連結：192 位元隨機字串（48 個十六進位字元）。資料庫只用雜湊查詢；另存一份加密後的原文，讓 Owner 之後還能再看到連結
const newToken = () => crypto.randomBytes(24).toString('hex');
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const isTokenFormat = (token) => typeof token === 'string' && /^[0-9a-f]{48}$/.test(token);

// 邀請碼：8 碼，字母表去掉容易混淆的 0 O 1 I L，約 8.5 × 10^11 種組合，顯示成 XXXX-XXXX 方便口頭或打字分享。
// 因為比連結短，查詢端一定要限制嘗試次數（見 middleware/rateLimit.js），資料庫存的是帶金鑰的 HMAC，資料外洩也無法離線枚舉。
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 8 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
const normalizeCode = (input) => String(input || '').toUpperCase().replace(/[\s-]/g, '');
const isCodeFormat = (code) => new RegExp(`^[${CODE_ALPHABET}]{8}$`).test(code);
const formatCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;
const hashCode = (code) => crypto.createHmac('sha256', `${env.sessionSecret}:invite-code`).update(code).digest('hex');

module.exports = { newToken, hashToken, isTokenFormat, newCode, normalizeCode, isCodeFormat, formatCode, hashCode };
