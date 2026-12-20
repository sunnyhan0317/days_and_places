// 旅行資訊同步、網頁修改旅行資訊、移動時間（server 端）測試。不連網、不連資料庫。執行：node scripts/test-trip-info.js
const Module = require('module');
let pass = 0, fail = 0;
const ck = (n, c, x) => { c ? pass++ : fail++; console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${!c && x !== undefined ? ' → ' + JSON.stringify(x) : ''}`); };

// ---------- 假的相依模組 ----------
const events = [];
class AppsScriptError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details; } }
class GoogleAuthError extends Error {} class GoogleApiError extends Error {}
let gas = async () => ({});
let tripDataSchedule = [];
const dropped = [];
const activity = [];
let dsDoc = null;
const updates = [];
const stubs = {
  mongoose: { startSession: async () => ({}) },
  '../models/Trip': { updateOne: async (q, u) => { updates.push(u.$set); } },
  '../models/Membership': {}, '../models/JoinRequest': {},
  '../models/ActivityLog': { create: async (d) => { activity.push(d); events.push('log'); } },
  '../models/DataSource': { findOne: async () => dsDoc },
  '../services/googleDrive': { GoogleAuthError, GoogleApiError },
  '../services/sheetAccess': {},
  '../services/tripData': { dropCache: (id) => { dropped.push(String(id)); events.push('drop'); }, loadTripData: async () => ({ data: { schedule: tripDataSchedule }, stale: false }) },
  '../services/appsScript': { AppsScriptError, callAppsScript: (...a) => gas(...a) },
  './appsScript': { AppsScriptError, callAppsScript: (...a) => gas(...a) },
};
const orig = Module._load;
Module._load = function (request, parent, isMain) { if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request]; return orig.apply(this, arguments); };
const { updateTrip } = require('../server/controllers/tripController');
const { planSync } = require('../server/services/tripSync');
const { validateTripBasics, validateTripInput, dateRangeError } = require('../server/utils/tripValidation');
const { buildLegs, getTravelTimes, clearCache } = require('../server/services/travel');

function mkTrip(over = {}) {
  const t = { _id: 'T1', id: 'T1', title: '京都', destination: '京都', startDate: '2026-12-10', endDate: '2026-12-14', description: '', coverUrl: '', sheetMode: 'new', ...over };
  t.saves = 0; t.save = async function () { this.saves++; events.push('save'); };
  return t;
}
const mkRes = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
async function patch(trip, body, role = 'Owner') { const res = mkRes(); await updateTrip({ trip, membership: { role }, user: { _id: 'U1' }, body }, res, (e) => { throw e; }); return res; }
const body = (o = {}) => ({ title: '京都', destination: '京都', startDate: '2026-12-10', endDate: '2026-12-14', description: '', coverUrl: '', ...o });

(async () => {
  // ---------- 驗證規則 ----------
  ck('驗證：正常輸入沒有錯誤', Object.keys(validateTripBasics(body()).errors).length === 0);
  ck('驗證：名稱／目的地空白、介紹太長', Object.keys(validateTripBasics(body({ title: ' ', destination: '', description: 'x'.repeat(1001) })).errors).sort().join() === 'description,destination,title');
  ck('驗證：不存在的日期、結束早於開始、超過 366 天', validateTripBasics(body({ startDate: '2026-02-30' })).errors.startDate && validateTripBasics(body({ endDate: '2026-12-01' })).errors.endDate && validateTripBasics(body({ endDate: '2028-01-01' })).errors.endDate);
  ck('驗證：封面必須是 https', validateTripBasics(body({ coverUrl: 'http://x.com/a.jpg' })).errors.coverUrl && !validateTripBasics(body({ coverUrl: 'https://x.com/a.jpg' })).errors.coverUrl);
  ck('驗證：建立旅行不再需要選 sheetMode，沒填也通過', !validateTripInput(body()).errors.sheetMode && validateTripInput(body()).value.sheetMode === 'new' && !validateTripInput({ ...body(), sheetMode: 'x' }).errors.sheetMode);
  ck('驗證：dateRangeError', dateRangeError('2026-12-10', '2026-12-09') && !dateRangeError('2026-12-10', '2026-12-10'));

  // ---------- 試算表 → 網站 同步計畫 ----------
  const base = mkTrip();
  const info = (o = {}) => ({ trip_name: '京都', destination: '京都', start_date: '2026-12-10', end_date: '2026-12-14', description: '', ...o });
  ck('同步：沒有差異不更新', Object.keys(planSync(base, info())).length === 0);
  ck('同步：名稱、目的地、介紹、日期都能同步', JSON.stringify(planSync(base, info({ trip_name: '新', destination: '大阪', description: '介紹', start_date: '2026-12-20', end_date: '2026-12-22' }))) === JSON.stringify({ title: '新', destination: '大阪', description: '介紹', startDate: '2026-12-20', endDate: '2026-12-22' }));
  ck('同步：試算表把介紹清空，網站也跟著清空', planSync(mkTrip({ description: '舊' }), info({ description: '' })).description === '');
  ck('同步：名稱空白不採用，沿用網站原值', !('title' in planSync(base, info({ trip_name: '  ' }))));
  ck('同步：日期壞掉（格式、不存在、結束早於開始）一律不採用', ['', 'abc', '2026-02-30'].every((d) => !('startDate' in planSync(base, info({ start_date: d })))) && !('endDate' in planSync(base, info({ start_date: '2026-12-20', end_date: '2026-12-01' }))) && !('startDate' in planSync(base, info({ start_date: '2026-12-20', end_date: '2026-12-01' }))));
  ck('同步：日期要成對才採用（只改開始日期但結束日期無效 → 都不改）', !('startDate' in planSync(base, info({ start_date: '2026-12-11', end_date: 'bad' }))));
  ck('同步：一個欄位無效不影響其他欄位', JSON.stringify(planSync(base, info({ trip_name: '', destination: '大阪' }))) === '{"destination":"大阪"}');
  ck('同步：沒有旅行資訊（null）不動作', Object.keys(planSync(base, null)).length === 0);
  ck('同步：名稱超過 80 字不採用', !('title' in planSync(base, info({ trip_name: 'x'.repeat(81) }))));

  // ---------- 網頁修改旅行資訊 ----------
  let trip = mkTrip(); dsDoc = null; events.length = 0; activity.length = 0;
  let r = await patch(trip, body({ title: '新名稱', description: '新介紹' }));
  ck('修改：沒連結試算表 → 只更新網站', r.code === 200 && trip.title === '新名稱' && trip.saves === 1 && r.body.trip.title === '新名稱' && r.body.sheetSynced === false);
  ck('修改：寫入活動紀錄與清快取', activity[0] && activity[0].action === 'trip.update' && activity[0].meta.fields.includes('title') && dropped.includes('T1'));

  trip = mkTrip(); events.length = 0; let gasCalls = [];
  dsDoc = { status: 'active', spreadsheetId: 'S'.repeat(30) };
  gas = async (action, sid, p) => { gasCalls.push({ action, sid, p }); events.push('gas'); return {}; };
  r = await patch(trip, body({ title: '京都', destination: '大阪', startDate: '2026-12-20', endDate: '2026-12-22' }));
  ck('修改：已連結 → 先寫試算表、再存網站', r.code === 200 && events.indexOf('gas') < events.indexOf('save') && gasCalls.length === 1 && gasCalls[0].action === 'updateTripInfo', events);
  ck('修改：送去試算表的內容完整正確', JSON.stringify(gasCalls[0].p) === JSON.stringify({ tripId: 'T1', tripName: '京都', destination: '大阪', startDate: '2026-12-20', endDate: '2026-12-22', description: '' }));
  ck('修改：網站與回應都更新、標示已同步試算表', trip.destination === '大阪' && trip.startDate === '2026-12-20' && r.body.sheetSynced === true);

  trip = mkTrip(); events.length = 0; gasCalls = [];
  gas = async () => { throw new AppsScriptError('BAD_ACTION', 'Unknown action'); };
  r = await patch(trip, body({ title: '改不成' }));
  ck('修改：Apps Script 尚未更新 → 502，網站完全不改', r.code === 502 && r.body.code === 'SCRIPT_OUTDATED' && trip.title === '京都' && trip.saves === 0 && !events.includes('save'), r.body);
  ck('修改：失敗訊息明確告知「沒有被更改」並指引重新部署', /沒有被更改/.test(r.body.message) && /重新部署/.test(r.body.message));
  gas = async () => { throw new AppsScriptError('SPREADSHEET_NOT_FOUND', 'x'); };
  trip = mkTrip(); r = await patch(trip, body({ title: '改不成' }));
  ck('修改：試算表讀不到 → 502 且不改', r.code === 502 && r.body.code === 'SHEET_UNREACHABLE' && trip.saves === 0);
  gas = async () => { throw new AppsScriptError('TIMEOUT', 'x'); };
  trip = mkTrip(); r = await patch(trip, body({ title: '改不成' }));
  ck('修改：逾時 → 502 且不改', r.code === 502 && trip.title === '京都' && trip.saves === 0);

  gasCalls = []; gas = async (a, s, p) => { gasCalls.push(a); return {}; };
  trip = mkTrip(); r = await patch(trip, body({ coverUrl: 'https://x.com/c.jpg' }));
  ck('修改：只改封面（不在試算表）→ 不呼叫 Apps Script', r.code === 200 && gasCalls.length === 0 && trip.coverUrl === 'https://x.com/c.jpg');
  trip = mkTrip(); r = await patch(trip, body());
  ck('修改：內容沒變 → unchanged，不存檔也不呼叫 Apps Script', r.body.unchanged === true && trip.saves === 0 && gasCalls.length === 0);
  trip = mkTrip(); r = await patch(trip, body({ title: '' }));
  ck('修改：驗證失敗 → 400 與欄位錯誤，不呼叫 Apps Script', r.code === 400 && r.body.errors.title && gasCalls.length === 0 && trip.saves === 0);
  trip = mkTrip(); dsDoc = { status: 'pending', spreadsheetId: '' };
  r = await patch(trip, body({ title: '建立中' }));
  ck('修改：試算表建立中（尚未連結）→ 只更新網站', r.code === 200 && trip.title === '建立中' && gasCalls.length === 0);

  dsDoc = { status: 'active', spreadsheetId: 'S'.repeat(30) };
  tripDataSchedule = [{ date: '2026-12-10' }, { date: '2026-12-14' }, { date: '2026-12-15' }, { date: '2026-12-30' }];
  trip = mkTrip(); r = await patch(trip, body({ endDate: '2026-12-12' }));
  ck('修改：縮短日期 → 回報有幾個景點落在範圍外（不刪除）', r.body.outOfRange === 3, r.body);
  trip = mkTrip(); r = await patch(trip, body({ title: '只改名稱' }));
  ck('修改：沒改日期就不計算範圍外', r.body.outOfRange === 0);

  // ---------- 移動時間 ----------
  const S = (id, date, name, lat, lng, mode) => ({ schedule_id: id, date, place_name: name, latitude: lat, longitude: lng, transport_type: mode });
  const sched = [
    S('a', '2026-12-10', 'A', 34.99, 135.78, 'WALKING'),
    S('b', '2026-12-10', 'B', 35.0, 135.76, 'TRANSIT'),
    S('c', '2026-12-10', 'C', 35.03, 135.72, ''),            // 沒填交通方式：不查
    S('d', '2026-12-10', 'D', null, null, 'WALKING'),         // 沒座標：不查
    S('e', '2026-12-10', 'E', 35.04, 135.73, 'DRIVING'),      // 上一站沒座標：不查
    S('f', '2026-12-11', 'F', 34.7, 135.8, 'WALKING'),        // 當天第一站：不查（不跨日）
    S('g', '2026-12-11', 'G', 34.71, 135.81, 'bogus'),        // 不合法的交通方式：不查
    S('h', '2026-12-11', 'H', 34.72, 135.82, 'BICYCLING'),
  ];
  const legs = buildLegs(sched);
  ck('路段：只組出「同一天、相鄰、有座標、有交通方式」的路段', legs.map((l) => l.key).join() === 'b,h', legs.map((l) => l.key));
  ck('路段：座標四捨五入到 4 位', buildLegs([S('x', 'd', 'X', 1.123456, 2.654321, 'WALKING'), S('y', 'd', 'Y', 1.2, 2.3, 'WALKING')])[0].from.lat === 1.1235);

  clearCache();
  let calls = [];
  const okCall = async (action, sid, p) => { calls.push(p.legs.length); const results = {}; p.legs.forEach((l, i) => { results[l.key] = 10 + i; }); return { available: true, results, quotaExceeded: false }; };
  let t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: okCall, now: 1000 });
  ck('移動時間：回傳每段分鐘數', t.available && t.legs.b === 10 && t.legs.h === 11 && !t.partial, t);
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: okCall, now: 2000 });
  ck('移動時間：第二次用快取，不再呼叫 Apps Script', calls.length === 1 && t.legs.b === 10);
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: okCall, now: 1000 + 25 * 3600 * 1000 });
  ck('移動時間：超過 24 小時重新查詢', calls.length === 2);
  ck('移動時間：回應不含座標', !/latitude|longitude|lat|lng/.test(JSON.stringify(t)));

  clearCache();
  const big = []; for (let i = 0; i < 40; i++) { big.push(S('s' + i, '2026-12-10', 'P' + i, 35 + i * 0.01, 135, 'WALKING')); }
  calls = [];
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: big }, { call: okCall, now: 1 });
  ck('移動時間：單次最多 30 段、每次 Apps Script 最多 15 段，並標示 partial', calls.join() === '15,15' && Object.keys(t.legs).length === 30 && t.partial === true, { calls, n: Object.keys(t.legs).length });

  clearCache();
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: async () => ({ available: true, results: { b: null, h: 0 }, quotaExceeded: false }), now: 1 });
  ck('移動時間：查無路線／0 分鐘 → 不顯示（不編造）', Object.keys(t.legs).length === 0 && t.available === true);
  clearCache();
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: async () => ({ available: false, reason: 'NO_MAPS_SERVICE', results: {}, quotaExceeded: false }), now: 1 });
  ck('移動時間：沒有地圖服務 → available=false', t.available === false && t.reason === 'NO_MAPS_SERVICE');
  clearCache();
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: async () => ({ available: false, results: {}, quotaExceeded: true }), now: 1 });
  ck('移動時間：超過用量 → reason=QUOTA', t.available === false && t.reason === 'QUOTA');
  clearCache();
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: async () => ({ available: true, results: { b: 12 }, quotaExceeded: true }), now: 1 });
  ck('移動時間：用量中途用完 → 已查到的照常顯示，標示 partial', t.available === true && t.legs.b === 12 && t.partial === true);
  clearCache();
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: async () => { throw new AppsScriptError('BAD_ACTION', 'x'); }, now: 1 });
  ck('移動時間：Apps Script 尚未更新 → SCRIPT_OUTDATED', t.available === false && t.reason === 'SCRIPT_OUTDATED');
  clearCache();
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: async () => { throw new AppsScriptError('TIMEOUT', 'x'); }, now: 1 });
  ck('移動時間：逾時 → UPSTREAM，不丟例外', t.available === false && t.reason === 'UPSTREAM');
  clearCache();
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: [S('a', 'd', 'A', 1, 1, 'WALKING')] }, { call: async () => { throw new Error('不該被呼叫'); }, now: 1 });
  ck('移動時間：沒有可查的路段 → 不呼叫 Apps Script', t.available === true && Object.keys(t.legs).length === 0);
  clearCache();
  const noT = [S('a', 'd', 'A', 1, 1, ''), S('b', 'd', 'B', 2, 2, '')];
  const noC = [S('a', 'd', 'A', null, null, ''), S('b', 'd', 'B', null, null, 'WALKING')];
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: noT }, { call: async () => { throw new Error('x'); }, now: 1 });
  ck('移動時間：沒填交通方式 → NO_TRANSPORT（說明原因）', t.available === false && t.reason === 'NO_TRANSPORT');
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: noC }, { call: async () => { throw new Error('x'); }, now: 1 });
  ck('移動時間：缺座標 → NO_COORDS（說明原因）', t.available === false && t.reason === 'NO_COORDS');
  clearCache();
  t = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: async (a, s, p) => ({ available: true, results: { b: 9 }, quotaExceeded: false }), now: 1 });
  const again = await getTravelTimes({ spreadsheetId: 'S', tripId: 'T1', schedule: sched }, { call: okCall, now: 2 });
  ck('移動時間：沒有回傳結果的路段不快取（下次會再查）', t.legs.b === 9 && !('h' in t.legs) && again.legs.h !== undefined);

  Module._load = orig;
  console.log(`\n${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})();
