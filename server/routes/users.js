const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');

const router = express.Router();

// 只回傳前端需要的欄位（不含 googleSub）
router.get('/me', requireAuth, (req, res) => {
  const u = req.user;
  res.json({ ok: true, user: { id: u.id, name: u.name, email: u.email, avatar: u.avatar } });
});

const { myRequests } = require('../controllers/joinController');
router.get('/me/requests', requireAuth, myRequests);

module.exports = router;
