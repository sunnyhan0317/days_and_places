const env = require('../config/env');
const DataSource = require('../models/DataSource');
const GoogleCredential = require('../models/GoogleCredential');
const ActivityLog = require('../models/ActivityLog');
const google = require('../services/googleDrive');
const sheetAccess = require('../services/sheetAccess');
const { callAppsScript, AppsScriptError } = require('../services/appsScript');
const { describe, dropCache } = require('../services/tripData');

const PENDING_STALE_MS = 5 * 60 * 1000;
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const SHEET_ID = /^[A-Za-z0-9_-]{20,}$/;
const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 流程中「預期內」的失敗，會直接轉成對使用者友善的回應
class FlowError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || {};
  }
}

function integrationReady() {
  return !!(env.appsScript.url && env.appsScript.hmacSecret && env.platformEmail);
}

// 剛分享完，Apps Script 那端偶爾需要幾秒才看得到檔案
async function withRetryNotFound(fn) {
  let lastErr;
  for (let i = 0; i < 4; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!(err instanceof AppsScriptError) || err.code !== 'SPREADSHEET_NOT_FOUND') throw err;
      await sleep(2000);
    }
  }
  throw lastErr;
}

// 把各種已知錯誤轉成回應；回傳 true 表示已處理
function respondKnownError(res, err, trip) {
  if (err instanceof FlowError) {
    res.status(err.status).json({ ok: false, code: err.code, message: err.message, ...err.extra });
    return true;
  }
  if (err instanceof google.GoogleAuthError) {
    res.status(409).json({ ok: false, code: 'NEEDS_GOOGLE_AUTH', authUrl: `/api/google/connect?tripId=${trip.id}` });
    return true;
  }
  if (err instanceof google.GoogleApiError) {
    res.status(503).json({ ok: false, code: err.code, message: err.message });
    return true;
  }
  if (err instanceof AppsScriptError) {
    if (err.code === 'BOUND_TO_OTHER_TRIP') {
      res.status(409).json({ ok: false, code: 'SHEET_IN_USE', message: '這份試算表已被其他旅行使用。' });
      return true;
    }
    const friendly = {
      SPREADSHEET_NOT_FOUND: '平台帳號無法存取這份試算表，請確認 PLATFORM_GOOGLE_EMAIL 是否為部署 Apps Script 的帳號。',
      TIMEOUT: 'Apps Script 回應逾時，請稍後再試。',
      BAD_ACTION: 'Apps Script 尚未更新到最新版本，請重新部署後再試。',
    }[err.code];
    res.status(502).json({ ok: false, code: `APPS_SCRIPT_${err.code}`, message: friendly || `Apps Script 錯誤（${err.code}）` });
    return true;
  }
  return false;
}

// 更換資料來源成功後，釋放舊的試算表：移除觸發器與（由本系統新增的）平台權限。盡力而為，不影響新連結
async function releaseOldSource(ownerId, old) {
  const warnings = [];
  if (!old.spreadsheetId) return warnings;
  try {
    await callAppsScript('removeTrigger', old.spreadsheetId);
  } catch (e) {
    warnings.push('TRIGGER_REMOVE_FAILED');
  }
  const createdByUs = old.platformShareCreatedByUs !== false && !!old.platformPermissionId;
  if (createdByUs) {
    try {
      await google.removePermission(ownerId, old.spreadsheetId, old.platformPermissionId);
    } catch (e) {
      if (!(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND')) warnings.push('PERMISSION_REMOVE_FAILED');
    }
  }
  return warnings;
}

// GET /api/trips/:id/data-source（僅 Owner）
async function getDataSource(req, res, next) {
  try {
    const ok = await google.checkAuthHealth(req.user._id);
    const cred = await GoogleCredential.findOne({ userId: req.user._id });
    const googleAuthorized = ok && !!cred && cred.status === 'active';

    const ds = await DataSource.findOne({ tripId: req.trip._id });
    if (ds) {
      const want = ok ? 'ok' : 'revoked';
      if (ds.ownerAuthStatus !== want) {
        ds.ownerAuthStatus = want;
        await DataSource.updateOne({ _id: ds._id }, { $set: { ownerAuthStatus: want } });
      }
    }

    res.json({
      ok: true,
      googleAuthorized,
      integrationReady: integrationReady(),
      source: ds && ds.status !== 'pending'
        ? {
            connected: true,
            status: ds.status,
            message: describe(ds.status, ds.statusDetail),
            ownerAuth: ds.ownerAuthStatus,
            spreadsheetUrl: sheetUrl(ds.spreadsheetId),
            lastSyncedAt: ds.lastSyncedAt || null,
            upgradeAvailable: !!(ds.features && (ds.features.mapUrl === false || ds.features.chinese === false)),
            upgradeMapUrl: !!(ds.features && ds.features.mapUrl === false),
            upgradeChinese: !!(ds.features && ds.features.chinese === false),
          }
        : { connected: false, pending: !!ds },
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/trips/:id/data-source（僅 Owner）：建立新的 Google Sheets 並連結
async function createDataSource(req, res, next) {
  const trip = req.trip;
  const owner = req.user;
  if (!integrationReady()) {
    return res.status(503).json({ ok: false, code: 'NOT_CONFIGURED', message: '伺服器尚未完成 Google 整合設定（APPS_SCRIPT_URL、APPS_SCRIPT_HMAC_SECRET、PLATFORM_GOOGLE_EMAIL）' });
  }

  let ds = null;
  let fileId = null;
  try {
    try {
      await google.getAuthedClient(owner._id);
    } catch (err) {
      if (err.code === 'NOT_CONFIGURED') return res.status(503).json({ ok: false, code: 'NOT_CONFIGURED', message: err.message });
      throw err;
    }

    const existing = await DataSource.findOne({ tripId: trip._id });
    if (existing) {
      if (existing.status !== 'pending') throw new FlowError(409, 'ALREADY_CONNECTED', '這個旅行已經連結 Google Sheets');
      if (Date.now() - existing.updatedAt < PENDING_STALE_MS) throw new FlowError(409, 'IN_PROGRESS', '正在建立中，請稍候');
      await existing.deleteOne();
    }
    try {
      ds = await DataSource.create({ tripId: trip._id, connectedBy: owner._id, status: 'pending' });
    } catch (err) {
      if (err.code === 11000) throw new FlowError(409, 'IN_PROGRESS', '正在建立中，請稍候');
      throw err;
    }

    const file = await google.createSpreadsheet(owner._id, `Days & Places - ${trip.title}`);
    fileId = file.id;

    let permissionId = '';
    if (owner.email.toLowerCase() !== env.platformEmail) {
      permissionId = await google.shareWithPlatform(owner._id, fileId, env.platformEmail);
    }

    const init = await withRetryNotFound(() =>
      callAppsScript('initSheet', fileId, {
        tripId: trip.id, tripName: trip.title, destination: trip.destination,
        startDate: trip.startDate, endDate: trip.endDate, description: trip.description,
        timezone: 'Asia/Taipei', mode: 'new', installTriggers: true,
      })
    );

    ds.set({
      spreadsheetId: fileId, status: 'active', statusDetail: '', ownerAuthStatus: 'ok',
      schemaVersion: init.schemaVersion, triggerInstalled: !!init.triggersInstalled,
      features: { mapUrl: init.mapUrl === 'added' || init.mapUrl === 'present' ? true : (init.mapUrl === 'blocked' ? null : false) },
      platformPermissionId: permissionId, platformShareCreatedByUs: !!permissionId,
      lastSyncedAt: new Date(),
    });
    await ds.save();
    dropCache(trip._id);
    await sheetAccess.grantAllEditors(trip).catch((e) => console.error('[sheetAccess] 補發 Editor 權限失敗：', e.message));

    await ActivityLog.create({
      tripId: trip._id, actorId: owner._id, action: 'datasource.create',
      meta: { spreadsheetId: fileId, warnings: init.warnings || [] },
    });
    res.status(201).json({ ok: true, spreadsheetUrl: sheetUrl(fileId), warnings: init.warnings || [] });
  } catch (err) {
    // 建立到一半失敗：盡力清理，避免遺留半成品試算表與觸發器
    if (fileId) {
      await callAppsScript('removeTrigger', fileId).catch(() => {});
      await google.deleteFile(owner._id, fileId).catch((e) => console.error('[datasource] 清理試算表失敗：', e.message));
    }
    if (ds) await DataSource.deleteOne({ _id: ds._id }).catch(() => {});
    if (!respondKnownError(res, err, trip)) next(err);
  }
}

// POST /api/trips/:id/data-source/link（僅 Owner）：連結既有的 Google Sheets
// 兩階段：confirm=false 只檢查並回報「將補建哪些工作表」；confirm=true 才真正連結。
// 檢查階段結束後會撤回剛新增的平台權限，避免使用者放棄時留下分享設定。
async function linkDataSource(req, res, next) {
  const trip = req.trip;
  const owner = req.user;
  if (!integrationReady()) {
    return res.status(503).json({ ok: false, code: 'NOT_CONFIGURED', message: '伺服器尚未完成 Google 整合設定' });
  }
  const body = req.body || {};
  const spreadsheetId = typeof body.spreadsheetId === 'string' ? body.spreadsheetId.trim() : '';
  const confirm = body.confirm === true;
  const replace = body.replace === true; // 更換資料來源：新連結成功後才釋放舊的
  if (!SHEET_ID.test(spreadsheetId)) {
    return res.status(400).json({ ok: false, code: 'VALIDATION', message: '試算表 ID 格式不正確' });
  }

  let ds = null;
  let old = null;
  let access = null;
  let keep = false;
  let initAttempted = false;
  try {
    const existing = await DataSource.findOne({ tripId: trip._id });
    if (existing) {
      if (existing.status === 'pending') {
        if (Date.now() - existing.updatedAt < PENDING_STALE_MS) throw new FlowError(409, 'IN_PROGRESS', '正在處理中，請稍候');
        if (confirm) await existing.deleteOne();
      } else if (replace) {
        old = existing;
        if (old.spreadsheetId === spreadsheetId) throw new FlowError(422, 'SAME_SHEET', '這已經是目前連結的試算表。');
      } else {
        throw new FlowError(409, 'ALREADY_CONNECTED', '這個旅行已經連結 Google Sheets，請使用「更換資料來源」或先解除連結。');
      }
    }

    // 1. 確認本應用程式真的取得這份檔案的存取權（Picker 選取後才會有），且是擁有者
    let info;
    try {
      info = await google.getFileInfo(owner._id, spreadsheetId);
    } catch (err) {
      if (err instanceof google.GoogleApiError && err.code === 'NOT_FOUND') {
        throw new FlowError(404, 'NOT_ACCESSIBLE', '無法存取這份試算表。請重新選取，並確認使用的是登入網站的同一個 Google 帳號。');
      }
      throw err;
    }
    if (info.trashed) throw new FlowError(422, 'TRASHED', '這份試算表在垃圾桶中，請先還原。');
    if (info.mimeType !== SHEET_MIME) throw new FlowError(422, 'NOT_SPREADSHEET', '選取的檔案不是 Google 試算表。');
    if (!info.ownedByMe) throw new FlowError(403, 'NOT_OWNER', '只能連結你自己擁有的試算表，這樣才能管理成員的編輯權限。');

    // 2. 同一份試算表不能被多個旅行使用
    const inUse = await DataSource.findOne({ spreadsheetId, tripId: { $ne: trip._id } }).select('_id');
    if (inUse) throw new FlowError(409, 'SHEET_IN_USE', '這份試算表已被其他旅行使用。');

    // 3. 讓平台帳號（Apps Script 的執行身分）取得編輯權限
    access = owner.email.toLowerCase() === env.platformEmail
      ? { permissionId: '', createdByUs: false }
      : await google.ensurePlatformAccess(owner._id, spreadsheetId, env.platformEmail);

    // 4. 檢查格式（不修改任何內容）
    const v = await withRetryNotFound(() => callAppsScript('validateSheet', spreadsheetId, { tripId: trip.id }));
    if (v.boundToOtherTrip) throw new FlowError(409, 'SHEET_IN_USE', '這份試算表已被其他旅行使用。');
    if (v.conflicts.length) {
      const names = v.conflicts.map((c) => c.sheet);
      throw new FlowError(422, 'SCHEMA_CONFLICT',
        `試算表已有同名但格式不符的工作表：${names.join('、')}。為避免覆蓋你的資料，未做任何修改。請先把這些工作表改名後再試。`,
        { conflicts: names });
    }

    if (!confirm) {
      return res.json({ ok: true, check: { name: info.name, missing: v.missing, boundHere: !!v.bound } });
    }

    // 5. 確認連結：補建缺少的工作表（不動既有資料）、補上缺少的 ID、安裝觸發器
    if (!old) {
      try {
        ds = await DataSource.create({ tripId: trip._id, connectedBy: owner._id, status: 'pending' });
      } catch (err) {
        if (err.code === 11000) throw new FlowError(409, 'IN_PROGRESS', '正在處理中，請稍候');
        throw err;
      }
    }
    initAttempted = true;
    const init = await withRetryNotFound(() =>
      callAppsScript('initSheet', spreadsheetId, {
        tripId: trip.id, tripName: trip.title, destination: trip.destination,
        startDate: trip.startDate, endDate: trip.endDate, description: trip.description,
        mode: 'existing', installTriggers: true,
      })
    );

    // 新的試算表已經完全就緒，才動到資料庫中的舊連結（失敗時舊連結維持不變）
    // 必須在更新文件「之前」記下舊連結的資訊，否則之後讀到的會是新值
    const oldSnapshot = old ? {
      spreadsheetId: old.spreadsheetId,
      platformPermissionId: old.platformPermissionId,
      platformShareCreatedByUs: old.platformShareCreatedByUs,
    } : null;
    const oldSpreadsheetId = oldSnapshot ? oldSnapshot.spreadsheetId : '';
    const target = old || ds;
    target.set({
      spreadsheetId, status: 'active', statusDetail: '', ownerAuthStatus: 'ok',
      schemaVersion: init.schemaVersion, triggerInstalled: !!init.triggersInstalled,
      features: { mapUrl: init.mapUrl === 'added' || init.mapUrl === 'present' ? true : (init.mapUrl === 'blocked' ? null : false) },
      platformPermissionId: access.permissionId, platformShareCreatedByUs: access.createdByUs,
      lastSyncedAt: new Date(),
    });
    if (old) target.set('lastVersion', undefined);
    await target.save();
    keep = true;
    dropCache(trip._id);

    // 換成另一份試算表：舊的那份移除所有成員權限，新的那份補發權限給既有 Editor
    if (oldSnapshot) {
      const rv = await sheetAccess.revokeAllForUnlink(trip, oldSnapshot).catch(() => ({ failed: 1 }));
      if (rv.failed) init.warnings = [...(init.warnings || []), 'MEMBER_PERMISSION_REMOVE_FAILED'];
    }
    await sheetAccess.grantAllEditors(trip).catch((e) => console.error('[sheetAccess] 補發 Editor 權限失敗：', e.message));
    const releaseWarnings = oldSnapshot ? await releaseOldSource(owner._id, oldSnapshot) : [];

    await ActivityLog.create({
      tripId: trip._id, actorId: owner._id, action: old ? 'datasource.replace' : 'datasource.link',
      meta: {
        spreadsheetId, created: init.initialized, backfilled: init.backfilled,
        warnings: init.warnings || [], replacedSpreadsheetId: oldSpreadsheetId || undefined, releaseWarnings,
      },
    });
    res.status(201).json({
      ok: true, spreadsheetUrl: sheetUrl(spreadsheetId), replaced: !!old,
      created: init.initialized, backfilled: init.backfilled || {},
      warnings: init.warnings || [], releaseWarnings,
    });
  } catch (err) {
    if (!respondKnownError(res, err, trip)) next(err);
  } finally {
    if (!keep) {
      // 沒有完成連結：還原本次新增的東西（不刪除任何使用者原有的工作表或資料）
      if (initAttempted) await callAppsScript('removeTrigger', spreadsheetId).catch(() => {});
      if (ds) await DataSource.deleteOne({ _id: ds._id }).catch(() => {});
      if (access && access.createdByUs && access.permissionId) {
        await google.removePermission(owner._id, spreadsheetId, access.permissionId).catch((e) => {
          if (!(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND')) console.error('[datasource] 撤回平台權限失敗：', e.message);
        });
      }
    }
  }
}

// DELETE /api/trips/:id/data-source（僅 Owner）：解除連結。不會刪除試算表本身。
async function unlinkDataSource(req, res, next) {
  const trip = req.trip;
  const owner = req.user;
  try {
    const ds = await DataSource.findOne({ tripId: trip._id });
    if (!ds) return res.status(409).json({ ok: false, code: 'NOT_CONNECTED', message: '這個旅行尚未連結 Google Sheets' });

    const warnings = [];
    if (ds.spreadsheetId) {
      // 先移除所有成員在這份試算表的權限，再解除連結
      const rv = await sheetAccess.revokeAllForUnlink(trip, ds);
      if (rv.failed) warnings.push('MEMBER_PERMISSION_REMOVE_FAILED');
      try {
        await callAppsScript('removeTrigger', ds.spreadsheetId);
      } catch (e) {
        warnings.push('TRIGGER_REMOVE_FAILED');
      }
      const createdByUs = ds.platformShareCreatedByUs !== false && !!ds.platformPermissionId;
      if (createdByUs) {
        try {
          await google.removePermission(owner._id, ds.spreadsheetId, ds.platformPermissionId);
        } catch (e) {
          if (!(e instanceof google.GoogleApiError && e.code === 'NOT_FOUND')) warnings.push('PERMISSION_REMOVE_FAILED');
        }
      }
    }

    await ds.deleteOne();
    dropCache(trip._id);
    await ActivityLog.create({
      tripId: trip._id, actorId: owner._id, action: 'datasource.unlink',
      meta: { spreadsheetId: ds.spreadsheetId, warnings },
    });
    res.json({ ok: true, warnings });
  } catch (err) {
    next(err);
  }
}

const EXPECTED_SCHEMA_VERSION = '2.1';

// POST /api/trips/:id/data-source/upgrade（僅 Owner）：升級既有試算表（新增地圖連結欄位、改成中文、隱藏系統欄位）並重建觸發器
async function upgradeDataSource(req, res, next) {
  try {
    const ds = await DataSource.findOne({ tripId: req.trip._id });
    if (!ds || ds.status === 'pending') {
      return res.status(409).json({ ok: false, code: 'NOT_CONNECTED', message: '這個旅行尚未連結 Google Sheets' });
    }
    let result;
    try {
      result = await callAppsScript('upgradeSchema', ds.spreadsheetId, { tripId: req.trip.id });
    } catch (err) {
      if (respondKnownError(res, err, req.trip)) return;
      throw err;
    }
    // 回傳的格式版本不是最新 → Apps Script 還是舊版（貼了程式碼卻沒有重新部署成「新版本」）
    if (result.schemaVersion !== EXPECTED_SCHEMA_VERSION) {
      return res.json({ ok: true, outdatedScript: true, scriptVersion: result.scriptVersion || null, expectedSchemaVersion: EXPECTED_SCHEMA_VERSION });
    }
    const mapUrl = result.mapUrl === 'added' || result.mapUrl === 'present' ? true : (result.mapUrl === 'blocked' ? null : false);
    const localized = result.localized || null;
    const chinese = localized ? localized.blocked.length === 0 : undefined;
    const set = { 'features.mapUrl': mapUrl };
    if (chinese !== undefined) set['features.chinese'] = chinese;
    await DataSource.updateOne({ _id: ds._id }, { $set: set });
    dropCache(req.trip._id);
    await ActivityLog.create({ tripId: req.trip._id, actorId: req.user._id, action: 'datasource.upgrade', meta: { mapUrl: result.mapUrl, localized } });
    res.json({ ok: true, mapUrl: result.mapUrl, localized });
  } catch (err) {
    next(err);
  }
}

module.exports = { getDataSource, createDataSource, linkDataSource, unlinkDataSource, upgradeDataSource };
