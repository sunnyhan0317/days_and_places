const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');

const { rateLimit } = require('../middleware/rateLimit');
const { updateMe, weatherHere, publicUser } = require('../controllers/profileController');

const router = express.Router();

// 只回傳前端需要的欄位（不含 googleSub）
router.get('/me', requireAuth, (req, res) => {
  res.json({ ok: true, user: publicUser(req.user) });
});

router.patch('/me', requireAuth, updateMe);

// 目前位置的天氣：座標由瀏覽器定位取得；後端驗證範圍、四捨五入後才呼叫 Open-Meteo，回應不含座標
const hereLimit = rateLimit({ name: 'weather-here', windowMs: 60000, max: 20 });
router.get('/me/weather', requireAuth, hereLimit, weatherHere);

const { myRequests } = require('../controllers/joinController');
router.get('/me/requests', requireAuth, myRequests);

module.exports = router;
