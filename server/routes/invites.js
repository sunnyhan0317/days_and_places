const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');
const { previewInvite, applyToJoin } = require('../controllers/joinController');
const { rateLimit } = require('../middleware/rateLimit');

// 邀請碼比連結短，必須限制嘗試次數，防止有人亂猜
const codeLimit = rateLimit({ name: 'invite-code', windowMs: 10 * 60 * 1000, max: 20 });

const router = express.Router();
router.use(requireAuth);
router.get('/code/:code', codeLimit, previewInvite);
router.post('/code/:code/requests', codeLimit, applyToJoin);
router.get('/:token', previewInvite);
router.post('/:token/requests', applyToJoin);

module.exports = router;
