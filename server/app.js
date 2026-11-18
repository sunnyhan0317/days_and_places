const path = require('path');
const express = require('express');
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
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'script-src': ["'self'", 'https://cdn.jsdelivr.net'],
          'style-src': ["'self'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
          'font-src': ["'self'", 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net'],
          'img-src': ["'self'", 'data:', 'https:'],
          'upgrade-insecure-requests': env.isProd ? [] : null,
        },
      },
    })
  );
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
