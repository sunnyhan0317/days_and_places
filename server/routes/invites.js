const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');
const { previewInvite, applyToJoin } = require('../controllers/joinController');

const router = express.Router();
router.use(requireAuth);
router.get('/:token', previewInvite);
router.post('/:token/requests', applyToJoin);

module.exports = router;
