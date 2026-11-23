const env = require('../config/env');
const DataSource = require('../models/DataSource');
const Membership = require('../models/Membership');
const User = require('../models/User');
const google = require('./googleDrive');
const { planReconcile, WRITE_ROLES } = require('../utils/permissionPlan');

const lc = (s) => String(s || '').trim().toLowerCase();

async function connectedSource(trip) {
  const ds = await DataSource.findOne({ tripId: trip._id });
  return ds && ds.status !== 'pending' && ds.spreadsheetId ? ds : null;
}

function errCode(err) {
  if (err instanceof google.GoogleAuthError) return 'AUTH_REVOKED';
  if (err instanceof google.GoogleApiError) return err.code;
  return 'UNKNOWN';
}

async function setShare(membership, status, error, permissionId) {
  const set = { sheetShareStatus: status, sheetShareError: error || '' };
  if (permissionId !== undefined) set.sheetPermissionId = permissionId;
  else if (status === 'none') set.sheetPermissionId = '';
  await Membership.updateOne({ _id: membership._id }, { $set: set });
  membership.sheetShareStatus = status;
}

// 授予 Editor 試算表編輯權限。失敗時不影響網站權限，只記錄狀態讓 Owner 重試。
async function grantEditor(trip, membership, email) {
  const ds = await connectedSource(trip);
  if (!ds) {
    await setShare(membership, 'none', '');
    return { status: 'no_datasource' };
  }
  try {
    try {
      await google.setWritersCanShare(trip.ownerId, ds.spreadsheetId, false);
    } catch (e) {
      if (e instanceof google.GoogleAuthError) throw e; // 其他錯誤不阻擋授權，對帳時會再嘗試
    }
    const perms = await google.listPermissions(trip.ownerId, ds.spreadsheetId);
    const existing = perms.find((p) => p.type === 'user' && lc(p.emailAddress) === lc(email) && WRITE_ROLES.has(p.role));
    const permissionId = existing ? existing.id : await google.grantWriter(trip.ownerId, ds.spreadsheetId, email);
    await setShare(membership, 'granted', '', permissionId);
    return { status: 'granted' };
  } catch (err) {
    const code = errCode(err);
    await setShare(membership, 'failed', code);
    return { status: 'failed', code };
  }
}

// 移除成員在試算表上的權限。mode：'writers' 只移除編輯權限（降為 Viewer）；'all' 移除全部（撤銷成員）
async function revokeAccess(trip, membership, email, mode) {
  const ds = await connectedSource(trip);
  if (!ds) {
    await setShare(membership, 'none', '');
    return { status: 'no_datasource' };
  }
  try {
    const perms = await google.listPermissions(trip.ownerId, ds.spreadsheetId);
    const targets = perms.filter(
      (p) => p.type === 'user' && lc(p.emailAddress) === lc(email) && p.role !== 'owner' && (mode === 'all' || WRITE_ROLES.has(p.role))
    );
    for (const p of targets) {
      try {
        await google.removePermission(trip.ownerId, ds.spreadsheetId, p.id);
      } catch (e) {
        if (!(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND')) throw e; // 已經不存在就當作成功
      }
    }
    await setShare(membership, 'none', '');
    return { status: 'revoked', removed: targets.length };
  } catch (err) {
    const code = errCode(err);
    await setShare(membership, 'revoke_failed', code);
    return { status: 'revoke_failed', code };
  }
}

// 解除試算表連結時，一併移除所有成員的權限
async function revokeAllForUnlink(trip, ds) {
  const members = await Membership.find({
    tripId: trip._id,
    sheetShareStatus: { $in: ['granted', 'failed', 'revoke_failed'] },
  }).populate('userId', 'email');
  if (!members.length) return { failed: 0 };

  let perms;
  try {
    perms = await google.listPermissions(trip.ownerId, ds.spreadsheetId);
  } catch (err) {
    await Membership.updateMany({ _id: { $in: members.map((m) => m._id) } }, { $set: { sheetShareStatus: 'revoke_failed', sheetShareError: errCode(err) } });
    return { failed: members.length };
  }
  let failed = 0;
  for (const m of members) {
    if (!m.userId) continue;
    const targets = perms.filter((p) => p.type === 'user' && lc(p.emailAddress) === lc(m.userId.email) && p.role !== 'owner');
    try {
      for (const p of targets) {
        try { await google.removePermission(trip.ownerId, ds.spreadsheetId, p.id); }
        catch (e) { if (!(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND')) throw e; }
      }
      await setShare(m, 'none', '');
    } catch (err) {
      failed += 1;
      await setShare(m, 'revoke_failed', errCode(err));
    }
  }
  return { failed };
}

// 連結（或重新連結）試算表後，把權限補發給既有的 Editor
async function grantAllEditors(trip) {
  const editors = await Membership.find({ tripId: trip._id, role: 'Editor', status: 'active' }).populate('userId', 'email');
  for (const m of editors) {
    if (m.userId) await grantEditor(trip, m, m.userId.email);
  }
}

// 對帳：以試算表上「實際的」權限為準，修正與成員名單不一致的地方
async function syncTrip(trip) {
  const ds = await connectedSource(trip);
  if (!ds) return { connected: false };

  const owner = await User.findById(trip.ownerId).select('email');
  const memberships = await Membership.find({ tripId: trip._id }).populate('userId', 'email name');
  const members = memberships
    .filter((m) => m.userId)
    .map((m) => ({ membershipId: String(m._id), email: m.userId.email, name: m.userId.name, role: m.role, status: m.status }));
  const byId = new Map(memberships.map((m) => [String(m._id), m]));
  const nameOf = (membershipId) => (members.find((x) => x.membershipId === membershipId) || {}).name || '';

  let perms;
  try {
    perms = await google.listPermissions(trip.ownerId, ds.spreadsheetId);
  } catch (err) {
    return { connected: true, error: errCode(err) };
  }
  const plan = planReconcile({ perms, members, platformEmail: env.platformEmail, ownerEmail: owner ? owner.email : '' });
  const report = { connected: true, granted: [], removed: [], failed: [], unknown: plan.unknown, publicSharing: plan.publicSharing, platform: 'ok' };

  if (plan.platformMissing) {
    try {
      await google.ensurePlatformAccess(trip.ownerId, ds.spreadsheetId, env.platformEmail);
      report.platform = 'repaired';
    } catch (e) {
      report.platform = 'failed';
    }
  }

  for (const k of plan.keep) {
    const m = byId.get(k.membershipId);
    if (m && m.sheetShareStatus !== 'granted') await setShare(m, 'granted', '', k.permissionId);
  }
  for (const g of plan.grant) {
    const m = byId.get(g.membershipId);
    const r = await grantEditor(trip, m, g.email);
    (r.status === 'granted' ? report.granted : report.failed).push({ name: nameOf(g.membershipId), email: g.email, code: r.code });
  }
  for (const r of plan.remove) {
    const m = byId.get(r.membershipId);
    try {
      await google.removePermission(trip.ownerId, ds.spreadsheetId, r.permissionId);
      if (m) await setShare(m, 'none', '');
      report.removed.push({ name: nameOf(r.membershipId), email: r.email });
    } catch (err) {
      if (err instanceof google.GoogleApiError && err.code === 'NOT_FOUND') {
        if (m) await setShare(m, 'none', '');
        report.removed.push({ name: nameOf(r.membershipId), email: r.email });
      } else {
        if (m) await setShare(m, 'revoke_failed', errCode(err));
        report.failed.push({ name: nameOf(r.membershipId), email: r.email, code: errCode(err) });
      }
    }
  }
  try { await google.setWritersCanShare(trip.ownerId, ds.spreadsheetId, false); } catch (e) { /* 不影響對帳結果 */ }
  return report;
}

module.exports = { grantEditor, revokeAccess, revokeAllForUnlink, grantAllEditors, syncTrip };
