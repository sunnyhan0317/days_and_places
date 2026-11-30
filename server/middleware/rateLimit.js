// 簡易的記憶體內請求限制（以登入使用者為單位；未登入則用 IP）。
// 限制：只在單一伺服器行程內有效。Render 免費方案為單一實例，足夠；若日後擴充成多實例，需改用共用儲存（例如 Redis）。
function rateLimit({ windowMs, max, name }) {
  const hits = new Map(); // key -> { count, resetAt }
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, windowMs);
  timer.unref();

  return (req, res, next) => {
    const key = `${name}:${req.user ? String(req.user._id) : req.ip}`;
    const now = Date.now();
    let e = hits.get(key);
    if (!e || e.resetAt <= now) { e = { count: 0, resetAt: now + windowMs }; hits.set(key, e); }
    e.count += 1;
    if (e.count > max) {
      res.set('Retry-After', String(Math.ceil((e.resetAt - now) / 1000)));
      return res.status(429).json({ ok: false, code: 'RATE_LIMITED', message: '嘗試次數過多，請稍後再試。' });
    }
    next();
  };
}
module.exports = { rateLimit };
