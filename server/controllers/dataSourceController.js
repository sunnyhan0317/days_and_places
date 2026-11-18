const env = require('../config/env');
const DataSource = require('../models/DataSource');
const GoogleCredential = require('../models/GoogleCredential');
const ActivityLog = require('../models/ActivityLog');
const google = require('../services/googleDrive');
const { callAppsScript, AppsScriptError } = require('../services/appsScript');
const { describe, dropCache } = require('../services/tripData');

const PENDING_STALE_MS = 5 * 60 * 1000;
const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function integrationReady() {
  return !!(env.appsScript.url && env.appsScript.hmacSecret && env.platformEmail);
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
          }
        : { connected: false, pending: !!ds },
    });
  } catch (err) {
    next(err);
  }
}

async function initWithRetry(fileId, payload) {
  // 剛分享完，Apps Script 那端偶爾需要幾秒才看得到新檔案
  let lastErr;
  for (let i = 0; i < 4; i++) {
    try {
      return await callAppsScript('initSheet', fileId, payload);
    } catch (err) {
      lastErr = err;
      if (!(err instanceof AppsScriptError) || err.code !== 'SPREADSHEET_NOT_FOUND') throw err;
      await sleep(2000);
    }
  }
  throw lastErr;
}

// POST /api/trips/:id/data-source（僅 Owner）：建立新的 Google Sheets 並連結
async function createDataSource(req, res, next) {
  const trip = req.trip;
  const owner = req.user;

  if (!integrationReady()) {
    return res.status(503).json({ ok: false, code: 'NOT_CONFIGURED', message: '伺服器尚未完成 Google 整合設定（APPS_SCRIPT_URL、APPS_SCRIPT_HMAC_SECRET、PLATFORM_GOOGLE_EMAIL）' });
  }
  const needsAuth = () =>
    res.status(409).json({ ok: false, code: 'NEEDS_GOOGLE_AUTH', authUrl: `/api/google/connect?tripId=${trip.id}` });

  let ds = null;
  let fileId = null;
  try {
    // 先確認授權可用，避免建立鎖之後才失敗
    try {
      await google.getAuthedClient(owner._id);
    } catch (err) {
      if (err instanceof google.GoogleAuthError) return needsAuth();
      if (err.code === 'NOT_CONFIGURED') return res.status(503).json({ ok: false, code: 'NOT_CONFIGURED', message: err.message });
      throw err;
    }

    const existing = await DataSource.findOne({ tripId: trip._id });
    if (existing) {
      if (existing.status !== 'pending') return res.status(409).json({ ok: false, code: 'ALREADY_CONNECTED', message: '這個旅行已經連結 Google Sheets' });
      if (Date.now() - existing.updatedAt < PENDING_STALE_MS) return res.status(409).json({ ok: false, code: 'IN_PROGRESS', message: '正在建立中，請稍候' });
      await existing.deleteOne(); // 上次建立中斷且已逾時，清除後重來
    }

    try {
      ds = await DataSource.create({ tripId: trip._id, connectedBy: owner._id, status: 'pending' });
    } catch (err) {
      if (err.code === 11000) return res.status(409).json({ ok: false, code: 'IN_PROGRESS', message: '正在建立中，請稍候' });
      throw err;
    }

    const file = await google.createSpreadsheet(owner._id, `Days & Places - ${trip.title}`);
    fileId = file.id;

    let permissionId = '';
    if (owner.email.toLowerCase() !== env.platformEmail) {
      permissionId = await google.shareWithPlatform(owner._id, fileId, env.platformEmail);
    }

    const init = await initWithRetry(fileId, {
      tripId: trip.id,
      tripName: trip.title,
      destination: trip.destination,
      startDate: trip.startDate,
      endDate: trip.endDate,
      description: trip.description,
      timezone: 'Asia/Taipei',
      mode: 'new',
      installTriggers: true,
    });

    ds.set({
      spreadsheetId: fileId,
      status: 'active',
      statusDetail: '',
      ownerAuthStatus: 'ok',
      schemaVersion: init.schemaVersion,
      triggerInstalled: !!init.triggersInstalled,
      platformPermissionId: permissionId,
      lastSyncedAt: new Date(),
    });
    await ds.save();
    dropCache(trip._id);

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

    if (err instanceof google.GoogleAuthError) return needsAuth();
    if (err instanceof google.GoogleApiError) return res.status(503).json({ ok: false, code: err.code, message: err.message });
    if (err instanceof AppsScriptError) {
      const friendly = {
        SPREADSHEET_NOT_FOUND: '平台帳號無法存取新建立的試算表，請確認 PLATFORM_GOOGLE_EMAIL 是否為部署 Apps Script 的帳號',
        TIMEOUT: 'Apps Script 回應逾時，請稍後再試',
      }[err.code];
      return res.status(502).json({ ok: false, code: `APPS_SCRIPT_${err.code}`, message: friendly || `Apps Script 錯誤（${err.code}）` });
    }
    next(err);
  }
}

module.exports = { getDataSource, createDataSource };
