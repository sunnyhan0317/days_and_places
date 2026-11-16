// 對會改變狀態的請求（POST/PUT/PATCH/DELETE）檢查 Origin，補強 SameSite 的 CSRF 防護
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function originCheck(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next(); // 非瀏覽器請求（無 Origin）無 Cookie 風險，由後續驗證處理
  try {
    if (new URL(origin).host === req.get('host')) return next();
  } catch (e) {
    /* 落入下方拒絕 */
  }
  return res.status(403).json({ ok: false, code: 'BAD_ORIGIN' });
}

module.exports = { originCheck };
