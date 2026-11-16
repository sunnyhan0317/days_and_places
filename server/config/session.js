const session = require('express-session');
const MongoStore = require('connect-mongo');
const mongoose = require('mongoose');
const env = require('./env');

const SESSION_COOKIE = 'dp.sid';
const SESSION_DAYS = 7;

// 必須在 MongoDB 連線成功之後呼叫
function createSessionMiddleware() {
  return session({
    name: SESSION_COOKIE,
    secret: env.sessionSecret,
    resave: false,
    saveUninitialized: false, // 只有真正寫入資料（登入流程）才建立 Session
    store: MongoStore.create({
      client: mongoose.connection.getClient(),
      collectionName: 'sessions',
      ttl: SESSION_DAYS * 24 * 60 * 60,
    }),
    cookie: {
      httpOnly: true,                 // JS 無法讀取
      secure: env.isProd,             // 正式環境僅 HTTPS（需 trust proxy）
      sameSite: 'lax',                // 降低 CSRF 風險，仍允許 Google 導回
      maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
    },
  });
}

module.exports = { createSessionMiddleware, SESSION_COOKIE };
