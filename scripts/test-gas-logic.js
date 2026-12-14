// Apps Script 邏輯測試：用記憶體內的假試算表（SpreadsheetApp／Maps 等都是假的）執行真正的 .gs 程式碼。
// 不連網、不碰真正的 Google 服務。執行：node scripts/test-gas-logic.js
// 注意：這只能驗證「我們寫的邏輯」，無法證明真實 Google 服務（Maps、保護範圍、觸發器）的行為。
const vm = require('vm');
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ck = (n, c, x) => { c ? pass++ : fail++; console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${!c && x !== undefined ? ' → ' + JSON.stringify(x) : ''}`); };

// ---------- 假的試算表 ----------
class Range {
  constructor(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
  getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh.get(this.r + i, this.c + j)); out.push(row); } return out; }
  getValue() { return this.sh.get(this.r, this.c); }
  setValues(v) { for (let i = 0; i < v.length; i++) for (let j = 0; j < v[i].length; j++) this.sh.set(this.r + i, this.c + j, v[i][j]); return this; }
  setValue(v) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.set(this.r + i, this.c + j, v); return this; }
  getNotes() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh.notes[`${this.r + i},${this.c + j}`] || ''); out.push(row); } return out; }
  setNotes(n) { n.forEach((row, i) => row.forEach((v, j) => { this.sh.notes[`${this.r + i},${this.c + j}`] = v; })); return this; }
  setNote(v) { this.sh.notes[`${this.r},${this.c}`] = v; return this; }
  clearNote() { delete this.sh.notes[`${this.r},${this.c}`]; return this; }
  setDataValidation(v) { this.sh.validations[`${this.c}`] = v; return this; }
  clearDataValidations() { delete this.sh.validations[`${this.c}`]; return this; }
  setNumberFormat() { return this; } setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; }
  protect() { return { setDescription() {}, setWarningOnly() {}, addEditor() {}, getEditors() { return []; }, removeEditor() {}, canDomainEdit() { return false; }, setDomainEdit() {} }; }
  getRow() { return this.r; } getColumn() { return this.c; } getLastRow() { return this.r + this.nr - 1; } getLastColumn() { return this.c + this.nc - 1; }
  getSheet() { return this.sh; }
}
class Sheet {
  constructor(name) { this.name = name; this.cells = {}; this.notes = {}; this.validations = {}; this.hidden = new Set(); this.maxR = 1000; this.maxC = 20; }
  get(r, c) { const v = this.cells[`${r},${c}`]; return v === undefined ? '' : v; }
  set(r, c, v) { this.cells[`${r},${c}`] = v; }
  getName() { return this.name; } setName(n) { this.name = n; }
  getLastRow() { let m = 0; for (const k of Object.keys(this.cells)) { if (this.cells[k] !== '') m = Math.max(m, Number(k.split(',')[0])); } return m; }
  getLastColumn() { let m = 0; for (const k of Object.keys(this.cells)) { if (this.cells[k] !== '') m = Math.max(m, Number(k.split(',')[1])); } return m; }
  getMaxRows() { return this.maxR; } getMaxColumns() { return this.maxC; }
  insertRowsAfter(_, n) { this.maxR += n; } insertColumnsAfter(_, n) { this.maxC += n; }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  setFrozenRows() {} hideColumns(c) { this.hidden.add(c); } hideSheet() { this.sheetHidden = true; } protect() { return { setDescription() {}, setWarningOnly() {}, addEditor() {}, getEditors() { return []; }, removeEditor() {}, canDomainEdit() { return false; }, setDomainEdit() {} }; }
}
class Spreadsheet {
  constructor() { this.sheets = []; this.tz = 'Asia/Taipei'; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets; } deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
  getSpreadsheetTimeZone() { return this.tz; } setSpreadsheetTimeZone(t) { this.tz = t; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/x'; } getName() { return 'test'; }
}

function makeContext(mapsImpl) {
  const ss = new Spreadsheet();
  const props = {};
  const cacheStore = {};
  const builder = () => { const b = new Proxy({}, { get: (_, k) => (k === 'build' ? () => ({ built: true }) : () => b) }); return b; };
  const calls = { maps: 0 };
  const ctx = {
    console: { log() {}, error() {} },
    SpreadsheetApp: { openById: () => ss, newDataValidation: builder },
    Utilities: {
      formatDate: (d, tz, f) => { const iso = d.toISOString(); return f === 'yyyy-MM-dd' ? iso.slice(0, 10) : f === 'HH:mm' ? iso.slice(11, 16) : iso.slice(0, 4); },
      getUuid: () => require('crypto').randomUUID(),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cacheStore ? cacheStore[k] : null), put: (k, v) => { cacheStore[k] = v; } }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'platform@x.com' }) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ forSpreadsheet: () => ({ onEdit: () => ({ create() {} }), onChange: () => ({ create() {} }) }) }), deleteTrigger() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null }) },
    UrlFetchApp: { fetch() { throw new Error('no network in test'); } },
  };
  if (mapsImpl !== null) {
    ctx.Maps = {
      DirectionFinder: { Mode: { DRIVING: 'DRIVING', WALKING: 'WALKING', TRANSIT: 'TRANSIT', BICYCLING: 'BICYCLING' } },
      newDirectionFinder() {
        const st = {};
        const f = { setOrigin(a, b) { st.o = [a, b]; return f; }, setDestination(a, b) { st.d = [a, b]; return f; }, setMode(m) { st.m = m; return f; }, getDirections() { calls.maps++; return mapsImpl(st); } };
        return f;
      },
    };
  }
  vm.createContext(ctx);
  for (const f of ['Validation.gs', 'MapLinks.gs', 'Conflicts.gs', 'SheetsService.gs', 'Travel.gs', 'Code.gs']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script', f), 'utf8'), ctx, { filename: f });
  }
  return { ctx, ss, calls };
}
const SID = 'a'.repeat(24);
const TRIP = 'trip_abcdef123456';
const call = (ctx, name, ...args) => vm.runInContext(name, ctx)(...args);
const initPayload = { tripId: TRIP, tripName: '京都五日', destination: '京都', startDate: '2026-12-10', endDate: '2026-12-14', description: '測試', mode: 'new' };

// 把舊版（英文）試算表手工建出來
function legacySheet(ss) {
  const mk = (name, headers, rows) => { const s = ss.insertSheet(name); headers.forEach((h, i) => s.set(1, i + 1, h)); rows.forEach((r, ri) => r.forEach((v, ci) => s.set(ri + 2, ci + 1, v))); return s; };
  mk('TripInfo', ['trip_id', 'trip_name', 'destination', 'start_date', 'end_date', 'description', 'timezone', 'created_at', 'updated_at'], [[TRIP, 'Old', 'Kyoto', '2026-12-10', '2026-12-14', '', 'Asia/Taipei', 'x', 'x']]);
  mk('Schedule', ['schedule_id', 'date', 'start_time', 'end_time', 'place_name', 'address', 'latitude', 'longitude', 'place_id', 'transport_type', 'travel_duration', 'stay_duration', 'description', 'sort_order', 'updated_at', 'updated_by', 'map_url'], [
    ['sch_1', '2026-12-10', '09:00', '10:00', '清水寺', '', 34.9949, 135.785, '', 'WALKING', 20, 60, '', 1, 'x', ''],
    ['sch_2', '2026-12-10', '11:00', '12:00', '錦市場', '', 35.005, 135.7649, '', 'TRANSIT', 15, 60, '', 2, 'x', ''],
  ]);
  mk('Notes', ['note_id', 'schedule_id', 'user_email', 'content', 'created_at', 'updated_at'], []);
  mk('Settings', ['schema_version', 'trip_id', 'timezone', 'last_updated', 'data_version'], [['1.0', TRIP, 'Asia/Taipei', 'x', 3]]);
}

(function run() {
  // ========== 1. 新建的試算表：全中文、隱藏系統欄位 ==========
  let { ctx, ss } = makeContext(() => ({ status: 'OK', routes: [{ legs: [{ duration: { value: 600 } }] }] }));
  const r = call(ctx, 'actionInitSheet_', SID, initPayload);
  ck('新建：四個工作表都用中文名稱', ['旅行資訊', '行程', '備註', '系統設定'].every((n) => ss.getSheetByName(n)), ss.sheets.map((s) => s.name));
  ck('新建：沒有英文名稱的工作表', !['TripInfo', 'Schedule', 'Notes', 'Settings'].some((n) => ss.getSheetByName(n)));
  const sched = ss.getSheetByName('行程');
  const heads = Array.from({ length: 17 }, (_, i) => sched.get(1, i + 1));
  ck('新建：交通方式欄標題有註解說明方向', /從上一站出發/.test(sched.notes['1,10']) && /每天第一個地點不用填/.test(sched.notes['1,10']));
  ck('新建：行程標題列是中文', heads[0] === '行程編號' && heads[4] === '地點名稱' && heads[9] === '交通方式（從上一站到這裡）' && heads[16] === 'Google 地圖連結', heads);
  ck('新建：行程的系統欄（座標、地點代碼、移動時間、更新時間、更新者）都隱藏，使用者欄位沒有被藏', [7, 8, 9, 11, 15, 16].every((c) => sched.hidden.has(c)) && [2, 3, 4, 5, 6, 10, 12, 13, 14, 17].every((c) => !sched.hidden.has(c)) && !sched.hidden.has(1), [...sched.hidden]);
  ck('新建：旅行資訊的編號與時間欄隱藏、備註的編號與時間欄隱藏', [1, 8, 9].every((c) => ss.getSheetByName('旅行資訊').hidden.has(c)) && [1, 5, 6].every((c) => ss.getSheetByName('備註').hidden.has(c)) && !ss.getSheetByName('備註').hidden.has(3), [...ss.getSheetByName('備註').hidden]);
  ck('新建：「系統設定」整個工作表隱藏，其他工作表都看得到', ss.getSheetByName('系統設定').sheetHidden === true && ['旅行資訊', '行程', '備註'].every((n) => !ss.getSheetByName(n).sheetHidden));
  ck('新建：格式版本是 2.1', ss.getSheetByName('系統設定').get(2, 1) === '2.1');
  ck('新建：標題列沒有任何英文代號', heads.every((h) => !/^[a-z_]+$/.test(h)), heads);
  ck('新建：座標、地點代碼、移動時間欄位被隱藏（G H I K）', [7, 8, 9, 11].every((c) => sched.hidden.has(c)) && !sched.hidden.has(10), [...sched.hidden]);
  ck('新建：旅行資訊內容寫入正確', ss.getSheetByName('旅行資訊').get(2, 2) === '京都五日' && ss.getSheetByName('旅行資訊').get(1, 4) === '出發日期');
  ck('新建：格式版本 2.1（記在系統設定）', ss.getSheetByName('系統設定').get(2, 1) === '2.1');
  ck('新建：交通方式下拉選單是中文', sched.validations['10'] && sched.validations['10'].built);

  // ========== 2. 讀取：中文表單 ==========
  sched.set(2, 1, 'sch_a'); sched.set(2, 2, '2026-12-10'); sched.set(2, 3, '09:00'); sched.set(2, 4, '10:00'); sched.set(2, 5, '清水寺');
  sched.set(2, 7, 34.9949); sched.set(2, 8, 135.785); sched.set(2, 10, '步行'); sched.set(2, 11, 99); sched.set(2, 12, 60);
  sched.set(3, 1, 'sch_b'); sched.set(3, 2, '2026-12-10'); sched.set(3, 3, '11:00'); sched.set(3, 5, '錦市場'); sched.set(3, 10, '大眾運輸');
  sched.set(4, 1, 'sch_c'); sched.set(4, 2, '2026-12-10'); sched.set(4, 3, '13:00'); sched.set(4, 5, '某處'); sched.set(4, 10, '飛機');
  const all = call(ctx, 'actionGetAll_', SID, { tripId: TRIP });
  const byId = Object.fromEntries(all.schedule.map((s) => [s.schedule_id, s]));
  ck('讀取：中文交通方式轉成內部代號', byId.sch_a.transport_type === 'WALKING' && byId.sch_b.transport_type === 'TRANSIT');
  ck('讀取：無法辨識的交通方式被忽略並警告（中文訊息）', byId.sch_c.transport_type === '' && all.warnings.some((w) => w.code === 'INVALID_TRANSPORT' && /交通方式/.test(w.message)), all.warnings);
  ck('讀取：不再輸出使用者填的移動時間（即使試算表裡有舊值 99）', !('travel_duration' in byId.sch_a));
  ck('讀取：座標仍從隱藏欄位讀到', byId.sch_a.latitude === 34.9949 && byId.sch_a.longitude === 135.785);
  ck('讀取：features.chinese 為 true', all.features.chinese === true);
  ck('讀取：旅行資訊', all.tripInfo.trip_name === '京都五日' && all.tripInfo.start_date === '2026-12-10');
  ck('讀取：警告訊息沒有英文欄位代號', all.warnings.every((w) => !/start_time|place_name|schedule_id|travel_duration/.test(w.message)), all.warnings.map((w) => w.message));

  // ========== 3. 舊的英文試算表仍可讀，升級後變中文 ==========
  ({ ctx, ss } = makeContext(null));
  legacySheet(ss);
  const v = call(ctx, 'actionValidateSheet_', SID, { tripId: TRIP });
  ck('舊表：英文試算表格式驗證仍通過', v.valid === true, v);
  const old = call(ctx, 'actionGetAll_', SID, { tripId: TRIP });
  ck('舊表：仍可讀取，且標示尚未中文化', old.schedule.length === 2 && old.features.chinese === false);
  ck('舊表：英文交通代號照常讀取，移動時間舊值被忽略', old.schedule[0].transport_type === 'WALKING' && !('travel_duration' in old.schedule[0]));
  const up = call(ctx, 'actionUpgradeSchema_', SID, { tripId: TRIP });
  ck('升級：四個工作表改名成中文', ['旅行資訊', '行程', '備註', '系統設定'].every((n) => ss.getSheetByName(n)) && up.localized.renamed.length === 4, up);
  const s2 = ss.getSheetByName('行程');
  ck('升級：標題列改中文（含地圖連結欄）', s2.get(1, 1) === '行程編號' && s2.get(1, 17) === 'Google 地圖連結');
  ck('升級：英文交通方式值轉成中文，其他內容沒動', s2.get(2, 10) === '步行' && s2.get(3, 10) === '大眾運輸' && s2.get(2, 5) === '清水寺' && s2.get(2, 7) === 34.9949 && up.localized.transportConverted === 2);
  ck('升級：舊的移動時間值沒有被刪除（只是隱藏）', s2.get(2, 11) === 20 && s2.hidden.has(11));
  ck('升級：座標欄位被隱藏', s2.hidden.has(7) && s2.hidden.has(8) && s2.hidden.has(9));
  const after = call(ctx, 'actionGetAll_', SID, { tripId: TRIP });
  ck('升級後：資料讀取結果不變，且標示已中文化', after.schedule.length === 2 && after.schedule[0].place_name === '清水寺' && after.features.chinese === true);
  const again = call(ctx, 'actionUpgradeSchema_', SID, { tripId: TRIP });
  ck('升級：交通方式欄標題標明「從上一站到這裡」', s2.get(1, 10) === '交通方式（從上一站到這裡）');
  // 舊版中文標題（只寫「交通方式」）：仍可讀取，但會提示升級；升級後換成新標題
  s2.cells[1 + ',' + 10] = '交通方式';
  const legacyCn = call(ctx, 'actionGetAll_', SID, { tripId: TRIP });
  ck('舊中文標題「交通方式」：仍可讀取資料，且標示可升級', legacyCn.schedule.length === 2 && legacyCn.schedule[0].transport_type === 'WALKING' && legacyCn.features.chinese === false, legacyCn.features);
  call(ctx, 'actionUpgradeSchema_', SID, { tripId: TRIP });
  // 版本落後（2.0，尚未隱藏更新時間等系統欄）：標示可升級，升級後隱藏並記為 2.1
  const setSheet = ss.getSheetByName('系統設定'); setSheet.set(2, 1, '2.0'); s2.hidden.delete(15); s2.hidden.delete(16);
  ck('舊版 2.0 格式：仍可讀取，且標示可升級', call(ctx, 'actionGetAll_', SID, { tripId: TRIP }).features.chinese === false);
  call(ctx, 'actionUpgradeSchema_', SID, { tripId: TRIP });
  ck('舊版 2.0 升級：隱藏更新時間與更新者、版本記為 2.1、資料不變', s2.hidden.has(15) && s2.hidden.has(16) && setSheet.get(2, 1) === '2.1' && s2.get(2, 5) === '清水寺');
  ck('舊中文標題：升級後改成新標題', s2.get(1, 10) === '交通方式（從上一站到這裡）' && call(ctx, 'actionGetAll_', SID, { tripId: TRIP }).features.chinese === true);
  ck('交通方式欄標題的註解說明「從上一站出發、到這個地點」與每天第一站不用填', /從上一站出發/.test(s2.notes['1,10']) && /每天第一個地點不用填/.test(s2.notes['1,10']), s2.notes['1,10']);
  ck('升級：重複執行不出錯、不再改名', again.localized.renamed.length === 0 && again.localized.transportConverted === 0);

  // 已有同名中文工作表時不改名、不覆蓋
  ({ ctx, ss } = makeContext(null));
  legacySheet(ss);
  const mine = ss.insertSheet('行程'); mine.set(1, 1, '我自己的資料');
  let blockedCode = null;
  try { call(ctx, 'actionUpgradeSchema_', SID, { tripId: TRIP }); } catch (e) { blockedCode = e.code; }
  ck('升級：已有使用者自己的「行程」分頁時，整個升級被擋下，什麼都不改', blockedCode === 'SCHEMA_INVALID' && mine.get(1, 1) === '我自己的資料' && ss.getSheetByName('Schedule').get(1, 1) === 'schedule_id' && ss.getSheetByName('TripInfo'));

  // ========== 4. 網頁修改旅行基本資訊 ==========
  ({ ctx, ss } = makeContext(null));
  call(ctx, 'actionInitSheet_', SID, initPayload);
  const sh = ss.getSheetByName('行程'); sh.set(2, 1, 'sch_a'); sh.set(2, 2, '2026-12-10'); sh.set(2, 5, '清水寺');
  const ver0 = ss.getSheetByName('系統設定').get(2, 5);
  const upd = call(ctx, 'actionUpdateTripInfo_', SID, { tripId: TRIP, tripName: '新名稱', destination: '大阪', startDate: '2026-12-20', endDate: '2026-12-22', description: '新介紹' });
  const ti = ss.getSheetByName('旅行資訊');
  ck('改旅行資訊：寫入名稱、目的地、日期、介紹', ti.get(2, 2) === '新名稱' && ti.get(2, 3) === '大阪' && ti.get(2, 4) === '2026-12-20' && ti.get(2, 5) === '2026-12-22' && ti.get(2, 6) === '新介紹');
  ck('改旅行資訊：不動旅行編號與時區，並更新時間', ti.get(2, 1) === TRIP && ti.get(2, 7) === 'Asia/Taipei' && ti.get(2, 9) !== '' && upd.tripInfo.trip_name === '新名稱');
  ck('改旅行資訊：資料版本 +1（網站才知道要重讀）', ss.getSheetByName('系統設定').get(2, 5) === ver0 + 1);
  ck('改旅行資訊：行程內容完全沒被動到', sh.get(2, 5) === '清水寺' && sh.get(2, 2) === '2026-12-10');
  const bad = (p) => { try { call(ctx, 'actionUpdateTripInfo_', SID, { tripId: TRIP, tripName: 'a', destination: 'b', startDate: '2026-12-01', endDate: '2026-12-02', description: '', ...p }); return null; } catch (e) { return e.code; } };
  ck('改旅行資訊：結束早於開始被拒絕', bad({ endDate: '2026-11-30' }) === 'BAD_REQUEST');
  ck('改旅行資訊：不存在的日期被拒絕', bad({ startDate: '2026-02-30' }) === 'BAD_REQUEST');
  ck('改旅行資訊：超過 366 天被拒絕', bad({ endDate: '2028-01-01' }) === 'BAD_REQUEST');
  ck('改旅行資訊：名稱空白被拒絕', bad({ tripName: '  ' }) === 'BAD_REQUEST');
  ck('改旅行資訊：旅行編號不符被拒絕（不能改別人的試算表）', bad({ tripId: 'other_trip_123456' }) === 'TRIP_MISMATCH');
  ck('改旅行資訊：被拒絕時沒有寫入任何東西', ti.get(2, 2) === '新名稱');

  // 舊的英文表也能寫
  ({ ctx, ss } = makeContext(null)); legacySheet(ss);
  call(ctx, 'actionUpdateTripInfo_', SID, { tripId: TRIP, tripName: 'N', destination: 'D', startDate: '2026-12-01', endDate: '2026-12-03', description: '' });
  ck('改旅行資訊：未升級的英文試算表也能寫入', ss.getSheetByName('TripInfo').get(2, 2) === 'N');

  // ========== 5. 移動時間 ==========
  const legs = [
    { key: 'sch_b', from: { lat: 34.9949, lng: 135.785 }, to: { lat: 35.005, lng: 135.7649 }, mode: 'WALKING' },
    { key: 'sch_c', from: { lat: 35.005, lng: 135.7649 }, to: { lat: 35.0394, lng: 135.7292 }, mode: 'TRANSIT' },
  ];
  let maps = makeContext((st) => ({ status: 'OK', routes: [{ legs: [{ duration: { value: st.m === 'WALKING' ? 1500 : 1830 } }] }] }));
  call(maps.ctx, 'actionInitSheet_', SID, initPayload);
  let t = call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs });
  ck('移動時間：秒數換算成分鐘（四捨五入）', t.available && t.results.sch_b === 25 && t.results.sch_c === 31, t);
  const n1 = maps.calls.maps;
  t = call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs });
  ck('移動時間：第二次用快取，不再呼叫 Google 地圖', maps.calls.maps === n1 && t.results.sch_b === 25);
  const badLeg = (l) => { try { call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs: [{ ...legs[0], ...l }] }); return null; } catch (e) { return e.code; } };
  ck('移動時間：座標超出範圍被拒絕', badLeg({ from: { lat: 99, lng: 0 } }) === 'BAD_REQUEST');
  ck('移動時間：不支援的交通方式被拒絕', badLeg({ mode: 'FLYING' }) === 'BAD_REQUEST');
  ck('移動時間：座標不是數字被拒絕', badLeg({ to: { lat: '1', lng: '2' } }) === 'BAD_REQUEST');
  let many = []; for (let i = 0; i < 16; i++) many.push({ ...legs[0], key: 'k' + i });
  try { call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs: many }); ck('移動時間：超過 15 段被拒絕', false); } catch (e) { ck('移動時間：超過 15 段被拒絕', e.code === 'BAD_REQUEST'); }
  try { call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: 'other_trip_123456', legs }); ck('移動時間：旅行編號不符被拒絕', false); } catch (e) { ck('移動時間：旅行編號不符被拒絕', e.code === 'TRIP_MISMATCH'); }

  maps = makeContext(() => ({ status: 'ZERO_RESULTS', routes: [] }));
  call(maps.ctx, 'actionInitSheet_', SID, initPayload);
  t = call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs });
  ck('移動時間：查無路線 → null（不編造）', t.results.sch_b === null && t.results.sch_c === null && t.quotaExceeded === false);

  maps = makeContext(() => { throw new Error('Service invoked too many times for one day: directions.'); });
  call(maps.ctx, 'actionInitSheet_', SID, initPayload);
  t = call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs });
  ck('移動時間：超過每日用量 → quotaExceeded、available=false', t.quotaExceeded === true && t.available === false && Object.keys(t.results).length === 0, t);

  maps = makeContext(() => { throw new Error('Something else'); });
  call(maps.ctx, 'actionInitSheet_', SID, initPayload);
  t = call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs });
  ck('移動時間：其他錯誤 → 該段 null，不整個失敗', t.results.sch_b === null && t.quotaExceeded === false);

  maps = makeContext(() => ({ status: 'REQUEST_DENIED' }));
  call(maps.ctx, 'actionInitSheet_', SID, initPayload);
  t = call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs });
  const c1 = maps.calls.maps; call(maps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs });
  ck('移動時間：暫時性錯誤（狀態不是 OK）不快取', t.results.sch_b === null && maps.calls.maps === c1 * 2);

  const nomaps = makeContext(null);
  call(nomaps.ctx, 'actionInitSheet_', SID, initPayload);
  t = call(nomaps.ctx, 'actionGetTravelTimes_', SID, { tripId: TRIP, legs });
  ck('移動時間：沒有 Maps 服務時安全回報 available=false', t.available === false && t.reason === 'NO_MAPS_SERVICE');

  // ========== 6. 衝突提醒不再依賴使用者填的移動時間 ==========
  ({ ctx, ss } = makeContext(null)); call(ctx, 'actionInitSheet_', SID, initPayload);
  const s3 = ss.getSheetByName('行程');
  [['sch_x', '09:00', '10:00', '甲'], ['sch_y', '10:05', '11:00', '乙']].forEach((r, i) => { s3.set(i + 2, 1, r[0]); s3.set(i + 2, 2, '2026-12-10'); s3.set(i + 2, 3, r[1]); s3.set(i + 2, 4, r[2]); s3.set(i + 2, 5, r[3]); s3.set(i + 2, 11, 60); });
  const all3 = call(ctx, 'actionGetAll_', SID, { tripId: TRIP });
  ck('提醒：舊的移動時間欄位不會再觸發「移動時間不夠」', !all3.warnings.some((w) => w.code === 'TIME_TIGHT') && !all3.schedule.some((s) => (s.issues || []).some((i) => i.type === 'tight')));
  s3.set(3, 3, '09:30');
  const all4 = call(ctx, 'actionGetAll_', SID, { tripId: TRIP });
  ck('提醒：時間重疊仍會偵測', all4.warnings.some((w) => w.code === 'TIME_OVERLAP'));

  console.log(`\n${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})();
