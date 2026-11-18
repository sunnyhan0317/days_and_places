const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');
const { loadMembership, requireOwner } = require('../middleware/tripAccess');
const { createTrip, listTrips, getTrip, archiveTrip } = require('../controllers/tripController');
const { getDataSource, createDataSource } = require('../controllers/dataSourceController');
const { getSchedule, getNotes } = require('../controllers/scheduleController');

const router = express.Router();

// 本檔所有路由都必須登入。網站端沒有任何「行程內容」的新增、修改、刪除 API，
// 行程只能在 Google Sheets 修改，網站只負責讀取與顯示。
router.use(requireAuth);

router.post('/', createTrip);
router.get('/', listTrips);
router.get('/:id', loadMembership, getTrip);
router.post('/:id/archive', loadMembership, requireOwner, archiveTrip);

// 資料來源（Google Sheets 連結管理，僅 Owner）
router.get('/:id/data-source', loadMembership, requireOwner, getDataSource);
router.post('/:id/data-source', loadMembership, requireOwner, createDataSource);

// 讀取行程與備註（所有有效成員，唯讀）
router.get('/:id/schedule', loadMembership, getSchedule);
router.get('/:id/notes', loadMembership, getNotes);

module.exports = router;
