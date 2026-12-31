const path = require('path');
const express = require('express');
const { relaxScriptSrc } = require('./utils/csp');
const helmet = require('helmet');

const env = require('./config/env');
const { connectDB } = require('./config/db');
const { createSessionMiddleware } = require('./config/session');
const { originCheck } = require('./middleware/originCheck');
const { notFoundApi, errorHandler } = require('./middleware/errorHandler');

async function start() {
  await connectDB(); // Session Store 需要已連線的 MongoDB

  const app = express();

  // Render 等平台位於反向代理之後，Secure Cookie 需要這個設定
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Google Identity Services 以彈出視窗取得授權，預設的 same-origin 會讓它無法回傳結果
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'script-src': ["'self'", "'wasm-unsafe-eval'", 'https://cdn.jsdelivr.net', 'https://apis.google.com', 'https://accounts.google.com', 'https://webapi.amap.com', 'https://*.amap.com'],
          // 高德地圖（WebGL 向量地圖）會用 Web Worker（blob:）處理資料
          'worker-src': ["'self'", 'blob:'],
          'child-src': ["'self'", 'blob:'],
          // Google Picker 會用行內樣式定位視窗與設定清單大小，必須允許 'unsafe-inline'（僅限樣式，腳本仍嚴格限制來源）
          'style-src': ["'self'", 'https:', "'unsafe-inline'"],
          'frame-src': ["'self'", 'https://docs.google.com', 'https://accounts.google.com', 'https://content.googleapis.com', 'https://apis.google.com', 'https://www.google.com', 'https://maps.google.com'],
          'connect-src': ["'self'", 'https://*.amap.com', 'https://*.autonavi.com', 'blob:', 'https://accounts.google.com', 'https://apis.google.com', 'https://content.googleapis.com', 'https://www.googleapis.com'],
          'font-src': ["'self'", 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net'],
          'img-src': ["'self'", 'data:', 'https:'],
          'upgrade-insecure-requests': env.isProd ? [] : null,
        },
      },
    })
  );
  // 高德互動地圖需要較寬鬆的 script-src：只對旅行頁、且已設定高德 JS Key 時放寬，其餘頁面不變
  app.use((req, res, next) => {
    if (env.amapJsKey && (req.path === '/trip.html' || req.path === '/trip')) {
      const csp = res.getHeader('Content-Security-Policy');
      if (csp) res.setHeader('Content-Security-Policy', relaxScriptSrc(String(csp)));
    }
    next();
  });
  app.use(express.json({ limit: '100kb' }));

  // ---- API ----
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store'); // 私人資料不被瀏覽器快取
    next();
  });
  app.use('/api', createSessionMiddleware());
  app.use('/api', originCheck);

  app.use('/api/health', require('./routes/health'));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/users', require('./routes/users'));
  app.use('/api/trips', require('./routes/trips'));
  app.use('/api/google', require('./routes/google'));
  app.use('/api/invites', require('./routes/invites'));
  app.use('/api/requests', require('./routes/requests'));
  app.use('/api/maps', require('./routes/maps'));
  app.use('/api/amap-service', require('./routes/amapService'));
  app.use('/api', notFoundApi);

  // ---- 前端靜態檔 ----
  app.use(express.static(path.join(__dirname, '../client')));

  app.use(errorHandler);

  app.listen(env.port, () => console.log(`[server] http://localhost:${env.port}`));
}

start().catch((err) => {
  console.error('[startup] 啟動失敗：', err.message);
  process.exit(1);
});
