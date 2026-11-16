const path = require('path');
const express = require('express');
const helmet = require('helmet');

const env = require('./config/env');
const { connectDB } = require('./config/db');
const { notFoundApi, errorHandler } = require('./middleware/errorHandler');

const app = express();

// Render 等平台位於反向代理之後，之後 Secure Cookie 需要這個設定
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
        // 開發環境為 http，避免被強制升級為 https
        'upgrade-insecure-requests': env.isProd ? [] : null,
      },
    },
  })
);
app.use(express.json({ limit: '100kb' }));

// ---- API ----
app.use('/api/health', require('./routes/health'));
app.use('/api', notFoundApi);

// ---- 前端靜態檔（同網域部署，之後可改為前後端分開部署）----
app.use(express.static(path.join(__dirname, '../client')));

app.use(errorHandler);

connectDB()
  .then(() => {
    app.listen(env.port, () => console.log(`[server] http://localhost:${env.port}`));
  })
  .catch((err) => {
    console.error('[db] 連線失敗：', err.message);
    process.exit(1);
  });

module.exports = app;
