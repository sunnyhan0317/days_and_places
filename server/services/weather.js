// 天氣預報：使用 Open-Meteo（免費、不需金鑰）。只在後端呼叫，瀏覽器不會直接連到第三方。
// 隱私：只送出「四捨五入到小數點後 2 位的座標」，不送任何使用者資料。
// 限制：預報只涵蓋今天起約 15 天；超出範圍的日期沒有資料，不會用歷史資料或猜測代替。
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const TTL_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 5000;
const DAY_MS = 86400000;

const cache = new Map(); // key -> { at, value }
const cacheGet = (k, now, ttl = TTL_MS) => { const e = cache.get(k); return e && now - e.at < ttl ? e.value : null; };
const cacheSet = (k, value, now) => { if (cache.size > 500) cache.clear(); cache.set(k, { at: now, value }); };

// 失敗原因（只含錯誤種類，不含座標）：寫進伺服器紀錄，也回給畫面方便排查
function errDetail(e) {
  const code = e && e.cause && (e.cause.code || e.cause.message);
  const msg = e && e.name === 'AbortError' ? '逾時' : (e && e.message) || '未知錯誤';
  return String(code ? `${msg}（${code}）` : msg).slice(0, 80);
}

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round2 = (n) => Math.round(n * 100) / 100;

async function getJson(fetchImpl, url, headers) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'application/json', ...(headers || {}) } });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      const ra = res.headers && typeof res.headers.get === 'function' ? Number(res.headers.get('retry-after')) : NaN;
      if (Number.isFinite(ra) && ra > 0) err.retryAfter = ra;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// 行程中有座標的景點取中心點
function centroid(stops) {
  const pts = stops.filter((s) => typeof s.latitude === 'number' && typeof s.longitude === 'number'
    && Math.abs(s.latitude) <= 90 && Math.abs(s.longitude) <= 180);
  if (!pts.length) return null;
  return {
    lat: round2(pts.reduce((a, s) => a + s.latitude, 0) / pts.length),
    lng: round2(pts.reduce((a, s) => a + s.longitude, 0) / pts.length),
  };
}

async function geocode(name, fetchImpl) {
  const q = `${GEOCODE_URL}?name=${encodeURIComponent(name)}&count=1&language=zh&format=json`;
  const data = await getJson(fetchImpl, q);
  const r = data && data.results && data.results[0];
  if (!r || num(r.latitude) === null || num(r.longitude) === null) return null;
  return { lat: round2(r.latitude), lng: round2(r.longitude) };
}

// 以城市名稱找座標（定位失敗時的備案）。只送城市名稱給 Open-Meteo，不含任何使用者資料。
async function geocodeCity(name, fetchImpl = globalThis.fetch) {
  const n = String(name || '').trim();
  if (!n || n.length > 60) return { ok: false, reason: 'BAD_LOCATION' };
  try {
    const data = await getJson(fetchImpl, `${GEOCODE_URL}?name=${encodeURIComponent(n)}&count=1&language=zh&format=json`);
    const r = data && data.results && data.results[0];
    if (!r || num(r.latitude) === null || num(r.longitude) === null) return { ok: false, reason: 'NO_LOCATION' };
    return { ok: true, lat: r.latitude, lng: r.longitude, name: typeof r.name === 'string' ? r.name.slice(0, 60) : n };
  } catch (e) { return { ok: false, reason: 'UPSTREAM' }; }
}

// 回傳 { available, reason?, location?, days: { 'YYYY-MM-DD': { code, max, min, rain } } }
async function getWeather({ stops, destination, startDate, endDate }, { fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  // 預報範圍：今天起 14 天（比 Open-Meteo 的 15 天略保守，避免時區差一天）
  const from = Math.max(Date.parse(`${startDate}T00:00:00Z`), now - DAY_MS);
  const to = Math.min(Date.parse(`${endDate}T00:00:00Z`), now + 14 * DAY_MS);
  const start = ymd(from), end = ymd(to);
  if (from > to) return { available: false, reason: 'OUT_OF_RANGE' };

  let loc = centroid(stops);
  if (!loc) {
    const key = `geo:${String(destination).trim().toLowerCase()}`;
    loc = cacheGet(key, now);
    if (!loc) {
      try { loc = await geocode(destination, fetchImpl); } catch (e) { return { available: false, reason: 'UPSTREAM' }; }
      if (!loc) return { available: false, reason: 'NO_LOCATION' };
      cacheSet(key, loc, now);
    }
  }

  const key = `wx:${loc.lat},${loc.lng}:${start}:${end}`;
  const hit = cacheGet(key, now);
  if (hit) return hit;

  const url = `${FORECAST_URL}?latitude=${loc.lat}&longitude=${loc.lng}`
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
    + `&timezone=auto&start_date=${start}&end_date=${end}`;
  let data;
  try { data = await getJson(fetchImpl, url); } catch (e) { return { available: false, reason: 'UPSTREAM' }; }
  const d = data && data.daily;
  if (!d || !Array.isArray(d.time)) return { available: false, reason: 'UPSTREAM' };

  const days = {};
  d.time.forEach((date, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const code = num(d.weather_code && d.weather_code[i]);
    if (code === null) return;
    days[date] = {
      code,
      max: num(d.temperature_2m_max && d.temperature_2m_max[i]),
      min: num(d.temperature_2m_min && d.temperature_2m_min[i]),
      rain: num(d.precipitation_probability_max && d.precipitation_probability_max[i]),
    };
  });
  const value = { available: Object.keys(days).length > 0, reason: Object.keys(days).length ? undefined : 'UPSTREAM', location: loc, days };
  if (value.available) cacheSet(key, value, now);
  return value;
}

// 使用者目前位置的天氣（首頁／導覽列用）。座標由瀏覽器定位取得，這裡先四捨五入到約 1 公里再送出，
// 回應也不含座標。快取 15 分鐘。回傳 { available, reason?, current, days: [{date, code, max, min, rain}] }

// ---- 備援：挪威氣象局 MET Norway（免費、不需金鑰；要求 User-Agent 帶聯絡資訊，資料需標示出處 CC BY 4.0） ----
const MET_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const metUserAgent = () => `DaysAndPlaces/1.0 ${process.env.WEATHER_CONTACT || 'https://github.com/'}`;
function metCode(symbol) {
  const base = String(symbol || '').replace(/_(day|night|polartwilight)$/, '');
  if (!base) return null;
  if (base.includes('thunder')) return 95;
  if (base.includes('snow')) return base.startsWith('light') ? 71 : base.startsWith('heavy') ? 75 : 73;
  if (base.includes('sleet')) return 67;
  if (base.includes('rainshowers')) return base.startsWith('heavy') ? 82 : 80;
  if (base.includes('rain')) return base.startsWith('heavy') ? 65 : base.startsWith('light') ? 61 : 63;
  if (base === 'fog') return 45;
  if (base === 'clearsky') return 0;
  if (base === 'fair') return 1;
  if (base === 'partlycloudy') return 2;
  if (base === 'cloudy') return 3;
  return null;
}
// 回傳與 Open-Meteo 相同的結構；資料不完整就回 null（不編造）
async function getMetCurrent(la, ln, fetchImpl) {
  const data = await getJson(fetchImpl, `${MET_URL}?lat=${la}&lon=${ln}`, { 'User-Agent': metUserAgent() });
  const ts = data && data.properties && Array.isArray(data.properties.timeseries) ? data.properties.timeseries : [];
  const first = ts[0];
  const temp = first && num(first.data && first.data.instant && first.data.instant.details && first.data.instant.details.air_temperature);
  const sym = first && first.data && ((first.data.next_1_hours || first.data.next_6_hours || {}).summary || {}).symbol_code;
  const code = metCode(sym);
  if (temp === null || temp === undefined || code === null) return null;
  const shift = Math.round(ln / 15) * 3600000; // 以經度估算當地時間，用來分日
  const byDay = {};
  ts.slice(0, 72).forEach((e) => {
    const t = num(e.data && e.data.instant && e.data.instant.details && e.data.instant.details.air_temperature);
    const ms = Date.parse(e.time);
    if (t === null || !Number.isFinite(ms)) return;
    const date = ymd(ms + shift);
    const hour = new Date(ms + shift).getUTCHours();
    const d = byDay[date] || (byDay[date] = { min: t, max: t, code: null, best: 99 });
    d.min = Math.min(d.min, t); d.max = Math.max(d.max, t);
    const c = metCode(((e.data.next_6_hours || e.data.next_1_hours || {}).summary || {}).symbol_code);
    if (c !== null && Math.abs(hour - 12) < d.best) { d.code = c; d.best = Math.abs(hour - 12); }
  });
  const days = Object.keys(byDay).sort().slice(0, 3).map((date) => ({ date, code: byDay[date].code === null ? code : byDay[date].code, max: byDay[date].max, min: byDay[date].min, rain: null }));
  return { available: true, provider: 'met', current: { code, temp, feels: null, isDay: !/_night$/.test(String(sym)) }, days };
}

const HERE_TTL_MS = 30 * 60 * 1000;     // 新鮮資料：30 分鐘內直接用快取
const HERE_STALE_MS = 6 * 60 * 60 * 1000; // 外部服務失敗時，最多沿用 6 小時內的舊資料（並標示 stale）
const COOLDOWN_DEFAULT_MS = 5 * 60 * 1000;
const lastGood = new Map(); // key -> { at, value }
let cooldownUntil = 0;       // 被限流（429）後暫停呼叫，避免越送越被擋

async function getCurrentWeather({ lat, lng }, { fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)
    || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { available: false, reason: 'BAD_LOCATION' };
  // 約 10 公里的精度就夠看天氣；越粗，同一地區的使用者越能共用快取，也越不洩漏位置
  const la = Math.round(lat * 10) / 10, ln = Math.round(lng * 10) / 10;
  const key = `here:${la},${ln}`;
  const hit = cacheGet(key, now, HERE_TTL_MS);
  if (hit) return hit;

  const fallback = (detail) => {
    const g = lastGood.get(key);
    if (g && now - g.at < HERE_STALE_MS) return { ...g.value, stale: true };
    return { available: false, reason: 'UPSTREAM', detail };
  };
  const finish = (value) => {
    cacheSet(key, value, now);
    lastGood.set(key, { at: now, value });
    if (lastGood.size > 500) lastGood.clear();
    return value;
  };
  // Open-Meteo 暫時不能用（被限流或失敗）時，改用 MET Norway；兩邊都失敗才沿用舊資料或回報錯誤
  const viaMet = async (why) => {
    try {
      const m = await getMetCurrent(la, ln, fetchImpl);
      if (m) return finish(m);
      return fallback(`${why}；備援服務資料不完整`);
    } catch (e) {
      const detail = errDetail(e);
      console.error('[weather] 備援天氣服務失敗：', detail);
      return fallback(`${why}；備援服務：${detail}`);
    }
  };
  const limited = '天氣服務請求過多（429）';
  if (now < cooldownUntil) return viaMet(limited);

  const url = `${FORECAST_URL}?latitude=${la}&longitude=${ln}`
    + '&current=temperature_2m,apparent_temperature,weather_code,is_day'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
    + '&timezone=auto&forecast_days=3';
  let data;
  try { data = await getJson(fetchImpl, url); } catch (e) {
    const detail = errDetail(e);
    if (e && e.status === 429) cooldownUntil = now + Math.min((e.retryAfter || 0) * 1000 || COOLDOWN_DEFAULT_MS, 60 * 60 * 1000);
    console.error('[weather] 目前位置天氣查詢失敗：', detail);
    return viaMet(e && e.status === 429 ? limited : detail);
  }
  const c = data && data.current;
  const code = c ? num(c.weather_code) : null;
  const temp = c ? num(c.temperature_2m) : null;
  if (code === null || temp === null) return viaMet('天氣服務回傳的資料不完整');

  const d = (data && data.daily) || {};
  const days = (Array.isArray(d.time) ? d.time : []).map((date, i) => ({
    date,
    code: num(d.weather_code && d.weather_code[i]),
    max: num(d.temperature_2m_max && d.temperature_2m_max[i]),
    min: num(d.temperature_2m_min && d.temperature_2m_min[i]),
    rain: num(d.precipitation_probability_max && d.precipitation_probability_max[i]),
  })).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date) && x.code !== null);

  const value = {
    available: true,
    current: { code, temp, feels: num(c.apparent_temperature), isDay: c.is_day === 0 ? false : true },
    days,
  };
  return finish(value);
}

function resetHereState() { cooldownUntil = 0; lastGood.clear(); }

module.exports = { getWeather, getCurrentWeather, geocodeCity, centroid, resetHereState };
