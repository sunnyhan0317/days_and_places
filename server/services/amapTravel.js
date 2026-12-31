// 景點之間的移動時間：向高德地圖「Web 服務」API 估算（金鑰只在伺服器端，放環境變數 AMAP_KEY，不送到前端）。
// 原則與 Google 版相同：查不到就不顯示，絕不編造數字；只查「同一天、相鄰、後一站有交通方式、兩站都有座標」的路段。
//
// 高德免費額度（個人帳號，以控制台「流量限制說明」為準）：基礎 LBS 服務每月 150,000 次、並發 3 次／秒。
// 所以：每次請求之間隔 350ms（<3 次／秒）、結果快取 24 小時、單次最多查 30 段；公交需要先查城市代碼（有快取）。
//
// 座標：高德使用 GCJ-02。中國境內的 Google 地圖連結本身就是 GCJ-02，可直接使用；
// 境外地點（WGS-84）在高德會有位置偏移，所以這個服務只建議用在中國境內的旅行。
const { buildLegs, whyNoLegs } = require('./travelLegs');

const BASE = 'https://restapi.amap.com';
const GAP_MS = 350;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_LEGS = 30;

const cache = new Map();   // legKey -> { at, minutes }
const cityCache = new Map(); // "lat,lng" -> citycode
const get = (m, k, now) => { const e = m.get(k); return e && now - e.at < TTL_MS ? e : null; };
const put = (m, k, v, now) => { if (m.size > 5000) m.clear(); m.set(k, { at: now, ...v }); };

const lnglat = (p) => `${p.lng},${p.lat}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toMinutes = (sec) => { const n = Number(sec); return Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n / 60)) : null; };

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: 'HTTP' });
  return res.json();
}

// 高德 v3 回應：status === '1' 為成功；否則看 infocode（10003/10004/10009… 是額度、流量或金鑰問題）
function failure(data) {
  const info = String((data && data.infocode) || '');
  if (['10003', '10004', '10044', '10045'].includes(info)) return 'QUOTA';        // 日／月額度用完、流量過大
  if (['10001', '10002', '10005', '10006', '10007', '10008', '10009', '10010', '10011', '10012', '10013'].includes(info)) return 'BAD_KEY'; // 金鑰、白名單、服務類型不符
  return 'UPSTREAM';
}

async function cityCode(point, ctx) {
  const k = `${point.lat},${point.lng}`;
  const hit = get(cityCache, k, ctx.now);
  if (hit) return hit.code;
  await ctx.pace();
  const data = await getJson(ctx.fetchImpl, `${BASE}/v3/geocode/regeo?key=${encodeURIComponent(ctx.key)}&location=${lnglat(point)}&extensions=base`);
  if (!data || data.status !== '1') throw Object.assign(new Error('regeo'), { reason: failure(data) });
  const c = data.regeocode && data.regeocode.addressComponent && data.regeocode.addressComponent.citycode;
  const code = typeof c === 'string' && c ? c : '';
  put(cityCache, k, { code }, ctx.now);
  return code;
}

// 回傳分鐘數，或 null（查無路線）。失敗時丟出帶 reason 的錯誤
async function legMinutes(leg, ctx) {
  const key = encodeURIComponent(ctx.key);
  const o = lnglat(leg.from), d = lnglat(leg.to);
  let url;
  let pick;
  if (leg.mode === 'WALKING') {
    url = `${BASE}/v3/direction/walking?key=${key}&origin=${o}&destination=${d}`;
    pick = (r) => r.route && r.route.paths && r.route.paths[0] && r.route.paths[0].duration;
  } else if (leg.mode === 'DRIVING') {
    url = `${BASE}/v3/direction/driving?key=${key}&origin=${o}&destination=${d}&strategy=0`;
    pick = (r) => r.route && r.route.paths && r.route.paths[0] && r.route.paths[0].duration;
  } else if (leg.mode === 'BICYCLING') {
    url = `${BASE}/v4/direction/bicycling?key=${key}&origin=${o}&destination=${d}`;
    pick = (r) => r.data && r.data.paths && r.data.paths[0] && r.data.paths[0].duration;
  } else if (leg.mode === 'TRANSIT') {
    const c1 = await cityCode(leg.from, ctx);
    const c2 = await cityCode(leg.to, ctx);
    if (!c1 || !c2) return null;
    url = `${BASE}/v3/direction/transit/integrated?key=${key}&origin=${o}&destination=${d}&city=${encodeURIComponent(c1)}&cityd=${encodeURIComponent(c2)}`;
    pick = (r) => r.route && r.route.transits && r.route.transits[0] && r.route.transits[0].duration;
  } else return null;

  await ctx.pace();
  const data = await getJson(ctx.fetchImpl, url);
  const ok = leg.mode === 'BICYCLING' ? (data && (data.errcode === 0 || data.errcode === '0')) : (data && data.status === '1');
  if (!ok) {
    // 查無路線（例如兩點之間沒有公交）不是錯誤；其餘才是額度或金鑰問題
    if (leg.mode === 'BICYCLING') throw Object.assign(new Error('amap'), { reason: 'UPSTREAM' });
    throw Object.assign(new Error('amap'), { reason: failure(data) });
  }
  return toMinutes(pick(data));
}

async function getTravelTimesAmap({ schedule }, { key, fetchImpl = globalThis.fetch, now = Date.now(), gapMs = GAP_MS } = {}) {
  if (!key) return { available: false, reason: 'NO_AMAP_KEY', legs: {}, partial: false };
  const all = buildLegs(schedule);
  if (!all.length) {
    const why = whyNoLegs(schedule);
    return { available: !why, reason: why, legs: {}, partial: false };
  }
  const wanted = all.slice(0, MAX_LEGS);
  const out = {};
  const misses = [];
  wanted.forEach((l) => {
    const e = get(cache, `${l.from.lat},${l.from.lng}>${l.to.lat},${l.to.lng}:${l.mode}`, now);
    if (e) { if (e.minutes !== null) out[l.key] = e.minutes; } else misses.push(l);
  });

  let last = 0;
  const ctx = {
    key, fetchImpl, now,
    pace: async () => { const wait = last + gapMs - Date.now(); if (wait > 0) await sleep(wait); last = Date.now(); },
  };
  let reason;
  for (const l of misses) {
    try {
      const minutes = await legMinutes(l, ctx);
      put(cache, `${l.from.lat},${l.from.lng}>${l.to.lat},${l.to.lng}:${l.mode}`, { minutes }, now);
      if (minutes !== null) out[l.key] = minutes;
    } catch (err) {
      reason = err.reason || 'UPSTREAM';
      break; // 額度、金鑰或網路問題：不要繼續浪費請求
    }
  }
  const gotAny = Object.keys(out).length > 0;
  return { available: !reason || gotAny, reason: reason && !gotAny ? reason : (reason || undefined), legs: out, partial: all.length > wanted.length || !!reason };
}

function clearCache() { cache.clear(); cityCache.clear(); }

module.exports = { getTravelTimesAmap, clearCache, failure };
