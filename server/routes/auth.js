const express = require('express');
const { startGoogleLogin, googleCallback, logout } = require('../controllers/authController');

const router = express.Router();
router.get('/google', startGoogleLogin);
router.get('/google/callback', googleCallback);
router.post('/logout', logout);

module.exports = router;
