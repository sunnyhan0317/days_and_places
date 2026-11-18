require('dotenv').config();

const redirectUri = process.env.GOOGLE_REDIRECT_URI;

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 3000,
  mongodbUri: process.env.MONGODB_URI,
  sessionSecret: process.env.SESSION_SECRET,
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri,
    // Owner 授權 Sheets 的回呼網址；未設定時由登入回呼網址的網域推算
    sheetsRedirectUri:
      process.env.GOOGLE_SHEETS_REDIRECT_URI ||
      (redirectUri ? new URL('/api/google/callback', redirectUri).toString() : undefined),
  },
  appsScript: {
    url: process.env.APPS_SCRIPT_URL,
    hmacSecret: process.env.APPS_SCRIPT_HMAC_SECRET,
  },
  tokenEncKey: process.env.TOKEN_ENC_KEY,
  platformEmail: (process.env.PLATFORM_GOOGLE_EMAIL || '').trim().toLowerCase(),
};
env.isProd = env.nodeEnv === 'production';

const required = {
  MONGODB_URI: env.mongodbUri,
  SESSION_SECRET: env.sessionSecret,
  GOOGLE_CLIENT_ID: env.google.clientId,
  GOOGLE_CLIENT_SECRET: env.google.clientSecret,
  GOOGLE_REDIRECT_URI: env.google.redirectUri,
};
const missing = Object.keys(required).filter((k) => !required[k]);
if (missing.length) {
  console.error(`[env] 缺少必要環境變數：${missing.join(', ')}（請參考 .env.example）`);
  process.exit(1);
}
if (env.sessionSecret.length < 32) {
  console.error('[env] SESSION_SECRET 太短，請使用至少 32 字元的隨機字串');
  process.exit(1);
}

module.exports = env;
