const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');
const { listAllPending } = require('../controllers/joinController');

const router = express.Router();
router.get('/pending', requireAuth, listAllPending);

module.exports = router;
