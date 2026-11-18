const crypto = require('crypto');
const env = require('../config/env');

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.code = 'NOT_CONFIGURED';
  }
}

function getKey() {
  const raw = env.tokenEncKey;
  if (!raw) throw new ConfigError('尚未設定 TOKEN_ENC_KEY');
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new ConfigError('TOKEN_ENC_KEY 必須是 32 位元組（64 個十六進位字元）');
  return key;
}

const b64 = (buf) => buf.toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url');

// AES-256-GCM。aad 綁定擁有者 ID，密文被搬到其他使用者的紀錄就無法解密
function encrypt(plain, aad) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  cipher.setAAD(Buffer.from(String(aad)));
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', b64(iv), b64(cipher.getAuthTag()), b64(ct)].join('.');
}

function decrypt(blob, aad) {
  const [v, iv, tag, ct] = String(blob).split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('密文格式錯誤');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), unb64(iv));
  decipher.setAAD(Buffer.from(String(aad)));
  decipher.setAuthTag(unb64(tag));
  return Buffer.concat([decipher.update(unb64(ct)), decipher.final()]).toString('utf8');
}

function assertCryptoReady() {
  getKey();
}

module.exports = { encrypt, decrypt, assertCryptoReady, ConfigError };
