const env = require('../config/env');

function notFoundApi(req, res) {
  res.status(404).json({ ok: false, code: 'NOT_FOUND' });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  console.error('[error]', err);
  res.status(err.status || 500).json({
    ok: false,
    code: 'SERVER_ERROR',
    message: env.isProd ? '伺服器發生錯誤' : err.message,
  });
}

module.exports = { notFoundApi, errorHandler };
