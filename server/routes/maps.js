const express = require('express');
const env = require('../config/env');
const { requireAuth } = require('../middleware/requireAuth');

const router = express.Router();

// 提供前端地圖嵌入所需設定。Embed API 金鑰本來就會出現在瀏覽器，安全性靠 Google Cloud 的「網站來源限制」。
// 未設定金鑰時使用備用嵌入方式（provider = fallback）。
router.get('/config', requireAuth, (req, res) => {
  res.json({
    ok: true,
    provider: env.mapsEmbedApiKey ? 'embed-api' : 'fallback',
    key: env.mapsEmbedApiKey || null,
  });
});

module.exports = router;
