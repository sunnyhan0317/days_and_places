const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');
const { loadMembership, requireOwner } = require('../middleware/tripAccess');
const { createTrip, listTrips, getTrip, updateTrip, archiveTrip, listArchived, restoreTrip, deleteTrip } = require('../controllers/tripController');
const { getDataSource, createDataSource, linkDataSource, unlinkDataSource, upgradeDataSource } = require('../controllers/dataSourceController');
const { getSchedule, getNotes, getTripWeather, getTripTravel } = require('../controllers/scheduleController');
const { rateLimit } = require('../middleware/rateLimit');
const weatherLimit = rateLimit({ name: 'weather', windowMs: 60 * 1000, max: 20 });
const travelLimit = rateLimit({ name: 'travel', windowMs: 60 * 1000, max: 6 });
const { listMembers, listMembersAdmin, changeRole, revokeMember, retryShare, syncPermissions, leaveTrip, transferOwnership, listActivity } = require('../controllers/memberController');
const join = require('../controllers/joinController');
const { uploadCover, getCover, deleteCover, MAX_BYTES } = require('../controllers/coverController');
const rawImage = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: MAX_BYTES });

const router = express.Router();

// 本檔所有路由都必須登入。網站端沒有任何「行程內容」（景點、時間、備註）的新增、修改、刪除 API，
// 行程只能在 Google Sheets 修改，網站只負責讀取與顯示。
// 唯一能由網站修改的是「旅行基本資訊」（名稱、目的地、日期、介紹、封面），僅 Owner，且會同步寫回試算表。
router.use(requireAuth);

router.post('/', createTrip);
router.get('/', listTrips);
router.get('/archived', listArchived); // 必須放在 /:id 之前
router.get('/:id', loadMembership, getTrip);
// 修改旅行基本資訊（僅 Owner）。這不是行程內容；行程仍只能在 Google Sheets 修改
router.patch('/:id', loadMembership, requireOwner, updateTrip);
// 封面圖片：成員可看，僅 Owner 可上傳／移除（旅行基本資訊，不是行程內容）
router.get('/:id/cover', loadMembership, getCover);
router.put('/:id/cover', loadMembership, requireOwner, rawImage, uploadCover);
router.delete('/:id/cover', loadMembership, requireOwner, deleteCover);
// 已封存的旅行：由控制器自行確認「是 Owner 且旅行已封存」，其他人一律 404
router.post('/:id/restore', restoreTrip);
router.delete('/:id', deleteTrip);
router.post('/:id/archive', loadMembership, requireOwner, archiveTrip);

// 資料來源（Google Sheets 連結管理，僅 Owner）
router.get('/:id/data-source', loadMembership, requireOwner, getDataSource);
router.post('/:id/data-source', loadMembership, requireOwner, createDataSource);
router.post('/:id/data-source/link', loadMembership, requireOwner, linkDataSource);
router.delete('/:id/data-source', loadMembership, requireOwner, unlinkDataSource);
router.post('/:id/data-source/upgrade', loadMembership, requireOwner, upgradeDataSource);

// 讀取行程、備註與成員（所有有效成員，唯讀）
router.get('/:id/schedule', loadMembership, getSchedule);
router.get('/:id/notes', loadMembership, getNotes);
router.get('/:id/weather', loadMembership, weatherLimit, getTripWeather);
router.get('/:id/travel', loadMembership, travelLimit, getTripTravel);
router.get('/:id/members', loadMembership, listMembers);

// 多人協作（Phase 6，僅 Owner）：邀請連結、審核加入申請、成員管理、試算表權限對帳
router.get('/:id/invite', loadMembership, requireOwner, join.getInvite);
router.post('/:id/invite', loadMembership, requireOwner, join.createInvite);
router.delete('/:id/invite', loadMembership, requireOwner, join.disableInvite);
router.get('/:id/requests', loadMembership, requireOwner, join.listRequests);
router.post('/:id/requests/:rid/approve', loadMembership, requireOwner, join.approveRequest);
router.post('/:id/requests/:rid/reject', loadMembership, requireOwner, join.rejectRequest);
router.get('/:id/members/admin', loadMembership, requireOwner, listMembersAdmin);
router.patch('/:id/members/:mid', loadMembership, requireOwner, changeRole);
router.post('/:id/members/:mid/revoke', loadMembership, requireOwner, revokeMember);
router.post('/:id/members/:mid/retry-share', loadMembership, requireOwner, retryShare);
router.post('/:id/sync-permissions', loadMembership, requireOwner, syncPermissions);
router.post('/:id/transfer', loadMembership, requireOwner, transferOwnership);
router.get('/:id/activity', loadMembership, requireOwner, listActivity);
router.post('/:id/leave', loadMembership, leaveTrip); // 任何成員都能自己退出；Owner 會被控制器擋下

module.exports = router;
