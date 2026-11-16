/**
 * Days & Places - 試算表格式定義與驗證
 * 所有工作表欄位、格式規則集中在這裡，初始化、讀取、觸發器共用同一份定義。
 */
var SCHEMA_VERSION = '1.0';
var DEFAULT_TZ = 'Asia/Taipei';
var DATA_ROWS = 1000; // 資料驗證與文字格式套用的列數
var TRANSPORT_TYPES = ['WALKING', 'DRIVING', 'TRANSIT', 'BICYCLING'];
var SHEET_ORDER = ['TripInfo', 'Schedule', 'Notes', 'Settings'];

var SCHEMA = {
  TripInfo: {
    headers: ['trip_id', 'trip_name', 'destination', 'start_date', 'end_date', 'description', 'timezone', 'created_at', 'updated_at'],
    textCols: ['trip_id', 'start_date', 'end_date', 'timezone', 'created_at', 'updated_at'],
    guardCols: ['trip_id', 'created_at', 'updated_at'],
    idCol: null,
    nonContent: ['trip_id', 'created_at', 'updated_at'],
    updatedCol: 'updated_at'
  },
  Schedule: {
    headers: ['schedule_id', 'date', 'start_time', 'end_time', 'place_name', 'address', 'latitude', 'longitude', 'place_id', 'transport_type', 'travel_duration', 'stay_duration', 'description', 'sort_order', 'updated_at', 'updated_by'],
    textCols: ['schedule_id', 'date', 'start_time', 'end_time', 'place_id', 'updated_at', 'updated_by'],
    guardCols: ['schedule_id', 'updated_at', 'updated_by'],
    idCol: 'schedule_id',
    idPrefix: 'sch_',
    nonContent: ['schedule_id', 'updated_at', 'updated_by'],
    updatedCol: 'updated_at',
    byCol: 'updated_by'
  },
  Notes: {
    headers: ['note_id', 'schedule_id', 'user_email', 'content', 'created_at', 'updated_at'],
    textCols: ['note_id', 'schedule_id', 'user_email', 'created_at', 'updated_at'],
    guardCols: ['note_id', 'user_email', 'created_at', 'updated_at'],
    idCol: 'note_id',
    idPrefix: 'note_',
    nonContent: ['note_id', 'user_email', 'created_at', 'updated_at'],
    createdCol: 'created_at',
    updatedCol: 'updated_at',
    byCol: 'user_email',
    byOnlyIfEmpty: true
  },
  Settings: {
    headers: ['schema_version', 'trip_id', 'timezone', 'last_updated', 'data_version'],
    textCols: ['schema_version', 'trip_id', 'timezone', 'last_updated'],
    protectAll: true
  }
};

function err_(code, message, details) {
  var e = new Error(message);
  e.code = code;
  if (details) e.details = details;
  return e;
}

function headerIndex_(sheetName, header) {
  return SCHEMA[sheetName].headers.indexOf(header);
}

/**
 * 檢查四個工作表：
 *  - missing：不存在或完全空白（可以安全初始化）
 *  - conflicts：已有內容但標題列不符（絕不覆蓋，只回報）
 */
function checkSchema_(ss) {
  var missing = [];
  var conflicts = [];
  SHEET_ORDER.forEach(function (name) {
    var sh = ss.getSheetByName(name);
    var headers = SCHEMA[name].headers;
    if (!sh || (sh.getLastRow() === 0 && sh.getLastColumn() === 0)) {
      missing.push(name);
      return;
    }
    var width = Math.min(headers.length, sh.getMaxColumns());
    var found = sh.getRange(1, 1, 1, width).getValues()[0].map(function (v) { return String(v).trim(); });
    var ok = headers.every(function (h, i) { return found[i] === h; });
    if (!ok) conflicts.push({ sheet: name, expected: headers, found: found });
  });
  return { missing: missing, conflicts: conflicts };
}

function readFirstDataCell_(ss, sheetName, header) {
  var sh = ss.getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) return '';
  var idx = headerIndex_(sheetName, header);
  if (idx < 0 || idx >= sh.getMaxColumns()) return '';
  if (String(sh.getRange(1, idx + 1).getValue()).trim() !== header) return '';
  var v = sh.getRange(2, idx + 1).getValue();
  return v === null || v === undefined ? '' : String(v).trim();
}

/** 這份試算表目前綁定的旅行 ID（沒有則為空字串） */
function getBoundTripId_(ss) {
  return readFirstDataCell_(ss, 'Settings', 'trip_id') || readFirstDataCell_(ss, 'TripInfo', 'trip_id');
}

/** 讀取資料前必須確認：試算表確實屬於請求的旅行，防止用同一組簽章讀取別人的試算表 */
function assertTripBound_(ss, tripId) {
  if (typeof tripId !== 'string' || !tripId) throw err_('BAD_REQUEST', 'tripId is required');
  var bound = getBoundTripId_(ss);
  if (!bound) throw err_('SCHEMA_INVALID', 'Spreadsheet is not initialized for Days & Places');
  if (bound !== tripId) throw err_('TRIP_MISMATCH', 'Spreadsheet belongs to a different trip');
}

function validateInitPayload_(p) {
  function str(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
  var out = {
    tripId: str(p.tripId, 64),
    tripName: str(p.tripName, 80),
    destination: str(p.destination, 80),
    startDate: str(p.startDate, 10),
    endDate: str(p.endDate, 10),
    description: str(p.description, 1000),
    timezone: str(p.timezone, 64) || DEFAULT_TZ,
    mode: p.mode,
    installTriggers: p.installTriggers !== false
  };
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(out.tripId)) throw err_('BAD_REQUEST', 'Invalid tripId');
  if (!out.tripName || !out.destination) throw err_('BAD_REQUEST', 'tripName and destination are required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(out.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(out.endDate)) {
    throw err_('BAD_REQUEST', 'startDate/endDate must be yyyy-mm-dd');
  }
  if (out.mode !== 'new' && out.mode !== 'existing') throw err_('BAD_REQUEST', 'mode must be new or existing');
  try {
    Utilities.formatDate(new Date(), out.timezone, 'yyyy');
  } catch (e) {
    out.timezone = DEFAULT_TZ;
  }
  return out;
}
