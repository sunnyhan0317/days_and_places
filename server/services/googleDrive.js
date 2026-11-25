const crypto = require('crypto');
const { OAuth2Client, CodeChallengeMethod } = require('google-auth-library');
const env = require('../config/env');
const GoogleCredential = require('../models/GoogleCredential');
const { encrypt, decrypt } = require('../utils/crypto');

// 最小權限：drive.file 只能存取「本 App 建立」或「使用者明確選取」的檔案
const CONNECT_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive.file'];
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

class GoogleAuthError extends Error {
  constructor(message = 'Google 授權已失效，需要重新授權') {
    super(message);
    this.code = 'AUTH_REVOKED';
  }
}
class GoogleApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const newClient = (redirectUri) =>
  new OAuth2Client({ clientId: env.google.clientId, clientSecret: env.google.clientSecret, redirectUri });

// ---------- 授權流程（與登入分開的第二次授權） ----------

async function buildConnectRequest(loginHint) {
  const client = newClient(env.google.sheetsRedirectUri);
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  const state = crypto.randomBytes(24).toString('hex');
  const url = client.generateAuthUrl({
    access_type: 'offline',       // 取得 Refresh Token
    prompt: 'consent',            // 確保每次都回傳 Refresh Token
    include_granted_scopes: true, // 增量授權
    scope: CONNECT_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
    login_hint: loginHint,
  });
  return { url, state, codeVerifier };
}

async function exchangeConnectCode(code, codeVerifier) {
  const client = newClient(env.google.sheetsRedirectUri);
  const { tokens } = await client.getToken({ code, codeVerifier });
  const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: env.google.clientId });
  const payload = ticket.getPayload();
  return {
    refreshToken: tokens.refresh_token || null,
    scopes: String(tokens.scope || '').split(' ').filter(Boolean),
    sub: payload.sub,
  };
}

const healthCache = new Map();

async function saveCredential(userId, refreshToken, scopes) {
  await GoogleCredential.findOneAndUpdate(
    { userId },
    { refreshTokenEnc: encrypt(refreshToken, userId), scopes, status: 'active', grantedAt: new Date() },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  healthCache.delete(String(userId));
}

// ---------- 呼叫 Google API ----------

function isInvalidGrant(err) {
  const data = err && err.response && err.response.data;
  return (data && data.error === 'invalid_grant') || String((err && err.message) || '').includes('invalid_grant');
}

async function markInvalid(cred) {
  cred.status = 'invalid';
  await cred.save();
  healthCache.set(String(cred.userId), { ok: false, at: Date.now() });
}

async function getAuthedClient(userId) {
  const cred = await GoogleCredential.findOne({ userId }).select('+refreshTokenEnc');
  if (!cred || cred.status !== 'active') throw new GoogleAuthError();
  let refreshToken;
  try {
    refreshToken = decrypt(cred.refreshTokenEnc, userId);
  } catch (e) {
    // 金鑰更換或資料毀損：無法解密，等同授權失效
    await markInvalid(cred);
    throw new GoogleAuthError();
  }
  const client = newClient();
  client.setCredentials({ refresh_token: refreshToken });
  return { client, cred, refreshToken };
}

async function googleRequest(userId, req) {
  const { client, cred } = await getAuthedClient(userId);
  try {
    const res = await client.request(req);
    return res.data;
  } catch (err) {
    if (isInvalidGrant(err)) {
      await markInvalid(cred);
      throw new GoogleAuthError();
    }
    const status = err.response && err.response.status;
    const reason = err.response && err.response.data && err.response.data.error && err.response.data.error.errors &&
      err.response.data.error.errors[0] && err.response.data.error.errors[0].reason;
    if (status === 403 && reason === 'accessNotConfigured') {
      throw new GoogleApiError('API_NOT_ENABLED', '請在 Google Cloud 專案啟用 Google Drive API');
    }
    if (status === 401) {
      await markInvalid(cred);
      throw new GoogleAuthError();
    }
    if (status === 404) throw new GoogleApiError('NOT_FOUND', '找不到檔案，或本應用程式沒有存取權');
    throw new GoogleApiError('GOOGLE_API', `Google API 錯誤（${status || err.code || 'unknown'}）`);
  }
}

const DRIVE = 'https://www.googleapis.com/drive/v3/files';

async function createSpreadsheet(userId, name) {
  const data = await googleRequest(userId, {
    url: DRIVE,
    method: 'POST',
    params: { fields: 'id,name' },
    data: { name, mimeType: 'application/vnd.google-apps.spreadsheet' },
  });
  return { id: data.id, name: data.name };
}

// 把試算表以「編輯者」身分分享給平台帳號（Apps Script 以該帳號執行），不寄通知信
async function shareWithPlatform(userId, fileId, platformEmail) {
  const data = await googleRequest(userId, {
    url: `${DRIVE}/${encodeURIComponent(fileId)}/permissions`,
    method: 'POST',
    params: { sendNotificationEmail: false, fields: 'id' },
    data: { type: 'user', role: 'writer', emailAddress: platformEmail },
  });
  return data.id;
}

async function listPermissions(userId, fileId) {
  const data = await googleRequest(userId, {
    url: `${DRIVE}/${encodeURIComponent(fileId)}/permissions`,
    params: { fields: 'permissions(id,emailAddress,role,type)', pageSize: 100 },
  });
  return data.permissions || [];
}

// 授予某人「編輯者」。不寄通知信
const grantWriter = shareWithPlatform;

// 關閉「編輯者可再分享」，避免 Editor 自行把試算表分享給網站成員名單以外的人
async function setWritersCanShare(userId, fileId, value) {
  await googleRequest(userId, {
    url: `${DRIVE}/${encodeURIComponent(fileId)}`,
    method: 'PATCH',
    params: { fields: 'id' },
    data: { writersCanShare: !!value },
  });
}

// 移到（或移出）Google Drive 垃圾桶。垃圾桶內的檔案 30 天內可由 Owner 自行救回
async function setTrashed(userId, fileId, trashed) {
  await googleRequest(userId, {
    url: `${DRIVE}/${encodeURIComponent(fileId)}`,
    method: 'PATCH',
    params: { fields: 'id' },
    data: { trashed: !!trashed },
  });
}

async function deleteFile(userId, fileId) {
  await googleRequest(userId, { url: `${DRIVE}/${encodeURIComponent(fileId)}`, method: 'DELETE' });
}

// 取得檔案基本資訊，用來確認 Picker 選到的檔案：本應用程式是否真的取得存取權、是否為擁有者
async function getFileInfo(userId, fileId) {
  return googleRequest(userId, {
    url: `${DRIVE}/${encodeURIComponent(fileId)}`,
    params: { fields: 'id,name,mimeType,ownedByMe,trashed' },
  });
}

async function removePermission(userId, fileId, permissionId) {
  await googleRequest(userId, {
    url: `${DRIVE}/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}`,
    method: 'DELETE',
  });
}

// 確保平台帳號有編輯權限。若已有權限就沿用（createdByUs=false），這樣失敗或解除連結時不會誤刪使用者原本的分享設定
async function ensurePlatformAccess(userId, fileId, platformEmail) {
  const list = await googleRequest(userId, {
    url: `${DRIVE}/${encodeURIComponent(fileId)}/permissions`,
    params: { fields: 'permissions(id,emailAddress,role,type)' },
  });
  const existing = (list.permissions || []).find(
    (p) => p.type === 'user' && String(p.emailAddress || '').toLowerCase() === platformEmail
  );
  if (existing && ['writer', 'owner', 'organizer', 'fileOrganizer'].includes(existing.role)) {
    return { permissionId: existing.id, createdByUs: false };
  }
  const permissionId = await shareWithPlatform(userId, fileId, platformEmail);
  return { permissionId, createdByUs: true };
}

// ---------- 授權健康檢查（偵測 Owner 是否在 Google 帳號端撤銷授權） ----------

async function checkAuthHealth(userId) {
  const key = String(userId);
  const hit = healthCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.ok;

  let ok;
  try {
    const { client } = await getAuthedClient(userId);
    await client.getAccessToken(); // 強制以 Refresh Token 換取新的 Access Token
    ok = true;
  } catch (err) {
    if (err instanceof GoogleAuthError) {
      ok = false;
    } else if (isInvalidGrant(err)) {
      const cred = await GoogleCredential.findOne({ userId });
      if (cred) await markInvalid(cred);
      ok = false;
    } else {
      return true; // 暫時性網路問題，不改變狀態也不快取
    }
  }
  healthCache.set(key, { ok, at: Date.now() });
  return ok;
}

// 使用者主動撤銷：通知 Google 撤銷並刪除本地密文
async function revokeAndForget(userId) {
  try {
    const { client, refreshToken } = await getAuthedClient(userId);
    await client.revokeToken(refreshToken);
  } catch (e) {
    /* 已失效或網路問題：仍然刪除本地紀錄 */
  }
  await GoogleCredential.deleteOne({ userId });
  healthCache.delete(String(userId));
}

module.exports = {
  DRIVE_FILE_SCOPE,
  GoogleAuthError,
  GoogleApiError,
  buildConnectRequest,
  exchangeConnectCode,
  saveCredential,
  getAuthedClient,
  createSpreadsheet,
  shareWithPlatform,
  deleteFile,
  getFileInfo,
  removePermission,
  listPermissions,
  grantWriter,
  setWritersCanShare,
  setTrashed,
  ensurePlatformAccess,
  checkAuthHealth,
  revokeAndForget,
};
