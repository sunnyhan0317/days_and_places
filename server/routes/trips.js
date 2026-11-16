const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');
const { loadMembership, requireOwner } = require('../middleware/tripAccess');
const { createTrip, listTrips, getTrip, archiveTrip } = require('../controllers/tripController');

const router = express.Router();

// 本檔所有路由都必須登入。注意：網站端沒有任何「行程內容」的新增、修改、刪除 API。
router.use(requireAuth);

router.post('/', createTrip);
router.get('/', listTrips);
router.get('/:id', loadMembership, getTrip);
router.post('/:id/archive', loadMembership, requireOwner, archiveTrip);

module.exports = router;
