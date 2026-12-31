const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const Membership = require('../models/Membership');
const ActivityLog = require('../models/ActivityLog');
const DataSource = require('../models/DataSource');
const JoinRequest = require('../models/JoinRequest');
const google = require('../services/googleDrive');
const sheetAccess = require('../services/sheetAccess');
const { dropCache, loadTripData } = require('../services/tripData');
const { callAppsScript, AppsScriptError } = require('../services/appsScript');
const { validateTripBasics, validateTripInput } = require('../utils/tripValidation');

const MAX_OWNED_TRIPS = 20;

// sheetStatus：not_connected / pending / active / not_found / schema_invalid / unreachable
function serializeTrip(trip, role, sheetStatus = 'not_connected') {
  return {
    id: trip.id,
    title: trip.title,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    description: trip.description,
    coverUrl: trip.coverVer ? `/api/trips/${trip.id}/cover?v=${trip.coverVer}` : trip.coverUrl,
    sheetMode: trip.sheetMode,
    mapProvider: trip.mapProvider || 'google',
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

// PATCH /api/trips/:id（僅 Owner）：修改旅行基本資訊（名稱、目的地、日期、介紹、封面）。
// 這是「旅行資訊」，不是行程內容；行程（景點、時間）仍然只能在 Google Sheets 修改。
// 已連結試算表時，先寫入試算表的「旅行資訊」，成功後才更新網站，兩邊不會不一致；
// 試算表寫入失敗就整個不更新，並告訴 Owner 原因。
const SHEET_FIELDS = ['title', 'destination', 'startDate', 'endDate', 'description'];

function sheetWriteFailure(err) {
  const code = err instanceof AppsScriptError ? err.code : 'UNKNOWN';
  const map = {
    BAD_ACTION: ['SCRIPT_OUTDATED', 'Apps Script 還沒有更新到最新版本，所以暫時無法修改。請依 docs/DEPLOY.md 重新部署 Apps Script。'],
    NOT_CONFIGURED: ['NOT_CONFIGURED', '尚未完成 Apps Script 設定，暫時無法修改。'],
    SPREADSHEET_NOT_FOUND: ['SHEET_UNREACHABLE', '無法存取這份試算表（可能已被刪除，或已移除平台帳號的存取權），所以暫時無法修改。'],
    SCHEMA_INVALID: ['SHEET_INVALID', '試算表格式不正確，所以暫時無法修改。請先修正試算表。'],
    TRIP_MISMATCH: ['SHEET_INVALID', '試算表與這個旅行不相符，所以暫時無法修改。'],
  };
  const [reason, message] = map[code] || ['SHEET_UNREACHABLE', '暫時無法寫入 Google Sheets，請稍後再試。'];
  return { reason, message: `${message}旅行資訊沒有被更改。` };
}

async function updateTrip(req, res, next) {
  try {
    const trip = req.trip;
    const body = req.body || {};
    // 新版表單不再送 coverUrl（封面改用上傳）：沒送就保留原本的值
    const { value, errors } = validateTripBasics(Object.prototype.hasOwnProperty.call(body, 'coverUrl') ? body : { ...body, coverUrl: trip.coverVer ? '' : trip.coverUrl });
    if (Object.keys(errors).length) return res.status(400).json({ ok: false, code: 'VALIDATION', errors });

    value.mapProvider = value.mapProvider || trip.mapProvider || 'google'; // 沒送就保留原本的設定
    const fields = [...SHEET_FIELDS, 'coverUrl', 'mapProvider'];
    const cur = (f) => (f === 'mapProvider' ? (trip.mapProvider || 'google') : (trip[f] || ''));
    const changed = fields.filter((f) => (value[f] || '') !== cur(f));
    const ds = await DataSource.findOne({ tripId: trip._id });
    const sheetStatus = ds ? ds.status : 'not_connected';
    if (!changed.length) return res.json({ ok: true, unchanged: true, trip: serializeTrip(trip, req.membership.role, sheetStatus), outOfRange: 0 });

    const sheetChanged = changed.some((f) => SHEET_FIELDS.includes(f));
    const connected = ds && ds.status !== 'pending' && ds.spreadsheetId;
    if (sheetChanged && connected) {
      try {
        await callAppsScript('updateTripInfo', ds.spreadsheetId, {
          tripId: trip.id, tripName: value.title, destination: value.destination,
          startDate: value.startDate, endDate: value.endDate, description: value.description,
        });
      } catch (err) {
        const f = sheetWriteFailure(err);
        console.error('[trip] 寫入試算表旅行資訊失敗：', err.code, err.message);
        return res.status(502).json({ ok: false, code: f.reason, message: f.message });
      }
    }

    changed.forEach((f) => { trip[f] = value[f]; });
    await trip.save();
    dropCache(trip._id);
    await ActivityLog.create({ tripId: trip._id, actorId: req.user._id, action: 'trip.update', meta: { fields: changed, sheetSynced: !!(sheetChanged && connected) } });

    // 日期改了：告訴 Owner 有幾個景點落在新的日期範圍外（不會刪除，仍可在「範圍外」分頁看到）
    let outOfRange = 0;
    if (connected && changed.some((f) => f === 'startDate' || f === 'endDate')) {
      try {
        const r = await loadTripData(ds, { force: true });
        outOfRange = ((r.data && r.data.schedule) || []).filter((s) => s.date < trip.startDate || s.date > trip.endDate).length;
      } catch (e) { /* 只是提示用，失敗就略過 */ }
    }
    return res.json({ ok: true, trip: serializeTrip(trip, req.membership.role, sheetStatus), outOfRange, sheetSynced: !!(sheetChanged && connected) });
  } catch (err) {
    return next(err);
  }
}

module.exports = { createTrip, listTrips, getTrip, updateTrip, archiveTrip, listArchived, restoreTrip, deleteTrip };
