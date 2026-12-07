const DataSource = require('../models/DataSource');
const { callAppsScript, AppsScriptError } = require('./appsScript');

// 同步策略：
//  - 3 秒內重複請求直接用快取（避免多位成員同時開頁面造成 Apps Script 壓力）
//  - 其餘情況先呼叫輕量的 getVersion，版本沒變就沿用快取，變了才 getAll
//  - 超過 5 分鐘即使版本相同也完整重讀一次（保險機制，補償觸發器可能漏掉的變更）
//  - 同一個旅行的並行請求共用一次讀取（single-flight）
const DEBOUNCE_MS = 3000;
const FULL_REFRESH_MS = 5 * 60 * 1000;
const cache = new Map(); // tripId -> { version, data, checkedAt, fetchedAt }
const inflight = new Map();

const MESSAGES = {
  not_found: '無法存取這份試算表，可能已被刪除，或已移除平台帳號的存取權。請通知旅行擁有者。',
  schema_invalid: '試算表格式不正確，無法讀取。',
  unreachable: '暫時無法讀取試算表，請稍後再試。',
};

function describe(status, detail) {
  const base = MESSAGES[status] || '';
  return detail ? `${base}（${detail}）` : base;
}

function classify(err) {
  if (!(err instanceof AppsScriptError)) return { status: 'unreachable', detail: '' };
  switch (err.code) {
    case 'SPREADSHEET_NOT_FOUND':
      return { status: 'not_found', detail: '' };
    case 'SCHEMA_INVALID': {
      const d = err.details || {};
      const TITLE = { TripInfo: '旅行資訊', Schedule: '行程', Notes: '備註', Settings: '系統設定' };
      const names = [...(d.missing || []), ...((d.conflicts || []).map((c) => c.sheet))].map((n) => TITLE[n] || n);
      return { status: 'schema_invalid', detail: names.length ? `缺少或格式不符：${names.join('、')}` : '' };
    }
    case 'TRIP_MISMATCH':
      return { status: 'schema_invalid', detail: '試算表與此旅行不相符' };
    default:
      if (['BAD_SIGNATURE', 'CONFIG_ERROR', 'NOT_CONFIGURED', 'BAD_ACTION', 'BAD_REQUEST'].includes(err.code)) {
        console.error('[tripData] 整合設定錯誤：', err.code, err.message);
      }
      return { status: 'unreachable', detail: '' };
  }
}

async function saveStatus(ds, status, detail, version, features) {
  const throttled = ds.status === 'active' && status === 'active' && ds.lastSyncedAt && Date.now() - ds.lastSyncedAt < 60000;
  if (throttled && ds.statusDetail === '') return;
  const set = { status, statusDetail: detail || '' };
  if (status === 'active') {
    set.lastSyncedAt = new Date();
    if (version) set.lastVersion = { dataVersion: version.dataVersion, scheduleRows: version.scheduleRows };
    if (version && version.schemaVersion) set.schemaVersion = version.schemaVersion;
    if (features) {
      const blocked = ds.features && ds.features.mapUrl === null && !features.mapUrl; // 被佔用的欄位維持 null，避免一直提示升級
      set['features.mapUrl'] = blocked ? null : !!features.mapUrl;
      if (typeof features.chinese === 'boolean') set['features.chinese'] = features.chinese;
    }
  }
  await DataSource.updateOne({ _id: ds._id }, { $set: set });
  ds.status = status;
  ds.statusDetail = set.statusDetail;
  if (set.lastSyncedAt) ds.lastSyncedAt = set.lastSyncedAt;
}

const sameVersion = (a, b) => a && b && a.dataVersion === b.dataVersion && a.scheduleRows === b.scheduleRows;

async function doLoad(ds, force) {
  const key = String(ds.tripId);
  const entry = cache.get(key);
  const now = Date.now();

  if (entry && !force && now - entry.checkedAt < DEBOUNCE_MS) {
    return { data: entry.data, stale: false, status: 'active', message: '' };
  }

  try {
    const version = await callAppsScript('getVersion', ds.spreadsheetId, { tripId: key });
    if (entry && !force && now - entry.fetchedAt < FULL_REFRESH_MS && sameVersion(version, entry.version)) {
      entry.checkedAt = Date.now();
      await saveStatus(ds, 'active', '', version);
      return { data: entry.data, stale: false, status: 'active', message: '' };
    }

    const data = await callAppsScript('getAll', ds.spreadsheetId, { tripId: key });
    cache.set(key, { version, data, checkedAt: Date.now(), fetchedAt: Date.now() });
    await saveStatus(ds, 'active', '', version, data.features);
    return { data, stale: false, status: 'active', message: '' };
  } catch (err) {
    const { status, detail } = classify(err);
    await saveStatus(ds, status, detail, null).catch(() => {});
    // 有舊資料就繼續提供並標示為「可能過時」；沒有就回報狀態
    if (entry) return { data: entry.data, stale: true, status, message: describe(status, detail) };
    return { data: null, stale: false, status, message: describe(status, detail) };
  }
}

function loadTripData(ds, { force = false } = {}) {
  const key = String(ds.tripId);
  if (inflight.has(key)) return inflight.get(key);
  const p = doLoad(ds, force).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function dropCache(tripId) {
  cache.delete(String(tripId));
}

module.exports = { loadTripData, dropCache, describe };
