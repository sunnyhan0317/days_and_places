/**
 * Days & Places - 試算表服務
 * 初始化、驗證、讀取、觸發器與 onEdit/onChange 自動化。
 *
 * 重要：Apps Script 或 Sheets API「程式化寫入」不會觸發 onEdit。
 * 本專案的程式只在初始化時寫入，之後所有內容修改都來自人工編輯，因此版本機制不會遺漏。
 */

// ---------- 基礎工具 ----------

function openSheet_(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{20,}$/.test(id)) throw err_('BAD_REQUEST', 'Invalid spreadsheetId');
  try {
    return SpreadsheetApp.openById(id);
  } catch (e) {
    throw err_('SPREADSHEET_NOT_FOUND', 'Spreadsheet not found or not shared with the platform account');
  }
}

function ensureRows_(sh, rows) {
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
}
function ensureCols_(sh, cols) {
  if (sh.getMaxColumns() < cols) sh.insertColumnsAfter(sh.getMaxColumns(), cols - sh.getMaxColumns());
}

// ---------- 初始化與格式 ----------

function formatSheet_(name, sh) {
  var cfg = SCHEMA[name];
  var n = cfg.headers.length;
  ensureCols_(sh, n);
  ensureRows_(sh, DATA_ROWS + 1);

  // 日期、時間、ID 欄位用純文字，避免試算表依地區設定自動轉換造成日期漂移
  cfg.textCols.forEach(function (h) {
    sh.getRange(2, cfg.headers.indexOf(h) + 1, DATA_ROWS, 1).setNumberFormat('@');
  });

  sh.getRange(1, 1, 1, n)
    .setValues([cfg.headers])
    .setFontWeight('bold')
    .setBackground('#8fa58b')
    .setFontColor('#ffffff');
  sh.setFrozenRows(1);
}

function applyValidation_(ss, name, sh) {
  function rule(builder) { return builder.setAllowInvalid(false).build(); }
  function colRange(h) { return sh.getRange(2, headerIndex_(name, h) + 1, DATA_ROWS, 1); }
  function colLetter(h) { return String.fromCharCode(65 + headerIndex_(name, h)); }

  if (name === 'Schedule') {
    var dateRe = '=REGEXMATCH(TO_TEXT(' + colLetter('date') + '2),"^\\d{4}-\\d{2}-\\d{2}$")';
    var timeRe = function (h) { return '=REGEXMATCH(TO_TEXT(' + colLetter(h) + '2),"^([01]?\\d|2[0-3]):[0-5]\\d$")'; };
    var wholeNum = function (h) { return '=AND(ISNUMBER(' + colLetter(h) + '2),' + colLetter(h) + '2>=0,' + colLetter(h) + '2=INT(' + colLetter(h) + '2))'; };

    colRange('date').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(dateRe).setHelpText('日期格式：yyyy-mm-dd，例如 2026-12-01')));
    colRange('start_time').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(timeRe('start_time')).setHelpText('時間格式：HH:mm（24 小時制），例如 09:30')));
    colRange('end_time').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(timeRe('end_time')).setHelpText('時間格式：HH:mm（24 小時制），例如 18:00')));
    colRange('latitude').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireNumberBetween(-90, 90).setHelpText('緯度：-90 到 90')));
    colRange('longitude').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireNumberBetween(-180, 180).setHelpText('經度：-180 到 180')));
    colRange('transport_type').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireValueInList(TRANSPORT_TYPES, true).setHelpText('請從選單選擇交通方式')));
    colRange('travel_duration').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(wholeNum('travel_duration')).setHelpText('預估移動時間，單位：分鐘（整數）')));
    colRange('stay_duration').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(wholeNum('stay_duration')).setHelpText('預計停留時間，單位：分鐘（整數）')));
    colRange('sort_order').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(
      '=ISNUMBER(' + colLetter('sort_order') + '2)').setHelpText('同一天內的排序數字，越小越前面')));

    sh.getRange(1, headerIndex_(name, 'travel_duration') + 1).setNote('單位：分鐘（整數）');
    sh.getRange(1, headerIndex_(name, 'stay_duration') + 1).setNote('單位：分鐘（整數）');
    sh.getRange(1, headerIndex_(name, 'schedule_id') + 1).setNote('系統自動產生，請勿修改。新增一列後會在幾秒內自動填入。');
    sh.getRange(1, headerIndex_(name, 'updated_by') + 1).setNote('由系統填入（取決於 Google 帳號類型，可能為空白）');
  }

  if (name === 'Notes') {
    var schedule = ss.getSheetByName('Schedule');
    if (schedule) {
      var idRange = schedule.getRange(2, 1, DATA_ROWS, 1);
      colRange('schedule_id').setDataValidation(rule(SpreadsheetApp.newDataValidation().requireValueInRange(idRange, true).setHelpText('請從選單選擇要備註的景點 ID（對應 Schedule 工作表的 schedule_id）')));
    }
    sh.getRange(1, headerIndex_(name, 'note_id') + 1).setNote('系統自動產生，請勿修改。');
    sh.getRange(1, headerIndex_(name, 'user_email') + 1).setNote('由系統填入（取決於 Google 帳號類型，可能為空白）');
  }
}

function lockProtection_(protection, warningOnly, warnings) {
  try {
    protection.setDescription('Days & Places managed');
    if (warningOnly) {
      protection.setWarningOnly(true);
      return;
    }
    var me = Session.getEffectiveUser();
    protection.addEditor(me);
    protection.getEditors().forEach(function (u) {
      if (u.getEmail() === me.getEmail()) return;
      try { protection.removeEditor(u); } catch (e) { /* 擁有者無法被移除，屬正常 */ }
    });
    if (protection.canDomainEdit()) protection.setDomainEdit(false);
  } catch (e) {
    warnings.push('PROTECTION_PARTIAL: ' + e.message);
  }
}

/**
 * 保護策略：
 *  - 標題列與 Settings：嚴格保護（只有擁有者與平台帳號可改）
 *  - ID / 時間戳記欄位：僅「警告式」保護。若嚴格保護整欄，Editor 將無法刪除列或排序，
 *    與「新增、刪除、重新排序景點」的需求衝突。遺失或重複的 ID 由 onEdit 自動補正。
 */
function protectSheet_(name, sh, warnings) {
  var cfg = SCHEMA[name];
  try {
    if (cfg.protectAll) {
      lockProtection_(sh.protect(), false, warnings);
      return;
    }
    lockProtection_(sh.getRange(1, 1, 1, cfg.headers.length).protect(), false, warnings);
    cfg.guardCols.forEach(function (h) {
      var rows = Math.max(sh.getMaxRows() - 1, 1);
      lockProtection_(sh.getRange(2, cfg.headers.indexOf(h) + 1, rows, 1).protect(), true, warnings);
    });
  } catch (e) {
    warnings.push('PROTECTION_FAILED(' + name + '): ' + e.message);
  }
}

function rowIsEmpty_(sh, n) {
  if (sh.getLastRow() < 2) return true;
  return sh.getRange(2, 1, 1, Math.min(n, sh.getMaxColumns())).getValues()[0].every(function (v) { return v === ''; });
}

function actionInitSheet_(spreadsheetId, rawPayload) {
  var p = validateInitPayload_(rawPayload);
  var ss = openSheet_(spreadsheetId);

  var check = checkSchema_(ss);
  if (check.conflicts.length) {
    throw err_('SCHEMA_CONFLICT', 'Existing sheets use the reserved names but have different headers. Nothing was changed.', check.conflicts);
  }
  var bound = getBoundTripId_(ss);
  if (bound && bound !== p.tripId) {
    throw err_('BOUND_TO_OTHER_TRIP', 'This spreadsheet is already used by another trip');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var now = new Date().toISOString();
    var warnings = [];
    var initialized = [];
    var tz = p.mode === 'new' ? p.timezone : ss.getSpreadsheetTimeZone();

    // 只建立「缺少」的工作表，已存在且格式正確的工作表完全不動
    check.missing.forEach(function (name) {
      var sh = ss.getSheetByName(name) || ss.insertSheet(name);
      formatSheet_(name, sh);
      initialized.push(name);
    });
    // Notes 的下拉選單依賴 Schedule，所以等全部建好再套用驗證
    initialized.forEach(function (name) {
      applyValidation_(ss, name, ss.getSheetByName(name));
      protectSheet_(name, ss.getSheetByName(name), warnings);
    });

    if (p.mode === 'new') {
      ss.setSpreadsheetTimeZone(tz);
      // 新建的試算表會有一個空白預設工作表，刪除之。既有試算表絕不刪除任何工作表。
      ss.getSheets().forEach(function (sh) {
        if (SCHEMA[sh.getName()]) return;
        if (ss.getSheets().length > 1 && sh.getLastRow() === 0 && sh.getLastColumn() === 0) ss.deleteSheet(sh);
      });
    }

    // 只在資料列為空時寫入初始資料，不覆蓋既有內容
    var info = ss.getSheetByName('TripInfo');
    if (rowIsEmpty_(info, SCHEMA.TripInfo.headers.length)) {
      info.getRange(2, 1, 1, 9).setValues([[p.tripId, p.tripName, p.destination, p.startDate, p.endDate, p.description, tz, now, now]]);
    }
    var settings = ss.getSheetByName('Settings');
    if (rowIsEmpty_(settings, SCHEMA.Settings.headers.length)) {
      settings.getRange(2, 1, 1, 5).setValues([[SCHEMA_VERSION, p.tripId, tz, now, 1]]);
    }

    var triggersInstalled = false;
    if (p.installTriggers) {
      ensureTriggers_(spreadsheetId);
      triggersInstalled = true;
    }

    return {
      initialized: initialized,
      alreadyPresent: SHEET_ORDER.filter(function (n) { return initialized.indexOf(n) < 0; }),
      triggersInstalled: triggersInstalled,
      schemaVersion: SCHEMA_VERSION,
      warnings: warnings
    };
  } finally {
    lock.releaseLock();
  }
}

function actionValidateSheet_(spreadsheetId, p) {
  var ss = openSheet_(spreadsheetId);
  var check = checkSchema_(ss);
  var bound = getBoundTripId_(ss);
  var tripId = p && typeof p.tripId === 'string' ? p.tripId : '';
  var boundToOther = !!(bound && tripId && bound !== tripId);
  return {
    valid: check.missing.length === 0 && check.conflicts.length === 0 && !boundToOther,
    missing: check.missing,
    conflicts: check.conflicts,
    bound: !!bound,
    boundToOtherTrip: boundToOther,
    spreadsheetTitle: ss.getName()
  };
}

// ---------- 觸發器 ----------

function triggersFor_(spreadsheetId) {
  return ScriptApp.getProjectTriggers().filter(function (t) { return t.getTriggerSourceId() === spreadsheetId; });
}

function ensureTriggers_(spreadsheetId) {
  var existing = triggersFor_(spreadsheetId);
  function has(fn) { return existing.some(function (t) { return t.getHandlerFunction() === fn; }); }
  // 必須是「可安裝觸發器」，簡易 onEdit 沒有足夠權限寫入欄位
  if (!has('onSheetEdit')) ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(spreadsheetId).onEdit().create();
  if (!has('onSheetChange')) ScriptApp.newTrigger('onSheetChange').forSpreadsheet(spreadsheetId).onChange().create();
}

function actionInstallTrigger_(spreadsheetId, p) {
  var ss = openSheet_(spreadsheetId);
  assertTripBound_(ss, p.tripId);
  ensureTriggers_(spreadsheetId);
  return { installed: true, count: triggersFor_(spreadsheetId).length };
}

function actionRemoveTrigger_(spreadsheetId) {
  if (typeof spreadsheetId !== 'string' || !/^[A-Za-z0-9_-]{20,}$/.test(spreadsheetId)) throw err_('BAD_REQUEST', 'Invalid spreadsheetId');
  var list = triggersFor_(spreadsheetId);
  list.forEach(function (t) { ScriptApp.deleteTrigger(t); });
  return { removed: list.length };
}

// ---------- onEdit / onChange 自動化 ----------

var MAX_STAMP_ROWS = 500;

function editorEmail_(e) {
  try {
    if (e && e.user && e.user.getEmail) return e.user.getEmail() || '';
  } catch (x) { /* 一般 Gmail 帳號常取不到 */ }
  return '';
}

function bumpVersion_(ss, nowIso) {
  var s = ss.getSheetByName('Settings');
  if (!s) return;
  var dv = headerIndex_('Settings', 'data_version') + 1;
  var lu = headerIndex_('Settings', 'last_updated') + 1;
  var cur = Number(s.getRange(2, dv).getValue()) || 0;
  s.getRange(2, dv).setValue(cur + 1);
  s.getRange(2, lu).setValue(nowIso);
}

/** 補齊遺失的 ID、修正重複 ID、更新時間戳記。只寫入必要欄位。 */
function stampRows_(sh, name, range, now, by) {
  var cfg = SCHEMA[name];
  var H = cfg.headers;
  var r0 = Math.max(range.getRow(), 2);
  var r1 = Math.min(range.getLastRow(), r0 + MAX_STAMP_ROWS - 1);
  if (r1 < r0) return;
  var cnt = r1 - r0 + 1;
  var block = sh.getRange(r0, 1, cnt, H.length).getValues();
  var idIdx = cfg.idCol ? H.indexOf(cfg.idCol) : -1;
  var skip = cfg.nonContent.map(function (h) { return H.indexOf(h); });

  // 區塊以外已存在的 ID
  var taken = {};
  if (idIdx >= 0 && sh.getLastRow() >= 2) {
    sh.getRange(2, idIdx + 1, sh.getLastRow() - 1, 1).getValues().forEach(function (row, i) {
      var rowNum = i + 2;
      var v = String(row[0]).trim();
      if (v && (rowNum < r0 || rowNum > r1)) taken[v] = true;
    });
  }

  var targets = {};
  function col(idx) {
    if (!targets[idx]) targets[idx] = block.map(function (r) { return [r[idx]]; });
    return targets[idx];
  }

  for (var i = 0; i < cnt; i++) {
    var row = block[i];
    var hasContent = row.some(function (v, ci) { return skip.indexOf(ci) < 0 && String(v).trim() !== ''; });
    if (!hasContent) continue; // 整列清空（刪除內容）時不補 ID

    if (idIdx >= 0) {
      var id = String(row[idIdx]).trim();
      if (!id || taken[id]) {
        do { id = cfg.idPrefix + Utilities.getUuid().replace(/-/g, '').slice(0, 8); } while (taken[id]);
        col(idIdx)[i][0] = id;
      }
      taken[id] = true;
    }
    if (cfg.createdCol) {
      var ci = H.indexOf(cfg.createdCol);
      if (!String(row[ci]).trim()) col(ci)[i][0] = now;
    }
    col(H.indexOf(cfg.updatedCol))[i][0] = now;
    if (cfg.byCol) {
      var bi = H.indexOf(cfg.byCol);
      if (cfg.byOnlyIfEmpty) { if (!String(row[bi]).trim() && by) col(bi)[i][0] = by; }
      else col(bi)[i][0] = by;
    }
  }
  Object.keys(targets).forEach(function (k) {
    var idx = Number(k);
    sh.getRange(r0, idx + 1, cnt, 1).setValues(targets[idx]);
  });
}

/** 可安裝觸發器：人工編輯儲存格 */
function onSheetEdit(e) {
  if (!e || !e.range || !e.source) return;
  var sh = e.range.getSheet();
  var name = sh.getName();
  if (!SCHEMA[name] || name === 'Settings') return;

  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (err) { console.error('onSheetEdit lock timeout'); return; }
  try {
    var now = new Date().toISOString();
    stampRows_(sh, name, e.range, now, editorEmail_(e));
    bumpVersion_(e.source, now);
  } catch (err) {
    console.error('onSheetEdit failed: ' + err.message);
  } finally {
    lock.releaseLock();
  }
}

/** 可安裝觸發器：刪除列、插入列等結構變更（onEdit 不會在刪列時觸發） */
function onSheetChange(e) {
  if (!e || !e.source) return;
  // EDIT 已由 onSheetEdit 處理；FORMAT 不影響內容
  if (e.changeType === 'EDIT' || e.changeType === 'FORMAT') return;
  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (err) { console.error('onSheetChange lock timeout'); return; }
  try {
    bumpVersion_(e.source, new Date().toISOString());
  } catch (err) {
    console.error('onSheetChange failed: ' + err.message);
  } finally {
    lock.releaseLock();
  }
}

// ---------- 讀取 ----------

function s_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function num_(v) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(v);
  return isFinite(n) ? n : undefined; // undefined 代表格式錯誤
}
function dateStr_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  var x = s_(v);
  if (!x) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null;
}
function timeStr_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'HH:mm');
  var x = s_(v);
  if (!x) return '';
  var m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(x);
  if (!m) return null;
  var hh = Number(m[1]), mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  return ('0' + hh).slice(-2) + ':' + m[2];
}
function tsStr_(v) { return v instanceof Date ? v.toISOString() : s_(v); }

function readRows_(sh, n) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, Math.min(n, sh.getMaxColumns())).getValues();
}

function readSettings_(ss) {
  var sh = ss.getSheetByName('Settings');
  var r = sh && sh.getLastRow() >= 2 ? sh.getRange(2, 1, 1, 5).getValues()[0] : ['', '', '', '', ''];
  return {
    schema_version: s_(r[0]), trip_id: s_(r[1]), timezone: s_(r[2]),
    last_updated: tsStr_(r[3]), data_version: Number(r[4]) || 0
  };
}

function readTripInfo_(ss, tz, warnings) {
  var rows = readRows_(ss.getSheetByName('TripInfo'), 9);
  if (!rows.length || rows[0].every(function (v) { return v === ''; })) return null;
  var r = rows[0];
  var start = dateStr_(r[3], tz), end = dateStr_(r[4], tz);
  if (start === null || end === null) warnings.push({ sheet: 'TripInfo', row: 2, code: 'INVALID_DATE', message: 'start_date/end_date must be yyyy-mm-dd' });
  return {
    trip_id: s_(r[0]), trip_name: s_(r[1]), destination: s_(r[2]),
    start_date: start || '', end_date: end || '', description: s_(r[5]),
    timezone: s_(r[6]), created_at: tsStr_(r[7]), updated_at: tsStr_(r[8])
  };
}

function readSchedule_(ss, tz, warnings) {
  var rows = readRows_(ss.getSheetByName('Schedule'), 16);
  var out = [];
  var seen = {};
  rows.forEach(function (r, i) {
    var rowNum = i + 2;
    if (r.every(function (v) { return s_(v) === ''; })) return;

    var date = dateStr_(r[1], tz);
    var place = s_(r[4]);
    if (!date || !place) {
      warnings.push({ sheet: 'Schedule', row: rowNum, code: 'INCOMPLETE_ROW', message: 'date (yyyy-mm-dd) and place_name are required; row skipped' });
      return;
    }
    var id = s_(r[0]);
    if (!id) {
      id = 'tmp_row_' + rowNum; // 觸發器尚未補上 ID 時的暫用值
      warnings.push({ sheet: 'Schedule', row: rowNum, code: 'MISSING_ID', message: 'schedule_id not assigned yet' });
    }
    if (seen[id]) {
      warnings.push({ sheet: 'Schedule', row: rowNum, code: 'DUPLICATE_ID', message: 'duplicate schedule_id ' + id + '; row skipped' });
      return;
    }
    seen[id] = true;

    function numField(idx, label, min, max, integer) {
      var n = num_(r[idx]);
      if (n === undefined || (n !== null && ((min !== null && n < min) || (max !== null && n > max) || (integer && n !== Math.floor(n))))) {
        warnings.push({ sheet: 'Schedule', row: rowNum, code: 'INVALID_NUMBER', message: label + ' is invalid; ignored' });
        return null;
      }
      return n;
    }
    var st = timeStr_(r[2], tz), et = timeStr_(r[3], tz);
    if (st === null) { warnings.push({ sheet: 'Schedule', row: rowNum, code: 'INVALID_TIME', message: 'start_time must be HH:mm' }); st = ''; }
    if (et === null) { warnings.push({ sheet: 'Schedule', row: rowNum, code: 'INVALID_TIME', message: 'end_time must be HH:mm' }); et = ''; }
    var transport = s_(r[9]).toUpperCase();
    if (transport && TRANSPORT_TYPES.indexOf(transport) < 0) {
      warnings.push({ sheet: 'Schedule', row: rowNum, code: 'INVALID_TRANSPORT', message: 'transport_type not recognized; ignored' });
      transport = '';
    }

    out.push({
      schedule_id: id, date: date, start_time: st, end_time: et,
      place_name: place, address: s_(r[5]),
      latitude: numField(6, 'latitude', -90, 90, false),
      longitude: numField(7, 'longitude', -180, 180, false),
      place_id: s_(r[8]), transport_type: transport,
      travel_duration: numField(10, 'travel_duration', 0, null, true),
      stay_duration: numField(11, 'stay_duration', 0, null, true),
      description: s_(r[12]),
      sort_order: numField(13, 'sort_order', null, null, false),
      updated_at: tsStr_(r[14]), updated_by: s_(r[15])
    });
  });

  out.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.start_time !== b.start_time) return a.start_time < b.start_time ? -1 : 1;
    return (a.sort_order === null ? 0 : a.sort_order) - (b.sort_order === null ? 0 : b.sort_order);
  });
  return out;
}

function readNotes_(ss, scheduleIds, warnings) {
  var rows = readRows_(ss.getSheetByName('Notes'), 6);
  var out = [];
  var seen = {};
  rows.forEach(function (r, i) {
    var rowNum = i + 2;
    if (r.every(function (v) { return s_(v) === ''; })) return;
    var content = s_(r[3]);
    var sid = s_(r[1]);
    if (!content) return;
    if (!sid || !scheduleIds[sid]) {
      warnings.push({ sheet: 'Notes', row: rowNum, code: 'ORPHAN_NOTE', message: 'note does not match an existing schedule_id; skipped' });
      return;
    }
    var id = s_(r[0]) || ('tmp_row_' + rowNum);
    if (seen[id]) {
      warnings.push({ sheet: 'Notes', row: rowNum, code: 'DUPLICATE_ID', message: 'duplicate note_id; skipped' });
      return;
    }
    seen[id] = true;
    out.push({ note_id: id, schedule_id: sid, user_email: s_(r[2]), content: content, created_at: tsStr_(r[4]), updated_at: tsStr_(r[5]) });
  });
  return out;
}

function actionGetVersion_(spreadsheetId, p) {
  var ss = openSheet_(spreadsheetId);
  assertTripBound_(ss, p.tripId);
  var s = readSettings_(ss);
  var schedule = ss.getSheetByName('Schedule');
  return {
    dataVersion: s.data_version,
    schemaVersion: s.schema_version,
    lastUpdated: s.last_updated,
    // 輔助訊號：萬一觸發器漏掉某次變更，列數改變仍能被偵測
    scheduleRows: schedule ? schedule.getLastRow() : 0
  };
}

function actionGetAll_(spreadsheetId, p) {
  var ss = openSheet_(spreadsheetId);
  var check = checkSchema_(ss);
  if (check.missing.length || check.conflicts.length) {
    throw err_('SCHEMA_INVALID', 'Spreadsheet format is invalid', { missing: check.missing, conflicts: check.conflicts });
  }
  assertTripBound_(ss, p.tripId);

  var tz = ss.getSpreadsheetTimeZone();
  var warnings = [];
  var settings = readSettings_(ss);
  var tripInfo = readTripInfo_(ss, tz, warnings);
  var schedule = readSchedule_(ss, tz, warnings);
  var ids = {};
  schedule.forEach(function (s) { ids[s.schedule_id] = true; });
  var notes = readNotes_(ss, ids, warnings);

  return {
    tripInfo: tripInfo,
    settings: settings,
    schedule: schedule,
    notes: notes,
    warnings: warnings,
    spreadsheetUrl: ss.getUrl(),
    serverTime: new Date().toISOString()
  };
}
