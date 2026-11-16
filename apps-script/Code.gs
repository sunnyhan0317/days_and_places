/**
 * Days & Places - Apps Script Web App 入口
 *
 * 部署設定：Execute as = Me（平台帳號）、Who has access = Anyone。
 * 「Anyone」只代表不需要 Google 登入；真正的保護是每個請求都必須帶有 HMAC 簽章。
 * 密鑰存放在「指令碼屬性」HMAC_SECRET，絕不寫在程式碼裡。
 */
var SCRIPT_VERSION = '0.4.0';
var MAX_SKEW_SEC = 300;   // 請求時間戳容許誤差
var NONCE_TTL_SEC = 600;  // 防重放：nonce 記錄保留時間

function doGet() {
  // 不提供任何資料，避免被人用瀏覽器探測
  return jsonOut_({ ok: false, code: 'METHOD_NOT_ALLOWED' });
}

function doPost(e) {
  try {
    var req = parseRequest_(e);
    verifyRequest_(req);

    var payload;
    try {
      payload = req.payloadStr ? JSON.parse(req.payloadStr) : {};
    } catch (x) {
      throw err_('BAD_REQUEST', 'payloadStr is not valid JSON');
    }
    var handler = getAction_(req.action);
    if (!handler) throw err_('BAD_ACTION', 'Unknown action');

    return jsonOut_({ ok: true, data: handler(req.spreadsheetId, payload) });
  } catch (err) {
    if (err && err.code) {
      return jsonOut_({ ok: false, code: err.code, message: err.message, details: err.details || null });
    }
    console.error('Unhandled error: ' + (err && err.stack ? err.stack : err));
    return jsonOut_({ ok: false, code: 'INTERNAL', message: 'Internal error' });
  }
}

function getAction_(name) {
  switch (name) {
    case 'ping': return actionPing_;
    case 'initSheet': return actionInitSheet_;
    case 'validateSheet': return actionValidateSheet_;
    case 'getVersion': return actionGetVersion_;
    case 'getAll': return actionGetAll_;
    case 'installTrigger': return actionInstallTrigger_;
    case 'removeTrigger': return actionRemoveTrigger_;
    default: return null;
  }
}

function actionPing_() {
  return { pong: true, scriptVersion: SCRIPT_VERSION, schemaVersion: SCHEMA_VERSION, serverTime: new Date().toISOString() };
}

// ---------- 請求驗證 ----------

function parseRequest_(e) {
  if (!e || !e.postData || !e.postData.contents) throw err_('BAD_REQUEST', 'Empty body');
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (x) {
    throw err_('BAD_REQUEST', 'Body is not valid JSON');
  }
  var ok = req && typeof req.action === 'string' && typeof req.spreadsheetId === 'string' &&
    typeof req.payloadStr === 'string' && typeof req.nonce === 'string' && typeof req.sig === 'string' &&
    typeof req.ts === 'number';
  if (!ok) throw err_('BAD_REQUEST', 'Missing or malformed fields');
  if (!/^[0-9a-f]{32}$/.test(req.nonce)) throw err_('BAD_REQUEST', 'Malformed nonce');
  return req;
}

function hmacHex_(key, message) {
  var sig = Utilities.computeHmacSha256Signature(Utilities.newBlob(message).getBytes(), Utilities.newBlob(key).getBytes());
  return sig.map(function (b) { return ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2); }).join('');
}

function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function verifyRequest_(req) {
  var secret = PropertiesService.getScriptProperties().getProperty('HMAC_SECRET');
  if (!secret) throw err_('CONFIG_ERROR', 'HMAC_SECRET is not configured');

  var now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - req.ts) > MAX_SKEW_SEC) throw err_('EXPIRED', 'Request timestamp is out of range');

  // 簽章涵蓋：時間戳、nonce、動作、試算表 ID、payload 原始字串
  var message = [req.ts, req.nonce, req.action, req.spreadsheetId, req.payloadStr].join('.');
  if (!safeEqual_(hmacHex_(secret, message), req.sig)) throw err_('BAD_SIGNATURE', 'Signature mismatch');

  // 防重放：同一個 nonce 只能使用一次
  var cache = CacheService.getScriptCache();
  var key = 'n:' + req.nonce;
  if (cache.get(key)) throw err_('REPLAY', 'Nonce already used');
  cache.put(key, '1', NONCE_TTL_SEC);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- 手動執行的輔助函式 ----------

/** 第一次部署前，在編輯器手動執行一次，用來觸發授權畫面 */
function setupAuth() {
  ScriptApp.getProjectTriggers();
  CacheService.getScriptCache();
  var secret = PropertiesService.getScriptProperties().getProperty('HMAC_SECRET');
  console.log('授權完成。HMAC_SECRET ' + (secret ? '已設定' : '尚未設定！請到「專案設定 → 指令碼屬性」新增'));
}
