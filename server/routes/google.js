const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');
const { connect, callback, disconnect } = require('../controllers/googleAuthController');

const router = express.Router();
router.use(requireAuth);

router.get('/connect', connect);
router.get('/callback', callback);
router.post('/disconnect', disconnect);

module.exports = router;
