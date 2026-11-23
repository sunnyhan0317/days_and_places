// 流程中「預期內」的失敗：丟出後由控制器轉成對使用者友善的回應
class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || {};
  }
}

function sendHttpError(res, err) {
  res.status(err.status).json({ ok: false, code: err.code, message: err.message, ...err.extra });
}

module.exports = { HttpError, sendHttpError };
