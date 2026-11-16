const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();
const STATES = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };

// 僅回報狀態，不洩漏連線字串或錯誤細節
router.get('/', (req, res) => {
  const db = STATES[mongoose.connection.readyState] || 'unknown';
  res.status(db === 'connected' ? 200 : 503).json({
    ok: db === 'connected',
    service: 'days-and-places',
    db,
    time: new Date().toISOString(),
  });
});

module.exports = router;
