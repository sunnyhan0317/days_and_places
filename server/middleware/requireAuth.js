const User = require('../models/User');

// 所有私人 API 都必須通過這一關；權限判斷永遠在後端，不依賴前端
async function requireAuth(req, res, next) {
  try {
    const userId = req.session && req.session.userId;
    if (!userId) return res.status(401).json({ ok: false, code: 'UNAUTHENTICATED' });

    const user = await User.findById(userId);
    if (!user) {
      // Session 指向已不存在的使用者：清除之
      return req.session.destroy(() =>
        res.status(401).json({ ok: false, code: 'UNAUTHENTICATED' })
      );
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { requireAuth };
