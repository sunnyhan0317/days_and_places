require('dotenv').config();

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 3000,
  mongodbUri: process.env.MONGODB_URI,
  sessionSecret: process.env.SESSION_SECRET,
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: process.env.GOOGLE_REDIRECT_URI,
  },
  // Phase 4A：只有實際呼叫 Apps Script 時才檢查，因此啟動時不強制
  appsScript: {
    url: process.env.APPS_SCRIPT_URL,
    hmacSecret: process.env.APPS_SCRIPT_HMAC_SECRET,
  },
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
