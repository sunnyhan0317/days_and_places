const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const Membership = require('../models/Membership');
const ActivityLog = require('../models/ActivityLog');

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

// Phase 4 會依 DataSources 實際狀態計算；目前尚無任何資料來源
function serializeTrip(trip, role) {
  return {
    id: trip.id,
    title: trip.title,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    description: trip.description,
    coverUrl: trip.coverUrl,
    sheetMode: trip.sheetMode,
    sheetStatus: 'not_connected',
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
    // 旅行、Owner 成員關係、操作紀錄必須同時成功或同時失敗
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

// GET /api/trips：我建立的 / 我加入的
async function listTrips(req, res, next) {
  try {
    const memberships = await Membership.find({ userId: req.user._id, status: 'active' })
      .populate('tripId')
      .sort({ createdAt: -1 });

    const owned = [];
    const joined = [];
    for (const m of memberships) {
      if (!m.tripId || m.tripId.status !== 'active') continue;
      (m.role === 'Owner' ? owned : joined).push(serializeTrip(m.tripId, m.role));
    }
    res.json({ ok: true, owned, joined });
  } catch (err) {
    next(err);
  }
}

// GET /api/trips/:id（需為有效成員）
async function getTrip(req, res, next) {
  try {
    await req.trip.populate('ownerId', 'name avatar');
    const owner = req.trip.ownerId;
    res.json({
      ok: true,
      trip: { ...serializeTrip(req.trip, req.membership.role), owner: { name: owner.name, avatar: owner.avatar } },
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/trips/:id/archive（僅 Owner）
async function archiveTrip(req, res, next) {
  try {
    req.trip.status = 'archived';
    await req.trip.save();
    await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, action: 'trip.archive' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { createTrip, listTrips, getTrip, archiveTrip };
