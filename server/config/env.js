require('dotenv').config();

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 3000,
  mongodbUri: process.env.MONGODB_URI,
};
env.isProd = env.nodeEnv === 'production';

// Phase 1 只強制要求資料庫連線字串；其他變數在對應階段才檢查
const required = { MONGODB_URI: env.mongodbUri };
const missing = Object.keys(required).filter((k) => !required[k]);
if (missing.length) {
  console.error(`[env] 缺少必要環境變數：${missing.join(', ')}（請參考 .env.example）`);
  process.exit(1);
}

module.exports = env;
