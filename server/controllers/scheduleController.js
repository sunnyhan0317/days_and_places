const DataSource = require('../models/DataSource');
const User = require('../models/User');
const Membership = require('../models/Membership');
const google = require('../services/googleDrive');
const { loadTripData } = require('../services/tripData');
const { safeMapUrl } = require('../utils/mapUrl');
const { getWeather } = require('../services/weather');

const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

// 組出依角色過濾後的資料。網站只讀取，沒有任何寫入行程的 API。
async function buildPayload(req) {
  const role = req.membership.role;
  const trip = req.trip;
  const ds = await DataSource.findOne({ tripId: trip._id });

  if (!ds || ds.status === 'pending') {
    return { source: { status: ds ? 'pending' : 'not_connected', message: '' }, tripInfo: null, schedule: [], notes: [], warnings: [] };
  }

  if (role === 'Owner') {
    const ok = await google.checkAuthHealth(trip.ownerId);
    const want = ok ? 'ok' : 'revoked';
    if (ds.ownerAuthStatus !== want) {
      ds.ownerAuthStatus = want;
      await DataSource.updateOne({ _id: ds._id }, { $set: { ownerAuthStatus: want } });
    }
  }

  const result = await loadTripData(ds, { force: req.query.refresh === '1' });
  const canEditInSheets = role === 'Owner' || role === 'Editor';

  const source = {
    status: result.status,
    message: result.message,
    stale: result.stale,
    ownerAuth: ds.ownerAuthStatus,
    lastSyncedAt: ds.lastSyncedAt || null,
  };
  // 只有能在 Google Sheets 編輯的角色才看得到試算表連結
  if (canEditInSheets) source.spreadsheetUrl = sheetUrl(ds.spreadsheetId);

  if (!result.data) return { source, tripInfo: null, schedule: [], notes: [], warnings: [] };

  const schedule = result.data.schedule.map((s) => {
    const item = { ...s };
    item.map_url = safeMapUrl(item.map_url); // 使用者輸入的連結，只放行 Google Maps 的 https 網址
    if (role !== 'Owner') delete item.updated_by; // 可能含 Email，只有 Owner 看得到
    return item;
  });

  // 備註作者：只顯示「這個旅行有效成員」的名稱；Email 僅 Owner 可見
  const emails = [...new Set(result.data.notes.map((n) => (n.user_email || '').toLowerCase()).filter(Boolean))];
  const nameByEmail = {};
  if (emails.length) {
    const users = await User.find({ email: { $in: emails } }).select('name email');
    const members = await Membership.find({ tripId: trip._id, status: 'active', userId: { $in: users.map((u) => u._id) } }).select('userId');
    const memberIds = new Set(members.map((m) => String(m.userId)));
    users.forEach((u) => { if (memberIds.has(String(u._id))) nameByEmail[u.email] = u.name; });
  }
  const notes = result.data.notes.map((n) => {
    const out = {
      note_id: n.note_id, schedule_id: n.schedule_id, content: n.content,
      created_at: n.created_at, updated_at: n.updated_at,
      author: nameByEmail[(n.user_email || '').toLowerCase()] || null,
    };
    if (role === 'Owner') out.user_email = n.user_email;
    return out;
  });

  return {
    source,
    tripInfo: result.data.tripInfo,
    schedule,
    notes,
    warnings: canEditInSheets ? result.data.warnings : [],
  };
}

// GET /api/trips/:id/schedule
async function getSchedule(req, res, next) {
  try {
    const p = await buildPayload(req);
    res.json({ ok: true, ...p });
  } catch (err) {
    next(err);
  }
}

// GET /api/trips/:id/notes
async function getNotes(req, res, next) {
  try {
    const p = await buildPayload(req);
    res.json({ ok: true, source: p.source, notes: p.notes });
  } catch (err) {
    next(err);
  }
}

// GET /api/trips/:id/weather（所有有效成員）。只讀取，座標取自行程；沒有資料時回 available:false，不會編造預報。
async function getTripWeather(req, res, next) {
  try {
    const ds = await DataSource.findOne({ tripId: req.trip._id });
    let stops = [];
    if (ds && ds.status !== 'pending' && ds.spreadsheetId) {
      const result = await loadTripData(ds, {});
      stops = (result.data && result.data.schedule) || [];
    }
    const w = await getWeather({ stops, destination: req.trip.destination, startDate: req.trip.startDate, endDate: req.trip.endDate });
    // 不回傳座標，前端用不到
    res.json({ ok: true, available: w.available, reason: w.reason, days: w.days || {} });
  } catch (err) {
    next(err);
  }
}

module.exports = { getSchedule, getNotes, getTripWeather };
