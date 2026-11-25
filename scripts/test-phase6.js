// Phase 6 邏輯測試：以記憶體內的假資料庫與假 Google Drive 驗證流程（不連網、不連 MongoDB）
// 執行：node scripts/test-phase6.js
const Module = require('module');
const path = require('path');
process.env.TOKEN_ENC_KEY = 'a'.repeat(64);

let seq = 0;
const oid = () => String(++seq).padStart(24, '0');
const match = (d, q) => Object.entries(q).every(([k, v]) => {
  if (v && typeof v === 'object' && v.$in) return v.$in.map(String).includes(String(d[k]));
  const dv = d[k] && d[k]._id ? d[k]._id : d[k];
  return String(dv) === String(v);
});
function makeModel(name, defaults = {}, refs = {}, uniq = null) {
  const rows = [];
  const wrapDoc = (row) => {
    const doc = row;
    Object.defineProperty(doc, 'save', { value: async () => doc, enumerable: false, configurable: true });
    Object.defineProperty(doc, 'deleteOne', { value: async () => { rows.splice(rows.indexOf(doc), 1); }, enumerable: false, configurable: true });
    Object.defineProperty(doc, 'id', { get: () => doc._id, enumerable: false, configurable: true });
    return doc;
  };
  const query = (list) => {
    let out = list; const q = {
      populate(field) { out.forEach((d) => { const t = refs[field]; const cur = d[field] && d[field]._id ? d[field]._id : d[field]; if (t) d[field] = t.rows.find((x) => String(x._id) === String(cur)) || null; }); return q; },
      sort() { return q; }, limit() { return q; }, select() { return q; },
      then(res, rej) { return Promise.resolve(out).then(res, rej); },
    };
    return q;
  };
  const M = {
    rows, name,
    async create(data) {
      const arr = Array.isArray(data) ? data : [data];
      const made = arr.map((a) => {
        const row = { _id: oid(), ...JSON.parse(JSON.stringify(defaults)), ...a, createdAt: new Date() };
        if (uniq && rows.some((r) => uniq(r, row))) { const e = new Error('E11000'); e.code = 11000; throw e; }
        rows.push(row); return wrapDoc(row);
      });
      return Array.isArray(data) ? made : made[0];
    },
    find(q = {}) { return query(rows.filter((r) => match(r, q)).map(wrapDoc)); },
    findOne(q = {}) { const q2 = query(rows.filter((r) => match(r, q)).map(wrapDoc)); const p = q2.populate.bind(q2); const t = { populate(f) { p(f); return t; }, select() { return t; }, sort() { return t; }, then(res, rej) { return q2.then((a) => a[0] || null).then(res, rej); } }; return t; },
    findById(id) { return M.findOne({ _id: id }); },
    async deleteMany(q) { for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], q)) rows.splice(i, 1); },
    async deleteOne(q) { const i = rows.findIndex((r) => match(r, q)); if (i >= 0) rows.splice(i, 1); },
    async countDocuments(q = {}) { return rows.filter((r) => match(r, q)).length; },
    async updateOne(q, u) { const r = rows.find((x) => match(x, q)); if (r) { Object.assign(r, u.$set || {}); (u.$unset ? Object.keys(u.$unset) : []).forEach((k) => delete r[k]); } },
    async updateMany(q, u) { rows.filter((x) => match(x, q)).forEach((r) => Object.assign(r, u.$set || {})); },
    async findOneAndUpdate(q, u, o = {}) {
      let r = rows.find((x) => match(x, q));
      if (!r && o.upsert) r = (await M.create({ ...q })).valueOf();
      if (!r) return null;
      const before = { ...r };
      Object.assign(r, u.$set || {}); (u.$unset ? Object.keys(u.$unset) : []).forEach((k) => delete r[k]);
      return o.new ? wrapDoc(r) : before;
    },
  };
  return M;
}

const User = makeModel('User');
const Trip = makeModel('Trip', {}, { ownerId: User });
const Membership = makeModel('Membership', { status: 'active', sheetShareStatus: 'none' }, { userId: User, tripId: Trip }, (a, b) => String(a.tripId) === String(b.tripId) && String(a.userId) === String(b.userId));
const JoinRequest = makeModel('JoinRequest', { status: 'Pending', message: '' }, { userId: User, tripId: Trip }, (a, b) => a.status === 'Pending' && b.status === 'Pending' && String(a.tripId) === String(b.tripId) && String(a.userId) === String(b.userId));
const DataSource = makeModel('DataSource');
const ActivityLog = makeModel('ActivityLog');

// 假 Google Drive：用一個陣列模擬試算表權限
class GoogleAuthError extends Error {}
class GoogleApiError extends Error { constructor(code) { super(code); this.code = code; } }
const drive = { perms: [], failNext: null, calls: [], writersCanShare: true };
const google = {
  GoogleAuthError, GoogleApiError,
  async listPermissions() { drive.calls.push('list'); if (drive.failNext) { const e = drive.failNext; drive.failNext = null; throw e; } return drive.perms.map((p) => ({ ...p })); },
  async grantWriter(_o, _f, email) { drive.calls.push('grant:' + email); if (drive.failNext) { const e = drive.failNext; drive.failNext = null; throw e; } const p = { id: 'p' + (++seq), emailAddress: email, role: 'writer', type: 'user' }; drive.perms.push(p); return p.id; },
  async removePermission(_o, _f, id) { drive.calls.push('remove:' + id); const i = drive.perms.findIndex((p) => p.id === id); if (i < 0) throw new GoogleApiError('NOT_FOUND'); drive.perms.splice(i, 1); },
  async setWritersCanShare(_o, _f, v) { drive.writersCanShare = v; },
  async setTrashed(_o, _f, v) { if (drive.failTrash) throw new GoogleApiError('GOOGLE_API'); drive.trashed = !!v; },
  async ensurePlatformAccess() { drive.perms.push({ id: 'pf', emailAddress: 'bot@x.com', role: 'writer', type: 'user' }); },
};

const mocks = {
  mongoose: { Schema: class { constructor() {} index() {} }, model: () => ({}) },
  [path.resolve('server/models/User.js')]: User, [path.resolve('server/models/Trip.js')]: Trip,
  [path.resolve('server/models/Membership.js')]: Membership, [path.resolve('server/models/JoinRequest.js')]: JoinRequest,
  [path.resolve('server/models/DataSource.js')]: DataSource, [path.resolve('server/models/ActivityLog.js')]: ActivityLog,
  [path.resolve('server/services/googleDrive.js')]: google,
};
const origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'mongoose') return mocks.mongoose;
  if (request === 'dotenv') return { config() {} };
  try { const abs = Module._resolveFilename(request, parent); if (mocks[abs]) return mocks[abs]; } catch (e) { /* fallthrough */ }
  return origLoad.call(this, request, parent, ...rest);
};
process.env.PLATFORM_GOOGLE_EMAIL = 'bot@x.com';
for (const k of ['MONGODB_URI', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) process.env[k] = 'x';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/api/auth/google/callback';
process.env.SESSION_SECRET = 'x'.repeat(40);

const join = require('../server/controllers/joinController');
const members = require('../server/controllers/memberController');
const sheetAccess = require('../server/services/sheetAccess');
const tripCtl = require('../server/controllers/tripController');
const { newToken } = require('../server/utils/invite');

const uid = (m) => (m.userId && m.userId._id) || m.userId;
let pass = 0, fail = 0;
const ck = (n, c, x) => { c ? pass++ : fail++; console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${!c && x !== undefined ? ' → ' + JSON.stringify(x) : ''}`); };
function call(handler, { user, trip, params = {}, body = {} }) {
  return new Promise((resolve, reject) => {
    const req = { user, trip, params, body, membership: null };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); return this; } };
    handler(req, res, reject);
  });
}

(async () => {
  const owner = await User.create({ name: 'Olive', email: 'own@x.com' });
  const alice = await User.create({ name: 'Alice', email: 'alice@x.com' });
  const bob = await User.create({ name: 'Bob', email: 'bob@x.com' });
  const trip = await Trip.create({ title: 'Tokyo', destination: 'JP', ownerId: owner._id, status: 'active' });
  await Membership.create({ tripId: trip._id, userId: owner._id, role: 'Owner' });
  await DataSource.create({ tripId: trip._id, spreadsheetId: 'S'.repeat(30), status: 'active' });
  drive.perms = [{ id: 'o', emailAddress: 'own@x.com', role: 'owner', type: 'user' }, { id: 'pf', emailAddress: 'bot@x.com', role: 'writer', type: 'user' }];

  // 邀請連結
  let r = await call(join.createInvite, { user: owner, trip });
  const token = r.body.token;
  ck('產生邀請連結（48 字元）', r.status === 200 && /^[0-9a-f]{48}$/.test(token));
  r = await call(join.getInvite, { user: owner, trip });
  ck('Owner 可取回同一個連結（加密儲存可解密）', r.body.enabled && r.body.token === token);
  const stored = Trip.rows[0];
  ck('資料庫只存雜湊與密文，不存明文', !JSON.stringify(stored).includes(token));
  r = await call(join.previewInvite, { user: alice, params: { token: newToken() } });
  ck('錯誤的邀請碼 → 404', r.status === 404 && r.body.code === 'INVITE_INVALID');
  r = await call(join.previewInvite, { user: alice, params: { token: 'not-a-token' } });
  ck('格式不符 → 404', r.status === 404);
  r = await call(join.previewInvite, { user: alice, params: { token } });
  ck('預覽：可申請', r.body.state === 'can_apply' && r.body.trip.title === 'Tokyo');

  // 申請
  r = await call(join.applyToJoin, { user: alice, params: { token }, body: { message: '我是 Alice' } });
  ck('送出申請 → Pending', r.status === 201);
  r = await call(join.applyToJoin, { user: alice, params: { token }, body: {} });
  ck('重複申請被擋（409 ALREADY_PENDING）', r.status === 409 && r.body.code === 'ALREADY_PENDING', r);
  r = await call(join.applyToJoin, { user: bob, params: { token }, body: { message: 'x'.repeat(201) } });
  ck('附註超過 200 字被擋', r.status === 400);
  r = await call(join.applyToJoin, { user: owner, params: { token }, body: {} });
  ck('已是成員（Owner）不能申請', r.status === 409 && r.body.code === 'ALREADY_MEMBER');
  await call(join.applyToJoin, { user: bob, params: { token }, body: {} });

  r = await call(join.listRequests, { user: owner, trip });
  ck('Owner 看到 2 筆待審核，含 Email', r.body.requests.length === 2 && r.body.requests[0].user.email === 'alice@x.com');
  const reqAlice = r.body.requests[0].id, reqBob = r.body.requests[1].id;

  // 核准
  r = await call(join.approveRequest, { user: owner, trip, params: { rid: reqAlice }, body: { role: 'Admin' } });
  ck('核准時角色必須是 Editor/Viewer', r.status === 400);
  r = await call(join.approveRequest, { user: owner, trip, params: { rid: reqAlice }, body: { role: 'Editor' } });
  ck('核准 Alice 為 Editor → 成功並授予試算表權限', r.status === 200 && r.body.sheet.status === 'granted', r);
  ck('試算表上 Alice 是 writer', drive.perms.some((p) => p.emailAddress === 'alice@x.com' && p.role === 'writer'));
  ck('已關閉 writersCanShare', drive.writersCanShare === false);
  r = await call(join.approveRequest, { user: owner, trip, params: { rid: reqAlice }, body: { role: 'Editor' } });
  ck('同一筆不能重複核准', r.status === 409 && r.body.code === 'ALREADY_REVIEWED');
  const nGrant = drive.calls.filter((c) => c === 'grant:alice@x.com').length;
  ck('重複核准沒有重複授權', nGrant === 1, nGrant);
  r = await call(join.approveRequest, { user: owner, trip, params: { rid: reqBob }, body: { role: 'Viewer' } });
  ck('核准 Bob 為 Viewer → 不授予試算表權限', r.status === 200 && !drive.perms.some((p) => p.emailAddress === 'bob@x.com'));
  ck('Alice 的成員關係為 Editor/granted', Membership.rows.find((m) => uid(m) === alice._id).sheetShareStatus === 'granted');

  // 其他旅行的申請不能被這個旅行的 Owner 審核
  const trip2 = await Trip.create({ title: 'Other', destination: 'X', ownerId: bob._id, status: 'active' });
  const carol = await User.create({ name: 'Carol', email: 'carol@x.com' });
  const jr2 = await JoinRequest.create({ tripId: trip2._id, userId: carol._id });
  r = await call(join.approveRequest, { user: owner, trip, params: { rid: jr2._id }, body: { role: 'Viewer' } });
  ck('不能審核別的旅行的申請', r.status === 404);

  // 角色變更
  const mAlice = Membership.rows.find((m) => uid(m) === alice._id);
  r = await call(members.changeRole, { user: owner, trip, params: { mid: mAlice._id }, body: { role: 'Viewer' } });
  ck('Editor → Viewer：移除試算表編輯權限', r.status === 200 && !drive.perms.some((p) => p.emailAddress === 'alice@x.com'), drive.perms);
  ck('Alice 狀態回到 none', mAlice.sheetShareStatus === 'none');
  const mBob = Membership.rows.find((m) => uid(m) === bob._id);
  r = await call(members.changeRole, { user: owner, trip, params: { mid: mBob._id }, body: { role: 'Editor' } });
  ck('Viewer → Editor：授予權限', drive.perms.some((p) => p.emailAddress === 'bob@x.com' && p.role === 'writer'));
  const mOwner = Membership.rows.find((m) => uid(m) === owner._id);
  r = await call(members.changeRole, { user: owner, trip, params: { mid: mOwner._id }, body: { role: 'Viewer' } });
  ck('Owner 的角色不能被變更', r.status === 409 && r.body.code === 'OWNER_PROTECTED');
  r = await call(members.revokeMember, { user: owner, trip, params: { mid: mOwner._id } });
  ck('Owner 不能被撤銷', r.status === 409 && mOwner.status === 'active');

  // Drive 失敗：網站權限仍生效，狀態標記為 failed
  drive.failNext = new GoogleApiError('PERMISSION_DENIED');
  r = await call(members.changeRole, { user: owner, trip, params: { mid: mAlice._id }, body: { role: 'Editor' } });
  ck('Drive 失敗：網站角色已變更但標記 failed', mAlice.role === 'Editor' && mAlice.sheetShareStatus === 'failed' && r.body.sheet.status === 'failed', { role: mAlice.role, s: mAlice.sheetShareStatus });
  r = await call(members.retryShare, { user: owner, trip, params: { mid: mAlice._id } });
  ck('重試成功 → granted', mAlice.sheetShareStatus === 'granted' && drive.perms.some((p) => p.emailAddress === 'alice@x.com'));

  // 撤銷
  drive.failNext = new GoogleApiError('PERMISSION_DENIED');
  r = await call(members.revokeMember, { user: owner, trip, params: { mid: mBob._id } });
  ck('撤銷：網站權限立即失效，即使 Drive 失敗', mBob.status === 'revoked' && mBob.sheetShareStatus === 'revoke_failed');
  ck('撤銷：Bob 仍在試算表上（待重試）', drive.perms.some((p) => p.emailAddress === 'bob@x.com'));
  r = await call(members.retryShare, { user: owner, trip, params: { mid: mBob._id } });
  ck('撤銷重試成功 → 試算表上完全移除', !drive.perms.some((p) => p.emailAddress === 'bob@x.com') && mBob.sheetShareStatus === 'none');
  ck('Bob 的核准紀錄變成 Revoked', JoinRequest.rows.find((x) => uid(x) === bob._id).status === 'Revoked');
  r = await call(join.previewInvite, { user: bob, params: { token } });
  ck('被撤銷者必須重新申請', r.body.state === 'revoked_can_reapply');
  r = await call(join.applyToJoin, { user: bob, params: { token }, body: {} });
  ck('被撤銷者可重新申請', r.status === 201);
  const jrBob2 = JoinRequest.rows.find((x) => uid(x) === bob._id && x.status === 'Pending');
  r = await call(join.approveRequest, { user: owner, trip, params: { rid: jrBob2._id }, body: { role: 'Viewer' } });
  ck('重新核准：沿用同一筆成員關係並恢復 active', Membership.rows.filter((m) => uid(m) === bob._id).length === 1 && mBob.status === 'active' && mBob.role === 'Viewer');

  // 拒絕
  const dave = await User.create({ name: 'Dave', email: 'dave@x.com' });
  await call(join.applyToJoin, { user: dave, params: { token }, body: {} });
  const jrD = JoinRequest.rows.find((x) => uid(x) === dave._id);
  r = await call(join.rejectRequest, { user: owner, trip, params: { rid: jrD._id } });
  ck('拒絕申請', r.status === 200 && jrD.status === 'Rejected' && !Membership.rows.some((m) => m.userId === dave._id));
  r = await call(join.rejectRequest, { user: owner, trip, params: { rid: jrD._id } });
  ck('已處理的申請不能再拒絕', r.status === 409);

  // 對帳
  drive.perms.push({ id: 'x1', emailAddress: 'bob@x.com', role: 'writer', type: 'user' }); // Viewer 被手動加了編輯權
  drive.perms = drive.perms.filter((p) => p.emailAddress !== 'alice@x.com'); // Editor 被手動拿掉
  drive.perms.push({ id: 'x2', emailAddress: 'stranger@x.com', role: 'writer', type: 'user' });
  r = await call(members.syncPermissions, { user: owner, trip });
  const rep = r.body.report;
  ck('對帳：補發遺失的 Editor 權限', rep.granted.length === 1 && drive.perms.some((p) => p.emailAddress === 'alice@x.com'), rep);
  ck('對帳：移除 Viewer 的編輯權限', rep.removed.length === 1 && !drive.perms.some((p) => p.id === 'x1'), rep);
  ck('對帳：陌生人只回報、不移除', rep.unknown.length === 1 && drive.perms.some((p) => p.id === 'x2'));

  // 解除連結
  const ds = DataSource.rows[0];
  await sheetAccess.revokeAllForUnlink(trip, ds);
  ck('解除連結：所有成員權限被移除（Owner 與平台帳號不動）', !drive.perms.some((p) => ['alice@x.com', 'bob@x.com'].includes(p.emailAddress)) && drive.perms.some((p) => p.id === 'o') && drive.perms.some((p) => p.id === 'pf'), drive.perms);
  await sheetAccess.grantAllEditors(trip);
  ck('重新連結：補發給既有 Editor', drive.perms.some((p) => p.emailAddress === 'alice@x.com') && !drive.perms.some((p) => p.emailAddress === 'bob@x.com'));

  // 停用邀請
  await call(join.disableInvite, { user: owner, trip });
  r = await call(join.previewInvite, { user: dave, params: { token } });
  ck('停用後邀請連結立即失效', r.status === 404);
  const old = token;
  await call(join.createInvite, { user: owner, trip });
  r = await call(join.previewInvite, { user: dave, params: { token: old } });
  ck('重新產生後舊連結失效', r.status === 404);

  // 封存 / 還原 / 永久刪除
  const tripDoc = Trip.rows.find((t) => t._id === trip._id);
  drive.perms = drive.perms.filter((p) => p.id === 'o' || p.id === 'pf');
  await sheetAccess.grantAllEditors(trip);
  const mAliceId = Membership.rows.find((m) => uid(m) === alice._id)._id;
  ck('封存前 Alice（Editor）在試算表上', drive.perms.some((p) => p.emailAddress === 'alice@x.com'));
  r = await call(tripCtl.archiveTrip, { user: owner, trip: tripDoc });
  ck('封存：旅行狀態變 archived', r.status === 200 && tripDoc.status === 'archived');
  ck('封存：試算表移到垃圾桶', drive.trashed === true);
  ck('封存：成員的試算表權限被移除，Owner 與平台帳號保留', !drive.perms.some((p) => p.emailAddress === 'alice@x.com') && drive.perms.some((p) => p.id === 'o') && drive.perms.some((p) => p.id === 'pf'));
  ck('封存：成員關係保留（供還原用）', Membership.rows.some((m) => m._id === mAliceId && m.status === 'active'));
  r = await call(tripCtl.listArchived, { user: owner });
  ck('已封存清單包含這個旅行', r.body.trips.length === 1 && r.body.trips[0].title === 'Tokyo');
  r = await call(tripCtl.listArchived, { user: alice });
  ck('別人的已封存清單是空的', r.body.trips.length === 0);
  r = await call(tripCtl.restoreTrip, { user: alice, params: { id: tripDoc._id } });
  ck('非 Owner 不能還原（404）', r.status === 404);
  r = await call(tripCtl.deleteTrip, { user: alice, params: { id: tripDoc._id }, body: { confirmTitle: 'Tokyo' } });
  ck('非 Owner 不能永久刪除（404）', r.status === 404);
  r = await call(tripCtl.restoreTrip, { user: owner, params: { id: tripDoc._id } });
  ck('還原：旅行恢復 active、試算表移出垃圾桶', r.status === 200 && tripDoc.status === 'active' && drive.trashed === false);
  ck('還原：補發 Editor 的試算表權限', drive.perms.some((p) => p.emailAddress === 'alice@x.com' && p.role === 'writer'));
  r = await call(tripCtl.deleteTrip, { user: owner, params: { id: tripDoc._id }, body: { confirmTitle: 'Tokyo' } });
  ck('未封存的旅行不能永久刪除', r.status === 404);
  drive.failTrash = true;
  r = await call(tripCtl.archiveTrip, { user: owner, trip: tripDoc });
  ck('垃圾桶失敗：仍封存成功並回報警告', r.status === 200 && tripDoc.status === 'archived' && r.body.warnings.includes('SHEET_TRASH_FAILED'));
  drive.failTrash = false;
  r = await call(tripCtl.deleteTrip, { user: owner, params: { id: tripDoc._id }, body: { confirmTitle: 'tokyo' } });
  ck('名稱不符不能刪除', r.status === 400 && r.body.code === 'CONFIRM_MISMATCH' && Trip.rows.some((t) => t._id === tripDoc._id));
  r = await call(tripCtl.deleteTrip, { user: owner, params: { id: tripDoc._id }, body: { confirmTitle: 'Tokyo' } });
  ck('永久刪除：旅行、成員、申請、資料來源都清掉', r.status === 200 && !Trip.rows.some((t) => t._id === tripDoc._id) && !Membership.rows.some((m) => String(m.tripId && m.tripId._id || m.tripId) === String(tripDoc._id)) && !JoinRequest.rows.some((j) => String(j.tripId) === String(tripDoc._id)) && !DataSource.rows.some((d) => String(d.tripId) === String(tripDoc._id)));

  // 沒有任何行程內容的寫入端點
  const routes = require('fs').readFileSync('server/routes/trips.js', 'utf8');
  ck('trips 路由沒有行程內容的新增/修改/刪除', !/(schedule|notes).*router\.(post|put|patch|delete)|router\.(post|put|patch|delete)\([^)]*(schedule|notes)/i.test(routes));

  console.log(`\n${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
