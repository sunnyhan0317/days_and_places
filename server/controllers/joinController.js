const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const Membership = require('../models/Membership');
const JoinRequest = require('../models/JoinRequest');
const ActivityLog = require('../models/ActivityLog');
const { encrypt, decrypt } = require('../utils/crypto');
const { newToken, hashToken, isTokenFormat, newCode, normalizeCode, isCodeFormat, formatCode, hashCode } = require('../utils/invite');
const { HttpError, sendHttpError } = require('../utils/httpError');
const sheetAccess = require('../services/sheetAccess');

const MAX_PENDING_PER_USER = 20;
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const aad = (tripId) => `invite:${tripId}`;

const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) { err instanceof HttpError ? sendHttpError(res, err) : next(err); }
};

// 依邀請碼找旅行。無效、已停用、旅行已封存，一律同樣回 404，不洩漏任何資訊
async function tripFromToken(token) {
  if (!isTokenFormat(token)) throw new HttpError(404, 'INVITE_INVALID', '邀請連結無效或已失效');
  const trip = await Trip.findOne({ inviteTokenHash: hashToken(token), inviteEnabled: true, status: 'active' })
    .select('+inviteTokenHash')
    .populate('ownerId', 'name');
  if (!trip) throw new HttpError(404, 'INVITE_INVALID', '邀請連結無效或已失效');
  return trip;
}

// ---------- 申請者端 ----------

// 依邀請碼找旅行（同樣：不存在、已停用、已封存一律 404）
async function tripFromCode(rawCode) {
  const code = normalizeCode(rawCode);
  if (!isCodeFormat(code)) throw new HttpError(404, 'INVITE_INVALID', '邀請碼無效或已失效');
  const trip = await Trip.findOne({ inviteCodeHash: hashCode(code), inviteEnabled: true, status: 'active' })
    .select('+inviteCodeHash')
    .populate('ownerId', 'name');
  if (!trip) throw new HttpError(404, 'INVITE_INVALID', '邀請碼無效或已失效');
  return trip;
}

// 路由用 :token 或 :code 其中一個，統一在這裡解析
const resolveTrip = (req) => (req.params.code !== undefined ? tripFromCode(req.params.code) : tripFromToken(req.params.token));

// GET /api/invites/:token 或 /api/invites/code/:code
const previewInvite = wrap(async (req, res) => {
  const trip = await resolveTrip(req);
  const membership = await Membership.findOne({ tripId: trip._id, userId: req.user._id });
  const pending = await JoinRequest.findOne({ tripId: trip._id, userId: req.user._id, status: 'Pending' });
  let state = 'can_apply';
  if (membership && membership.status === 'active') state = 'member';
  else if (pending) state = 'pending';
  else if (membership && membership.status === 'revoked') state = 'revoked_can_reapply';
  res.json({
    ok: true,
    state,
    tripId: state === 'member' ? String(trip._id) : undefined,
    trip: { title: trip.title, destination: trip.destination, startDate: trip.startDate, endDate: trip.endDate, ownerName: trip.ownerId ? trip.ownerId.name : '' },
  });
});

// POST /api/invites/:token/requests
const applyToJoin = wrap(async (req, res) => {
  const trip = await resolveTrip(req);
  const message = typeof (req.body || {}).message === 'string' ? req.body.message.trim() : '';
  if (message.length > 200) throw new HttpError(400, 'VALIDATION', '附註最多 200 字');

  const membership = await Membership.findOne({ tripId: trip._id, userId: req.user._id });
  if (membership && membership.status === 'active') throw new HttpError(409, 'ALREADY_MEMBER', '你已經是這個旅行的成員');

  const pendingCount = await JoinRequest.countDocuments({ userId: req.user._id, status: 'Pending' });
  if (pendingCount >= MAX_PENDING_PER_USER) throw new HttpError(429, 'TOO_MANY', '待審核的申請過多，請等待部分申請被處理');

  let jr;
  try {
    jr = await JoinRequest.create({ tripId: trip._id, userId: req.user._id, message });
  } catch (err) {
    if (err && err.code === 11000) throw new HttpError(409, 'ALREADY_PENDING', '你已經送出申請，請等待擁有者審核');
    throw err;
  }
  await ActivityLog.create({ tripId: trip._id, actorId: req.user._id, action: 'join.request', meta: { requestId: jr._id, reapply: !!membership } });
  res.status(201).json({ ok: true, status: 'Pending' });
});

// GET /api/users/me/requests：我送出的申請（尚在審核或已被拒絕）
const myRequests = wrap(async (req, res) => {
  const rows = await JoinRequest.find({ userId: req.user._id, status: { $in: ['Pending', 'Rejected'] } })
    .sort({ createdAt: -1 }).limit(30).populate('tripId', 'title destination status');
  res.json({
    ok: true,
    requests: rows
      .filter((r) => r.tripId && r.tripId.status === 'active')
      .map((r) => ({ id: String(r._id), status: r.status, createdAt: r.createdAt, tripTitle: r.tripId.title, tripDestination: r.tripId.destination })),
  });
});

// ---------- Owner：邀請連結 ----------

async function readInvite(trip) {
  const t = await Trip.findById(trip._id).select('+inviteTokenEnc +inviteCodeEnc +inviteCodeHash');
  if (!t.inviteEnabled || !t.inviteTokenEnc) return { enabled: false };
  try {
    const token = decrypt(t.inviteTokenEnc, aad(t._id));
    let code;
    if (t.inviteCodeEnc) {
      code = decrypt(t.inviteCodeEnc, aad(t._id) + ':code');
    } else {
      // 這個邀請是加入「邀請碼」功能之前建立的：補發一組碼，原本的連結不變
      code = newCode();
      await Trip.updateOne({ _id: t._id }, { $set: { inviteCodeHash: hashCode(code), inviteCodeEnc: encrypt(code, aad(t._id) + ':code') } });
    }
    return { enabled: true, token, code: formatCode(code) };
  } catch (e) {
    return { enabled: false, broken: true }; // 金鑰更換後無法解密，請 Owner 重新產生
  }
}

// GET /api/trips/:id/invite
const getInvite = wrap(async (req, res) => res.json({ ok: true, ...(await readInvite(req.trip)) }));

// POST /api/trips/:id/invite：產生（或重新產生，舊連結立即失效）
const createInvite = wrap(async (req, res) => {
  const token = newToken();
  const code = newCode();
  await Trip.updateOne(
    { _id: req.trip._id },
    {
      $set: {
        inviteEnabled: true,
        inviteTokenHash: hashToken(token),
        inviteTokenEnc: encrypt(token, aad(req.trip._id)),
        inviteCodeHash: hashCode(code),
        inviteCodeEnc: encrypt(code, aad(req.trip._id) + ':code'),
      },
    }
  );
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, action: 'invite.create' });
  res.json({ ok: true, enabled: true, token, code: formatCode(code) });
});

// DELETE /api/trips/:id/invite：停用。已送出的申請仍保留，Owner 可繼續審核
const disableInvite = wrap(async (req, res) => {
  await Trip.updateOne({ _id: req.trip._id }, { $set: { inviteEnabled: false }, $unset: { inviteTokenHash: 1, inviteTokenEnc: 1, inviteCodeHash: 1, inviteCodeEnc: 1 } });
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, action: 'invite.disable' });
  res.json({ ok: true, enabled: false });
});

// ---------- Owner：審核 ----------

const serializeRequest = (r, tripTitle) => ({
  id: String(r._id),
  tripId: String(r.tripId),
  tripTitle,
  message: r.message,
  createdAt: r.createdAt,
  user: r.userId ? { name: r.userId.name, email: r.userId.email, avatar: r.userId.avatar || '' } : null,
});

// GET /api/trips/:id/requests
const listRequests = wrap(async (req, res) => {
  const rows = await JoinRequest.find({ tripId: req.trip._id, status: 'Pending' }).sort({ createdAt: 1 }).populate('userId', 'name email avatar');
  res.json({ ok: true, requests: rows.map((r) => serializeRequest(r, req.trip.title)) });
});

// GET /api/requests/pending：我擁有的所有旅行的待審核申請（個人首頁用）
const listAllPending = wrap(async (req, res) => {
  const owned = await Membership.find({ userId: req.user._id, role: 'Owner', status: 'active' }).populate('tripId', 'title status');
  const trips = owned.filter((m) => m.tripId && m.tripId.status === 'active');
  const titles = new Map(trips.map((m) => [String(m.tripId._id), m.tripId.title]));
  const rows = await JoinRequest.find({ tripId: { $in: [...titles.keys()] }, status: 'Pending' }).sort({ createdAt: 1 }).populate('userId', 'name email avatar');
  res.json({ ok: true, requests: rows.map((r) => serializeRequest(r, titles.get(String(r.tripId)))) });
});

async function pendingRequest(req) {
  const { rid } = req.params;
  if (!OBJECT_ID.test(rid)) throw new HttpError(404, 'NOT_FOUND', '找不到這筆申請');
  const jr = await JoinRequest.findOne({ _id: rid, tripId: req.trip._id }).populate('userId', 'name email');
  if (!jr) throw new HttpError(404, 'NOT_FOUND', '找不到這筆申請');
  if (jr.status !== 'Pending') throw new HttpError(409, 'ALREADY_REVIEWED', '這筆申請已經處理過了');
  return jr;
}

// POST /api/trips/:id/requests/:rid/approve  body: { role: 'Editor' | 'Viewer' }
const approveRequest = wrap(async (req, res) => {
  const role = (req.body || {}).role;
  if (!['Editor', 'Viewer'].includes(role)) throw new HttpError(400, 'VALIDATION', '請選擇要授予的角色（編輯者或檢視者）');
  const jr = await pendingRequest(req);
  if (!jr.userId) throw new HttpError(409, 'USER_GONE', '申請者帳號已不存在');

  // 先以「Pending → Approved」的原子更新搶下這筆申請，避免兩次點擊或兩個分頁重複核准
  const claimed = await JoinRequest.findOneAndUpdate(
    { _id: jr._id, status: 'Pending' },
    { $set: { status: 'Approved', assignedRole: role, reviewedBy: req.user._id, reviewedAt: new Date() } }
  );
  if (!claimed) throw new HttpError(409, 'ALREADY_REVIEWED', '這筆申請已經處理過了');

  // 網站權限優先：先建立／恢復成員關係
  const membership = await Membership.findOneAndUpdate(
    { tripId: req.trip._id, userId: jr.userId._id },
    { $set: { role, status: 'active', joinedAt: new Date(), sheetShareStatus: 'none', sheetShareError: '', sheetPermissionId: '' }, $unset: { revokedAt: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, targetUserId: jr.userId._id, action: 'join.approve', meta: { role } });

  let sheet = { status: 'none' };
  if (role === 'Editor') {
    sheet = await sheetAccess.grantEditor(req.trip, membership, jr.userId.email);
    await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, targetUserId: jr.userId._id, action: `sheet.grant.${sheet.status}`, meta: { code: sheet.code } });
  }
  res.json({ ok: true, role, sheet });
});

// POST /api/trips/:id/requests/:rid/reject
const rejectRequest = wrap(async (req, res) => {
  const jr = await pendingRequest(req);
  const claimed = await JoinRequest.findOneAndUpdate(
    { _id: jr._id, status: 'Pending' },
    { $set: { status: 'Rejected', reviewedBy: req.user._id, reviewedAt: new Date() } }
  );
  if (!claimed) throw new HttpError(409, 'ALREADY_REVIEWED', '這筆申請已經處理過了');
  await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, targetUserId: jr.userId && jr.userId._id, action: 'join.reject' });
  res.json({ ok: true });
});

module.exports = { previewInvite, applyToJoin, myRequests, getInvite, createInvite, disableInvite, listRequests, listAllPending, approveRequest, rejectRequest };
