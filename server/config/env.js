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
    // Picker 的 appId 就是 Cloud 專案編號，也是用戶端 ID 開頭的數字；可用 GOOGLE_PROJECT_NUMBER 覆寫
    projectNumber: (() => {
      const n = process.env.GOOGLE_PROJECT_NUMBER || String(process.env.GOOGLE_CLIENT_ID || '').split('-')[0];
      return /^\d{6,}$/.test(n) ? n : '';
    })(),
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
  pickerApiKey: process.env.PICKER_API_KEY,
  // 選填：Google Maps Embed API 金鑰。未設定時地圖使用備用嵌入方式
  mapsEmbedApiKey: process.env.MAPS_EMBED_API_KEY,
  // 選填：高德地圖「Web 服務」金鑰（只在伺服器使用，不送到前端）。未設定時，選了高德的旅行不會顯示移動時間
  amapKey: process.env.AMAP_KEY,
  // 選填：高德「Web 端（JS API）」Key 與安全密鑰，用來在網頁上顯示高德互動地圖。
  // JS API 的 Key 依高德設計會出現在瀏覽器（靠網域白名單限制）；安全密鑰只留在伺服器，由代理補上。
  amapJsKey: process.env.AMAP_JS_KEY,
  amapJsSecurityCode: process.env.AMAP_JS_SECURITY_CODE,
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

// production 檢查：正式環境的回呼網址必須是 https，且不可指向 localhost（否則登入會失敗）
if (env.isProd) {
  const bad = [['GOOGLE_REDIRECT_URI', env.google.redirectUri], ['GOOGLE_SHEETS_REDIRECT_URI', env.google.sheetsRedirectUri]].filter(([, v]) => {
    try { const u = new URL(v); return u.protocol !== 'https:' || /^(localhost|127\.)/.test(u.hostname); } catch (e) { return true; }
  });
  if (bad.length) {
    console.error(`[env] 正式環境的 ${bad.map(([k]) => k).join('、')} 必須是 https 的正式網址（不可為 localhost）`);
    console.error('[env] 目前 NODE_ENV=production。若你是在本機執行，請把 NODE_ENV 改成 development（檢查 .env，以及 PowerShell 是否設過 $env:NODE_ENV）。');
    process.exit(1);
  }
}

module.exports = env;
