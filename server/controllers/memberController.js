const Membership = require('../models/Membership');
const JoinRequest = require('../models/JoinRequest');
const ActivityLog = require('../models/ActivityLog');
const { HttpError, sendHttpError } = require('../utils/httpError');
const sheetAccess = require('../services/sheetAccess');
const Trip = require('../models/Trip');
const DataSource = require('../models/DataSource');
const google = require('../services/googleDrive');
const { callAppsScript } = require('../services/appsScript');
const { dropCache } = require('../services/tripData');

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) { err instanceof HttpError ? sendHttpError(res, err) : next(err); }
};

// GET /api/trips/:id/members（所有有效成員可看）
// 只回傳名稱、頭像、角色。Email 與使用者 ID 不對外提供（Email 僅 Owner 在成員管理頁可見）
async function listMembers(req, res, next) {
  try {
    const rank = { Owner: 0, Editor: 1, Viewer: 2 };
    const rows = await Membership.find({ tripId: req.trip._id, status: 'active' })
      .populate('userId', 'name avatar')
      .sort({ joinedAt: 1 });

    const members = rows
      .filter((m) => m.userId)
      .map((m) => ({ name: m.userId.name, avatar: m.userId.avatar || '', role: m.role }))
      .sort((a, b) => rank[a.role] - rank[b.role]);

    res.json({ ok: true, members });
  } catch (err) {
    next(err);
  }
}

// GET /api/trips/:id/members/admin（僅 Owner）：含 Email 與試算表權限同步狀態
const listMembersAdmin = wrap(async (req, res) => {
  const rank = { Owner: 0, Editor: 1, Viewer: 2 };
  const rows = await Membership.find({ tripId: req.trip._id, status: { $in: ['active', 'revoked'] } }).populate('userId', 'name email avatar');
  const members = rows
    .filter((m) => m.userId)
    .map((m) => ({
      id: String(m._id), name: m.userId.name, email: m.userId.email, avatar: m.userId.avatar || '',
      role: m.role, status: m.status, joinedAt: m.joinedAt, revokedAt: m.revokedAt || null, revokedReason: m.revokedReason || '',
      sheetShare: m.sheetShareStatus || 'none', sheetShareError: m.sheetShareError || '',
    }))
    .sort((a, b) => (a.status === b.status ? rank[a.role] - rank[b.role] : a.status === 'active' ? -1 : 1));
  res.json({ ok: true, members: members.filter((m) => m.status === 'active'), revoked: members.filter((m) => m.status === 'revoked') });
});

async function targetMember(req, { mustBeActive = true } = {}) {
  const { mid } = req.params;
  if (!OBJECT_ID.test(mid)) throw new HttpError(404, 'NOT_FOUND', '找不到這位成員');
  const m = await Membership.findOne({ _id: mid, tripId: req.trip._id }).populate('userId', 'name email');
  if (!m || !m.userId || (mustBeActive && m.status !== 'active')) throw new HttpError(404, 'NOT_FOUND', '找不到這位成員');
  if (m.role === 'Owner') throw new HttpError(409, 'OWNER_PROTECTED', '擁有者的角色不能被變更或移除');
  return m;
}

// PATCH /api/trips/:id/members/:mid  body: { role }（僅 Owner）
const changeRole = wrap(async (req, res) => {
  const role = (req.body || {}).role;
  if (!['Editor', 'Viewer'].includes(role)) throw new HttpError(400, 'VALIDATION', '角色必須是編輯者或檢視者');
  const m = await targetMember(req);
  if (m.role === role) return res.json({ ok: true, role, sheet: { status: 'unchanged' } });

  const from = m.role;
  // 網站權限優先
  m.role = role;
  await m.save();
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, targetUserId: m.userId._id, action: 'member.role', meta: { from, to: role } });

  const sheet = role === 'Editor'
    ? await sheetAccess.grantEditor(req.trip, m, m.userId.email)
    : await sheetAccess.revokeAccess(req.trip, m, m.userId.email, 'writers'); // 降為 Viewer：移除編輯權限，絕不保留
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, targetUserId: m.userId._id, action: `sheet.${role === 'Editor' ? 'grant' : 'revoke'}.${sheet.status}`, meta: { code: sheet.code } });
  res.json({ ok: true, role, sheet });
});

// POST /api/trips/:id/members/:mid/revoke（僅 Owner）：撤銷成員，需重新申請才能回來
const revokeMember = wrap(async (req, res) => {
  const m = await targetMember(req);
  m.status = 'revoked';
  m.revokedAt = new Date();
  m.revokedReason = 'owner';
  await m.save(); // 網站權限立即失效（loadMembership 只認 active）
  await JoinRequest.updateMany(
    { tripId: req.trip._id, userId: m.userId._id, status: 'Approved' },
    { $set: { status: 'Revoked' } }
  );
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, targetUserId: m.userId._id, action: 'member.revoke', meta: { role: m.role } });

  const sheet = await sheetAccess.revokeAccess(req.trip, m, m.userId.email, 'all');
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, targetUserId: m.userId._id, action: `sheet.revoke.${sheet.status}`, meta: { code: sheet.code } });
  res.json({ ok: true, sheet });
});

// POST /api/trips/:id/members/:mid/retry-share（僅 Owner）：重試失敗的試算表權限動作
const retryShare = wrap(async (req, res) => {
  const m = await targetMember(req, { mustBeActive: false });
  let sheet;
  if (m.status === 'revoked') sheet = await sheetAccess.revokeAccess(req.trip, m, m.userId.email, 'all');
  else if (m.role === 'Editor') sheet = await sheetAccess.grantEditor(req.trip, m, m.userId.email);
  else sheet = await sheetAccess.revokeAccess(req.trip, m, m.userId.email, 'writers');
  res.json({ ok: true, sheet });
});

// POST /api/trips/:id/sync-permissions（僅 Owner）：以試算表實際權限對帳
const syncPermissions = wrap(async (req, res) => {
  const report = await sheetAccess.syncTrip(req.trip);
  await ActivityLog.create({
    tripId: req.trip._id, actorId: req.user._id, action: 'sheet.sync',
    meta: { granted: (report.granted || []).length, removed: (report.removed || []).length, failed: (report.failed || []).length },
  });
  res.json({ ok: true, report });
});

// POST /api/trips/:id/leave（Editor / Viewer）：自己退出旅行。Owner 必須先轉移擁有權。
const leaveTrip = wrap(async (req, res) => {
  const m = req.membership;
  if (m.role === 'Owner') throw new HttpError(409, 'OWNER_CANNOT_LEAVE', '擁有者不能直接退出，請先把擁有權轉移給其他成員。');
  m.status = 'revoked';
  m.revokedAt = new Date();
  m.revokedReason = 'left';
  await m.save(); // 網站權限立即失效
  await JoinRequest.updateMany({ tripId: req.trip._id, userId: req.user._id, status: 'Approved' }, { $set: { status: 'Revoked' } });
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, action: 'member.leave', meta: { role: m.role } });

  const sheet = await sheetAccess.revokeAccess(req.trip, m, req.user.email, 'all');
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, action: `sheet.revoke.${sheet.status}`, meta: { code: sheet.code } });
  res.json({ ok: true, sheet });
});

// POST /api/trips/:id/transfer（僅 Owner）body: { memberId, confirmTitle }
// 網站身分轉移。試算表在原 Owner 的 Google Drive，只有檔案擁有者能管理分享權限，所以：
//   1. 先用原 Owner 的授權，移除所有成員的試算表權限並解除連結（不會刪除試算表）；
//   2. 再轉移網站上的擁有權，原 Owner 降為編輯者；
//   3. 新 Owner 用自己的 Google 授權重新建立或連結試算表，成員的編輯權限會自動補發。
const transferOwnership = wrap(async (req, res) => {
  const body = req.body || {};
  if (typeof body.confirmTitle !== 'string' || body.confirmTitle.trim() !== req.trip.title) {
    throw new HttpError(400, 'CONFIRM_MISMATCH', '請輸入完整的旅行名稱以確認轉移');
  }
  if (typeof body.memberId !== 'string' || !OBJECT_ID.test(body.memberId)) throw new HttpError(404, 'NOT_FOUND', '找不到這位成員');
  const target = await Membership.findOne({ _id: body.memberId, tripId: req.trip._id }).populate('userId', 'name email');
  if (!target || !target.userId || target.status !== 'active') throw new HttpError(404, 'NOT_FOUND', '找不到這位成員');
  if (target.role === 'Owner' || String(target.userId._id) === String(req.user._id)) throw new HttpError(409, 'OWNER_PROTECTED', '不能轉移給自己');

  const trip = req.trip;
  const warnings = [];
  const ds = await DataSource.findOne({ tripId: trip._id });
  if (ds && ds.spreadsheetId) {
    const rv = await sheetAccess.revokeAllForUnlink(trip, ds).catch(() => ({ failed: 1 }));
    if (rv.failed) warnings.push('MEMBER_PERMISSION_REMOVE_FAILED');
    await callAppsScript('removeTrigger', ds.spreadsheetId).catch(() => warnings.push('TRIGGER_REMOVE_FAILED'));
    if (ds.platformShareCreatedByUs !== false && ds.platformPermissionId) {
      await google.removePermission(req.user._id, ds.spreadsheetId, ds.platformPermissionId).catch((e) => {
        if (!(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND')) warnings.push('PERMISSION_REMOVE_FAILED');
      });
    }
    await ds.deleteOne();
  }

  // 網站身分：先設新 Owner 成員，再改旅行的 ownerId，最後降級原 Owner
  const oldOwnerMembership = req.membership;
  target.role = 'Owner';
  target.sheetShareStatus = 'none';
  target.sheetPermissionId = '';
  await target.save();
  await Trip.updateOne({ _id: trip._id }, { $set: { ownerId: target.userId._id } });
  oldOwnerMembership.role = 'Editor';
  oldOwnerMembership.sheetShareStatus = 'none';
  oldOwnerMembership.sheetPermissionId = '';
  await oldOwnerMembership.save();
  dropCache(trip._id);
  await ActivityLog.create({
    tripId: trip._id, actorId: req.user._id, targetUserId: target.userId._id, action: 'trip.transfer',
    meta: { hadSheet: !!(ds && ds.spreadsheetId), warnings },
  });
  res.json({ ok: true, warnings, needsSheet: !!(ds && ds.spreadsheetId) });
});

// 活動紀錄只回傳白名單內的欄位，避免把內部細節（試算表 ID 等）帶給前端
const META_KEYS = ['role', 'from', 'to', 'code', 'reapply', 'hadSheet', 'title'];
const pickMeta = (meta) => {
  const out = {};
  if (meta && typeof meta === 'object') for (const k of META_KEYS) if (meta[k] !== undefined && typeof meta[k] !== 'object') out[k] = meta[k];
  if (meta && Array.isArray(meta.warnings) && meta.warnings.length) out.warnings = meta.warnings.length;
  return out;
};

// GET /api/trips/:id/activity?before=<id>（僅 Owner）：由新到舊，每頁 30 筆
const PAGE = 30;
const listActivity = wrap(async (req, res) => {
  const before = req.query.before;
  const q = { tripId: req.trip._id };
  if (before !== undefined) {
    if (typeof before !== 'string' || !OBJECT_ID.test(before)) throw new HttpError(400, 'VALIDATION', 'before 格式不正確');
    q._id = { $lt: before };
  }
  const rows = await ActivityLog.find(q).sort({ _id: -1 }).limit(PAGE + 1).populate('actorId', 'name').populate('targetUserId', 'name');
  const page = rows.slice(0, PAGE);
  res.json({
    ok: true,
    hasMore: rows.length > PAGE,
    next: page.length ? String(page[page.length - 1]._id) : null,
    entries: page.map((e) => ({
      id: String(e._id), at: e.createdAt, action: e.action,
      actor: e.actorId ? e.actorId.name : '（已刪除的帳號）',
      target: e.targetUserId ? e.targetUserId.name : '',
      meta: pickMeta(e.meta),
    })),
  });
});

module.exports = { listMembers, listMembersAdmin, changeRole, revokeMember, retryShare, syncPermissions, leaveTrip, transferOwnership, listActivity };
