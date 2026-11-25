const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const Membership = require('../models/Membership');
const ActivityLog = require('../models/ActivityLog');
const DataSource = require('../models/DataSource');
const JoinRequest = require('../models/JoinRequest');
const google = require('../services/googleDrive');
const sheetAccess = require('../services/sheetAccess');
const { dropCache } = require('../services/tripData');

const MAX_OWNED_TRIPS = 20;
const MAX_TRIP_DAYS = 366;

function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function validateTripInput(body) {
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const value = {
    title: str(body.title),
    destination: str(body.destination),
    startDate: str(body.startDate),
    endDate: str(body.endDate),
    description: str(body.description),
    coverUrl: str(body.coverUrl),
    sheetMode: str(body.sheetMode),
  };
  const errors = {};

  if (!value.title || value.title.length > 80) errors.title = '請填寫旅行名稱（80 字以內）';
  if (!value.destination || value.destination.length > 80) errors.destination = '請填寫目的地（80 字以內）';
  if (value.description.length > 1000) errors.description = '旅行介紹最多 1000 字';

  if (!isRealDate(value.startDate)) errors.startDate = '請選擇有效的開始日期';
  if (!isRealDate(value.endDate)) errors.endDate = '請選擇有效的結束日期';
  if (!errors.startDate && !errors.endDate) {
    const days = (Date.parse(`${value.endDate}T00:00:00Z`) - Date.parse(`${value.startDate}T00:00:00Z`)) / 86400000 + 1;
    if (days < 1) errors.endDate = '結束日期不可早於開始日期';
    else if (days > MAX_TRIP_DAYS) errors.endDate = `旅行天數不可超過 ${MAX_TRIP_DAYS} 天`;
  }

  if (value.coverUrl) {
    let ok = false;
    try { ok = new URL(value.coverUrl).protocol === 'https:' && value.coverUrl.length <= 500; } catch (e) { /* 無效網址 */ }
    if (!ok) errors.coverUrl = '封面圖片請使用 https 開頭的網址';
  }

  if (!['new', 'existing'].includes(value.sheetMode)) errors.sheetMode = '請選擇 Google Sheets 的方式';

  return { value, errors };
}

// sheetStatus：not_connected / pending / active / not_found / schema_invalid / unreachable
function serializeTrip(trip, role, sheetStatus = 'not_connected') {
  return {
    id: trip.id,
    title: trip.title,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    description: trip.description,
    coverUrl: trip.coverUrl,
    sheetMode: trip.sheetMode,
    sheetStatus,
    role,
  };
}

// POST /api/trips
async function createTrip(req, res, next) {
  const { value, errors } = validateTripInput(req.body || {});
  if (Object.keys(errors).length) {
    return res.status(400).json({ ok: false, code: 'VALIDATION', errors });
  }

  const session = await mongoose.startSession();
  try {
    const ownedCount = await Membership.countDocuments({ userId: req.user._id, role: 'Owner', status: 'active' });
    if (ownedCount >= MAX_OWNED_TRIPS) {
      return res.status(400).json({ ok: false, code: 'LIMIT', message: `最多只能建立 ${MAX_OWNED_TRIPS} 個旅行計畫` });
    }

    let trip;
    await session.withTransaction(async () => {
      [trip] = await Trip.create([{ ...value, ownerId: req.user._id }], { session });
      await Membership.create(
        [{ tripId: trip._id, userId: req.user._id, role: 'Owner', status: 'active', joinedAt: new Date() }],
        { session }
      );
      await ActivityLog.create(
        [{ tripId: trip._id, actorId: req.user._id, action: 'trip.create', meta: { title: trip.title } }],
        { session }
      );
    });

    res.status(201).json({ ok: true, trip: serializeTrip(trip, 'Owner') });
  } catch (err) {
    next(err);
  } finally {
    session.endSession();
  }
}

// GET /api/trips
async function listTrips(req, res, next) {
  try {
    const memberships = await Membership.find({ userId: req.user._id, status: 'active' })
      .populate('tripId')
      .sort({ createdAt: -1 });

    const live = memberships.filter((m) => m.tripId && m.tripId.status === 'active');
    const sources = await DataSource.find({ tripId: { $in: live.map((m) => m.tripId._id) } }).select('tripId status');
    const statusByTrip = new Map(sources.map((s) => [String(s.tripId), s.status]));

    const owned = [];
    const joined = [];
    for (const m of live) {
      const item = serializeTrip(m.tripId, m.role, statusByTrip.get(String(m.tripId._id)) || 'not_connected');
      (m.role === 'Owner' ? owned : joined).push(item);
    }
    res.json({ ok: true, owned, joined });
  } catch (err) {
    next(err);
  }
}

// GET /api/trips/:id
async function getTrip(req, res, next) {
  try {
    await req.trip.populate('ownerId', 'name avatar');
    const owner = req.trip.ownerId;
    const ds = await DataSource.findOne({ tripId: req.trip._id }).select('status');
    res.json({
      ok: true,
      trip: {
        ...serializeTrip(req.trip, req.membership.role, ds ? ds.status : 'not_connected'),
        owner: { name: owner.name, avatar: owner.avatar },
      },
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/trips/:id/archive（僅 Owner）
const errCode = (e) => (e instanceof google.GoogleAuthError ? 'AUTH_REVOKED' : (e && e.code) || 'UNKNOWN');

// POST /api/trips/:id/archive（僅 Owner）
// 網站先封存（成員立刻看不到），再處理試算表：移除所有成員的編輯權限，並把試算表移到 Owner 的 Google Drive 垃圾桶。
// Google 那邊失敗不會讓封存失敗，而是回傳 warnings 讓 Owner 知道要自己處理。
async function archiveTrip(req, res, next) {
  try {
    const trip = req.trip;
    trip.status = 'archived';
    await trip.save();
    dropCache(trip._id);
    await ActivityLog.create({ tripId: trip._id, actorId: req.user._id, action: 'trip.archive' });

    const warnings = [];
    const ds = await DataSource.findOne({ tripId: trip._id });
    if (ds && ds.spreadsheetId) {
      const rv = await sheetAccess.revokeAllForUnlink(trip, ds).catch(() => ({ failed: 1 }));
      if (rv.failed) warnings.push('MEMBER_PERMISSION_REMOVE_FAILED');
      try {
        await google.setTrashed(trip.ownerId, ds.spreadsheetId, true);
      } catch (e) {
        if (!(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND')) warnings.push('SHEET_TRASH_FAILED');
      }
      await ActivityLog.create({ tripId: trip._id, actorId: req.user._id, action: 'trip.archive.sheet', meta: { warnings } });
    }
    res.json({ ok: true, warnings });
  } catch (err) {
    next(err);
  }
}

// 已封存的旅行：只有 Owner 能碰。其他人（包含成員）一律 404
async function loadArchivedOwn(req, res) {
  const id = req.params.id;
  if (!/^[0-9a-fA-F]{24}$/.test(id)) return null;
  const m = await Membership.findOne({ tripId: id, userId: req.user._id, role: 'Owner', status: 'active' }).populate('tripId');
  if (!m || !m.tripId || m.tripId.status !== 'archived') return null;
  return m.tripId;
}

// GET /api/trips/archived
async function listArchived(req, res, next) {
  try {
    const ms = await Membership.find({ userId: req.user._id, role: 'Owner', status: 'active' }).populate('tripId').sort({ updatedAt: -1 });
    const trips = ms.filter((m) => m.tripId && m.tripId.status === 'archived').map((m) => ({
      id: m.tripId.id, title: m.tripId.title, destination: m.tripId.destination,
      startDate: m.tripId.startDate, endDate: m.tripId.endDate, archivedAt: m.tripId.updatedAt,
    }));
    res.json({ ok: true, trips });
  } catch (err) {
    next(err);
  }
}

// POST /api/trips/:id/restore（僅 Owner）：還原旅行、把試算表移出垃圾桶、補發 Editor 的試算表權限
async function restoreTrip(req, res, next) {
  try {
    const trip = await loadArchivedOwn(req, res);
    if (!trip) return res.status(404).json({ ok: false, code: 'NOT_FOUND' });

    const warnings = [];
    const ds = await DataSource.findOne({ tripId: trip._id });
    if (ds && ds.spreadsheetId) {
      try {
        await google.setTrashed(trip.ownerId, ds.spreadsheetId, false);
      } catch (e) {
        warnings.push(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND' ? 'SHEET_MISSING' : 'SHEET_RESTORE_FAILED');
      }
    }
    trip.status = 'active';
    await trip.save();
    dropCache(trip._id);
    await ActivityLog.create({ tripId: trip._id, actorId: req.user._id, action: 'trip.restore' });

    if (ds && !warnings.length) {
      await sheetAccess.grantAllEditors(trip).catch(() => warnings.push('MEMBER_PERMISSION_GRANT_FAILED'));
    }
    res.json({ ok: true, warnings });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/trips/:id（僅 Owner，且旅行必須已封存）body: { confirmTitle }
// 永久刪除資料庫中的旅行、成員與申請紀錄。試算表本身不會被刪除，仍在 Owner 的 Drive 垃圾桶（30 天後由 Google 清除）。
async function deleteTrip(req, res, next) {
  try {
    const trip = await loadArchivedOwn(req, res);
    if (!trip) return res.status(404).json({ ok: false, code: 'NOT_FOUND' });
    const confirm = typeof (req.body || {}).confirmTitle === 'string' ? req.body.confirmTitle.trim() : '';
    if (confirm !== trip.title) return res.status(400).json({ ok: false, code: 'CONFIRM_MISMATCH', message: '請輸入完整的旅行名稱以確認刪除' });

    const warnings = [];
    const ds = await DataSource.findOne({ tripId: trip._id });
    if (ds && ds.spreadsheetId) {
      const createdByUs = ds.platformShareCreatedByUs !== false && !!ds.platformPermissionId;
      if (createdByUs) {
        await google.removePermission(trip.ownerId, ds.spreadsheetId, ds.platformPermissionId).catch((e) => {
          if (!(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND')) warnings.push('PERMISSION_REMOVE_FAILED');
        });
      }
      await ds.deleteOne();
    }
    await JoinRequest.deleteMany({ tripId: trip._id });
    await Membership.deleteMany({ tripId: trip._id });
    await Trip.deleteOne({ _id: trip._id });
    dropCache(trip._id);
    await ActivityLog.create({ tripId: trip._id, actorId: req.user._id, action: 'trip.delete', meta: { title: trip.title } });
    res.json({ ok: true, warnings });
  } catch (err) {
    next(err);
  }
}

module.exports = { createTrip, listTrips, getTrip, archiveTrip, listArchived, restoreTrip, deleteTrip };
