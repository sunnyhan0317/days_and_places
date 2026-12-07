const crypto = require('crypto');
const env = require('../config/env');

class AppsScriptError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppsScriptError';
    this.code = code;
    this.details = details || null;
  }
}

const READ_ONLY_ACTIONS = new Set(['ping', 'validateSheet', 'getVersion', 'getAll', 'getTravelTimes']);
const TIMEOUT_MS = 30000;

function assertConfigured() {
  if (!env.appsScript.url || !env.appsScript.hmacSecret) {
    throw new AppsScriptError('NOT_CONFIGURED', '尚未設定 APPS_SCRIPT_URL 或 APPS_SCRIPT_HMAC_SECRET');
  }
}

// payload 以「字串」簽章並傳送，Apps Script 驗證同一份字串後才解析，避免兩端 JSON 序列化差異
function buildRequest(action, spreadsheetId, payload = {}, overrides = {}) {
  assertConfigured();
  const req = {
    ts: Math.floor(Date.now() / 1000),
    nonce: crypto.randomBytes(16).toString('hex'),
    action,
    spreadsheetId: spreadsheetId || '',
    payloadStr: JSON.stringify(payload),
    ...overrides,
  };
  if (!overrides.sig) {
    const message = [req.ts, req.nonce, req.action, req.spreadsheetId, req.payloadStr].join('.');
    req.sig = crypto.createHmac('sha256', env.appsScript.hmacSecret).update(message).digest('hex');
  }
  return req;
}

// 低階送出：回傳 Apps Script 的 JSON（不丟出 ok:false 的錯誤）。fetch 預設會跟隨 Apps Script 的 302 轉址。
async function postRaw(body) {
  assertConfigured();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(env.appsScript.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      signal: ctrl.signal,
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new AppsScriptError('BAD_RESPONSE', 'Apps Script 沒有回傳 JSON。請確認部署設定為「Who has access: Anyone」，且網址以 /exec 結尾');
    }
  } catch (err) {
    if (err instanceof AppsScriptError) throw err;
    if (err.name === 'AbortError') throw new AppsScriptError('TIMEOUT', 'Apps Script 回應逾時');
    throw new AppsScriptError('NETWORK', `無法連線到 Apps Script：${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

// 高階呼叫：成功回傳 data，失敗丟出 AppsScriptError。唯讀動作遇到暫時性錯誤會重試一次（使用新的 nonce）。
async function callAppsScript(action, spreadsheetId, payload = {}) {
  const attempts = READ_ONLY_ACTIONS.has(action) ? 2 : 1;
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const json = await postRaw(buildRequest(action, spreadsheetId, payload));
      if (json.ok) return json.data;
      throw new AppsScriptError(json.code || 'UNKNOWN', json.message || 'Apps Script 錯誤', json.details);
    } catch (err) {
      lastErr = err;
      const transient = ['TIMEOUT', 'NETWORK', 'BAD_RESPONSE', 'INTERNAL'].includes(err.code);
      if (!transient) throw err;
    }
  }
  throw lastErr;
}

module.exports = { callAppsScript, buildRequest, postRaw, AppsScriptError };
