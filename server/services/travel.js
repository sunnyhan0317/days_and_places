// 景點之間的移動時間：向 Google 地圖估算（透過 Apps Script 內建的 Maps 服務，不需要金鑰或結算帳戶，但有每日用量）。
// 原則：查不到就不顯示，絕不編造數字；使用者也不再手動填寫移動時間。
// 只用「同一天、相鄰兩站、後一站有填交通方式、兩站都有座標」的組合。
const { callAppsScript, AppsScriptError } = require('./appsScript');

const { legKey, buildLegs, whyNoLegs } = require('./travelLegs');
const TTL_MS = 24 * 60 * 60 * 1000;
const CHUNK = 15;          // 與 Apps Script 的單次上限一致
const MAX_LEGS = 30;       // 單次請求最多查幾段（超過的下次再查，已查過的會用快取）

const cache = new Map();   // legKey -> { at, minutes }（minutes 可為 null，代表查無路線）
const cacheGet = (k, now) => { const e = cache.get(k); return e && now - e.at < TTL_MS ? e : null; };
const cacheSet = (k, minutes, now) => { if (cache.size > 5000) cache.clear(); cache.set(k, { at: now, minutes }); };

// 回傳 { available, reason?, legs: { schedule_id: 分鐘 }, partial }
async function getTravelTimes({ spreadsheetId, tripId, schedule }, { call = callAppsScript, now = Date.now() } = {}) {
  const all = buildLegs(schedule);
  if (!all.length) {
    const why = whyNoLegs(schedule);
    return { available: !why, reason: why, legs: {}, partial: false };
  }
  const wanted = all.slice(0, MAX_LEGS);
  const out = {};
  const misses = [];
  wanted.forEach((l) => {
    const e = cacheGet(legKey(l.from, l.to, l.mode), now);
    if (e) { if (e.minutes !== null) out[l.key] = e.minutes; } else misses.push(l);
  });

  let reason;
  for (let i = 0; i < misses.length && !reason; i += CHUNK) {
    const chunk = misses.slice(i, i + CHUNK);
    let data;
    try {
      data = await call('getTravelTimes', spreadsheetId, { tripId, legs: chunk });
    } catch (err) {
      if (err instanceof AppsScriptError && err.code === 'BAD_ACTION') reason = 'SCRIPT_OUTDATED';
      else reason = 'UPSTREAM';
      break;
    }
    if (!data || data.available === false) { reason = data && data.reason === 'NO_MAPS_SERVICE' ? 'NO_MAPS_SERVICE' : (data && data.quotaExceeded ? 'QUOTA' : 'UPSTREAM'); break; }
    chunk.forEach((l) => {
      if (!Object.prototype.hasOwnProperty.call(data.results || {}, l.key)) return; // 這段沒查到（例如用量用完）：不快取
      const m = data.results[l.key];
      const minutes = typeof m === 'number' && Number.isFinite(m) && m > 0 ? m : null;
      cacheSet(legKey(l.from, l.to, l.mode), minutes, now);
      if (minutes !== null) out[l.key] = minutes;
    });
    if (data.quotaExceeded) reason = 'QUOTA';
  }

  const gotAny = Object.keys(out).length > 0;
  return {
    available: !reason || gotAny,
    reason: reason && !gotAny ? reason : (reason || undefined),
    legs: out,
    partial: all.length > wanted.length || !!reason,
  };
}

function clearCache() { cache.clear(); }

module.exports = { getTravelTimes, buildLegs, whyNoLegs, clearCache };
