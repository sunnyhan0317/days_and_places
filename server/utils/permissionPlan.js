const lc = (s) => String(s || '').trim().toLowerCase();
const WRITE_ROLES = new Set(['writer', 'organizer', 'fileOrganizer', 'owner']);

/**
 * perms:   Drive 上實際的權限 [{ id, emailAddress, role, type }]
 * members: 資料庫成員 [{ membershipId, email, role: Owner|Editor|Viewer, status: active|revoked }]
 *
 * 規則：
 *  - 有效的 Editor：必須有編輯權限，沒有就要授予
 *  - 有效的 Viewer：不可以有編輯權限（唯讀權限不動）
 *  - 已撤銷的成員：不可以有任何權限
 *  - 不是成員、也不是擁有者／平台帳號的人若有權限，只「回報」，不自動移除（可能是擁有者自己分享的）
 */
function planReconcile({ perms, members, platformEmail, ownerEmail }) {
  const userPerms = perms.filter((p) => p.type === 'user' && lc(p.emailAddress));
  const byEmail = {};
  userPerms.forEach((p) => { (byEmail[lc(p.emailAddress)] = byEmail[lc(p.emailAddress)] || []).push(p); });

  const grant = [];
  const keep = [];
  const remove = [];
  const activeEmails = new Set();

  members.forEach((m) => {
    const email = lc(m.email);
    if (!email) return;
    const mine = (byEmail[email] || []).filter((p) => p.role !== 'owner');

    if (m.status === 'active') activeEmails.add(email);
    if (m.status === 'active' && m.role === 'Owner') return;

    if (m.status === 'active' && m.role === 'Editor') {
      const has = mine.find((p) => WRITE_ROLES.has(p.role));
      if (has) keep.push({ membershipId: m.membershipId, permissionId: has.id });
      else grant.push({ membershipId: m.membershipId, email });
      return;
    }
    mine.forEach((p) => {
      if (m.status === 'revoked' || WRITE_ROLES.has(p.role)) {
        remove.push({ membershipId: m.membershipId, permissionId: p.id, email, role: p.role });
      }
    });
  });

  const removedEmails = new Set(remove.map((r) => r.email));
  const ignored = new Set([lc(platformEmail), lc(ownerEmail)]);
  const unknown = userPerms
    .filter((p) => p.role !== 'owner')
    .map((p) => ({ email: lc(p.emailAddress), role: p.role }))
    .filter((p) => !ignored.has(p.email) && !activeEmails.has(p.email) && !removedEmails.has(p.email));

  const publicSharing = perms
    .filter((p) => p.type === 'anyone' || p.type === 'domain')
    .map((p) => ({ type: p.type, role: p.role }));

  const platformMissing = !!platformEmail && lc(platformEmail) !== lc(ownerEmail) && !byEmail[lc(platformEmail)];

  return { grant, keep, remove, unknown, publicSharing, platformMissing };
}

module.exports = { planReconcile, WRITE_ROLES };
