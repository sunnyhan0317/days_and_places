const Membership = require('../models/Membership');
const JoinRequest = require('../models/JoinRequest');
const ActivityLog = require('../models/ActivityLog');
const { HttpError, sendHttpError } = require('../utils/httpError');
const sheetAccess = require('../services/sheetAccess');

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
      role: m.role, status: m.status, joinedAt: m.joinedAt, revokedAt: m.revokedAt || null,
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

module.exports = { listMembers, listMembersAdmin, changeRole, revokeMember, retryShare, syncPermissions };
