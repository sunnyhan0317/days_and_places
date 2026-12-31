// 高德移動時間（server 端）測試：用假的 fetch，不連網、不需要金鑰。執行：node scripts/test-amap.js
let pass = 0, fail = 0;
const ck = (n, c, x) => { c ? pass++ : fail++; console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${!c && x !== undefined ? ' → ' + JSON.stringify(x) : ''}`); };
const { getTravelTimesAmap, clearCache } = require('../server/services/amapTravel');

const A = { latitude: 31.2304, longitude: 121.4737 }, B = { latitude: 31.2397, longitude: 121.4998 }, C = { latitude: 31.2200, longitude: 121.4900 };
const stop = (id, p, transport, date = '2026-12-26') => ({ schedule_id: id, date, transport_type: transport, ...p });
const jsonRes = (o) => ({ ok: true, json: async () => o });
const mk = (handler) => { const calls = []; const f = async (url) => { calls.push(url); return jsonRes(handler(url)); }; f.calls = calls; return f; };
const base = (f) => ({ key: 'TESTKEY', fetchImpl: f, gapMs: 0 });

(async () => {
  clearCache();
  let r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'WALKING')] }, { gapMs: 0 });
  ck('沒有設定金鑰 → NO_AMAP_KEY，不發任何請求', r.available === false && r.reason === 'NO_AMAP_KEY');

  let f = mk((u) => (u.includes('/walking') ? { status: '1', route: { paths: [{ duration: '600' }] } } : {}));
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'WALKING')] }, base(f));
  ck('步行：600 秒 → 10 分鐘', r.available && r.legs.s2 === 10, r);
  ck('座標順序是「經度,緯度」，金鑰在伺服器請求裡', f.calls[0].includes('origin=121.4737,31.2304') && f.calls[0].includes('destination=121.4998,31.2397') && f.calls[0].includes('key=TESTKEY'), f.calls[0]);

  const n = f.calls.length;
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'WALKING')] }, base(f));
  ck('相同路段第二次用快取，不再請求', f.calls.length === n && r.legs.s2 === 10);

  clearCache();
  f = mk((u) => (u.includes('/driving') ? { status: '1', route: { paths: [{ duration: '1530' }] } } : {}));
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'DRIVING')] }, base(f));
  ck('開車：1530 秒 → 26 分鐘（四捨五入）', r.legs.s2 === 26, r);

  clearCache();
  f = mk((u) => (u.includes('/v4/direction/bicycling') ? { errcode: 0, data: { paths: [{ duration: 900 }] } } : {}));
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'BICYCLING')] }, base(f));
  ck('騎車（v4）：900 秒 → 15 分鐘', r.legs.s2 === 15, r);

  clearCache();
  f = mk((u) => (u.includes('regeo') ? { status: '1', regeocode: { addressComponent: { citycode: '021' } } } : u.includes('transit') ? { status: '1', route: { transits: [{ duration: '2400' }] } } : {}));
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'TRANSIT')] }, base(f));
  ck('公交：先查城市代碼再算時間 → 40 分鐘', r.legs.s2 === 40 && f.calls.some((u) => u.includes('city=021') && u.includes('cityd=021')), f.calls);

  clearCache();
  f = mk((u) => (u.includes('regeo') ? { status: '1', regeocode: { addressComponent: { citycode: [] } } } : {}));
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'TRANSIT')] }, base(f));
  ck('查不到城市代碼 → 這段不顯示，也不是錯誤', r.available && !r.legs.s2 && !r.reason, r);

  clearCache();
  f = mk(() => ({ status: '0', infocode: '10003', info: 'DAILY_QUERY_OVER_LIMIT' }));
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'WALKING'), stop('s3', C, 'WALKING')] }, base(f));
  ck('額度用完（10003）→ QUOTA，並且立刻停止，不再浪費請求', r.available === false && r.reason === 'QUOTA' && f.calls.length === 1, [r, f.calls.length]);

  clearCache();
  f = mk(() => ({ status: '0', infocode: '10009', info: 'USERKEY_PLAT_NOMATCH' }));
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'WALKING')] }, base(f));
  ck('金鑰服務平台不符（10009）→ BAD_KEY', r.reason === 'BAD_KEY');

  clearCache();
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'WALKING')] }, base(async () => { throw new Error('net'); }));
  ck('網路失敗 → UPSTREAM，不編造數字', r.available === false && r.reason === 'UPSTREAM' && !Object.keys(r.legs).length);

  clearCache();
  f = mk(() => ({ status: '1', route: { paths: [] } }));
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, 'WALKING')] }, base(f));
  ck('查無路線 → 不顯示該段', r.available && !r.legs.s2);

  clearCache();
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', { latitude: null, longitude: null }, 'WALKING')] }, base(mk(() => ({}))));
  ck('缺座標 → NO_COORDS', r.available === false && r.reason === 'NO_COORDS');
  r = await getTravelTimesAmap({ schedule: [stop('s1', A), stop('s2', B, '')] }, base(mk(() => ({}))));
  ck('沒有交通方式 → NO_TRANSPORT', r.reason === 'NO_TRANSPORT');

  clearCache();
  const many = [stop('p0', A)]; for (let i = 1; i <= 35; i++) many.push(stop(`p${i}`, { latitude: 31 + i / 1000, longitude: 121 + i / 1000 }, 'WALKING'));
  f = mk(() => ({ status: '1', route: { paths: [{ duration: '300' }] } }));
  r = await getTravelTimesAmap({ schedule: many }, base(f));
  ck('單次最多查 30 段，其餘標示為 partial', f.calls.length === 30 && r.partial === true, f.calls.length);

  // 請求間隔：不超過 3 次／秒
  clearCache();
  const t0 = Date.now();
  f = mk(() => ({ status: '1', route: { paths: [{ duration: '300' }] } }));
  await getTravelTimesAmap({ schedule: [stop('a', A), stop('b', B, 'WALKING'), stop('c', C, 'WALKING'), stop('d', A, 'WALKING')] }, { key: 'K', fetchImpl: f, gapMs: 120 });
  ck('請求之間有間隔（避免超過並發上限）', Date.now() - t0 >= 230, Date.now() - t0);

  // 路由與設定
  const fs = require('fs'), path = require('path');
  const sc = fs.readFileSync(path.join(__dirname, '../server/controllers/scheduleController.js'), 'utf8');
  ck('控制器：選了高德才走高德，金鑰來自環境變數', /mapProvider === 'amap'/.test(sc) && /process\.env\.AMAP_KEY/.test(sc));
  const front = ['client/js/trip.js', 'client/js/itinerary.js', 'client/js/maps.js'].map((p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')).join('\n');
  ck('前端沒有呼叫 restapi.amap.com，也沒有 32 碼的金鑰字串', !/restapi\.amap\.com|\b[0-9a-f]{32}\b/.test(front));
  const { validateTripBasics, validateTripInput } = require('../server/utils/tripValidation');
  const body = { title: 'x', destination: 'y', startDate: '2026-12-26', endDate: '2026-12-29' };
  ck('驗證：mapProvider 只接受 google／amap', validateTripBasics({ ...body, mapProvider: 'amap' }).errors.mapProvider === undefined && !!validateTripBasics({ ...body, mapProvider: 'baidu' }).errors.mapProvider);
  ck('建立旅行時忽略 mapProvider（預設 Google）', validateTripInput({ ...body, mapProvider: 'amap' }).value.mapProvider === undefined);

  // ---- JS API 安全密鑰代理 ----
  const Module = require('module');
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === 'express') return { Router: () => ({ get() {} }) };
    if (request === '../middleware/requireAuth') return { requireAuth: (q, s, n) => n() };
    if (request === '../middleware/rateLimit') return { rateLimit: () => (q, s, n) => n() };
    if (request === '../config/env') return { amapJsSecurityCode: 'SECRET123', amapJsKey: 'JSKEY' };
    return origLoad.apply(this, arguments);
  };
  const svc = require('../server/routes/amapService');
  Module._load = origLoad;
  const mkRes = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, type() { return r; }, send(b) { r.body = b; return r; }, json(b) { r.body = b; return r; } }; return r; };
  let seen = null;
  const fakeFetch = async (u) => { seen = u; return { ok: true, text: async () => '{"status":"1"}' }; };
  let res = mkRes();
  await svc.proxy({ path: '/v3/place/text', query: { keywords: '咖啡', key: 'JSKEY', jscode: 'EVIL' } }, res, () => {}, { fetchImpl: fakeFetch, secret: 'SECRET123' });
  ck('代理：轉給高德並由伺服器補上安全密鑰，前端自帶的 jscode 被丟掉', res.code === 200 && /^https:\/\/restapi\.amap\.com\/v3\/place\/text\?/.test(seen) && seen.includes('jscode=SECRET123') && !seen.includes('EVIL') && seen.includes('key=JSKEY'), seen);
  seen = null; res = mkRes();
  await svc.proxy({ path: '/../../etc/passwd', query: {} }, res, () => {}, { fetchImpl: fakeFetch, secret: 'S' });
  ck('代理：不合法的路徑一律 404，不發請求', res.code === 404 && seen === null);
  res = mkRes();
  await svc.proxy({ path: '/v9/x', query: {} }, res, () => {}, { fetchImpl: fakeFetch, secret: 'S' });
  ck('代理：只放行 v3 / v4 / v5', res.code === 404);
  res = mkRes();
  await svc.proxy({ path: '/v3/place/text', query: {} }, res, () => {}, { fetchImpl: fakeFetch, secret: '' });
  ck('代理：沒設定安全密鑰 → 503', res.code === 503);
  res = mkRes();
  await svc.proxy({ path: '/v3/place/text', query: {} }, res, () => {}, { fetchImpl: async () => { throw new Error('x'); }, secret: 'S' });
  ck('代理：高德連不上 → 502，不洩漏內容', res.code === 502 && res.body.code === 'UPSTREAM');
  res = mkRes();
  await svc.proxy({ path: '/v3/log/init', query: { callback: 'jsonp_123_', eventId: 'x' } }, res, () => {}, { fetchImpl: fakeFetch, secret: 'S' });
  ck('代理：JSONP（有 callback）回傳 JavaScript 型別', res.code === 200 && seen.includes('callback=jsonp_123_'));
  seen = null; res = mkRes();
  await svc.proxy({ path: '/v3/log/init', query: { callback: 'alert(1)//' } }, res, () => {}, { fetchImpl: fakeFetch, secret: 'S' });
  ck('代理：不合法的 callback 會被丟掉，不會轉給高德', !seen.includes('callback'));
  const { relaxScriptSrc } = require('../server/utils/csp');
  const csp0 = "default-src 'self';script-src 'self' https://cdn.jsdelivr.net;style-src 'self'";
  const csp1 = relaxScriptSrc(csp0);
  ck('CSP：只在 script-src 加上 unsafe-eval 與 unsafe-inline，其他指令不動', /script-src 'self' https:\/\/cdn\.jsdelivr\.net 'unsafe-eval' 'unsafe-inline'/.test(csp1) && csp1.includes("default-src 'self'") && csp1.includes("style-src 'self'") && relaxScriptSrc(csp1) === csp1);
  const appSrc = fs.readFileSync(path.join(__dirname, '../server/app.js'), 'utf8');
  ck('CSP：只對旅行頁、且有設定高德 JS Key 時才放寬', /env\.amapJsKey && \(req\.path === '\/trip\.html'/.test(appSrc) && !/'script-src':[^\n]*[\s"]'unsafe-eval'/.test(appSrc));
  const front2 = ['client/js/amapmap.js', 'client/js/itinerary.js', 'client/js/trip.js'].map((p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')).join('\n');
  ck('前端沒有安全密鑰（只有代理位址）', !/securityJsCode|AMAP_JS_SECURITY_CODE/.test(front2) && /serviceHost/.test(front2));
  const mapsRoute = fs.readFileSync(path.join(__dirname, '../server/routes/maps.js'), 'utf8');
  ck('設定端點只在 Key 與安全密鑰都有時才提供高德，且不回傳安全密鑰', /amapJsKey && env\.amapJsSecurityCode/.test(mapsRoute) && !/amap:[^\n]*amapJsSecurityCode\s*[,}]/.test(mapsRoute.replace(/env\.amapJsKey && env\.amapJsSecurityCode \?/, '')));

  console.log(`\n${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})();
