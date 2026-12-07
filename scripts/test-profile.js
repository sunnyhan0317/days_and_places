// 個人資料（名稱、頭像）與「目前位置天氣」測試。不連網、不連資料庫。執行：node scripts/test-profile.js
const { validateName, validateAvatarDataUrl } = require('../server/utils/profile');
const { updateMe, weatherHere } = require('../server/controllers/profileController');
const { geocodeCity } = require('../server/services/weather');
const { getCurrentWeather, resetHereState } = require('../server/services/weather');
let pass = 0, fail = 0;
const ck = (n, c, x) => { c ? pass++ : fail++; console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${!c && x !== undefined ? ' → ' + JSON.stringify(x) : ''}`); };
const b64 = (buf) => buf.toString('base64');
const jpeg = (n = 100) => `data:image/jpeg;base64,${b64(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n)]))}`;
const png = `data:image/png;base64,${b64(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]))}`;

function fakeRes() { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; }
function fakeUser() { return { id: 'u1', name: '小明', email: 'a@x.com', avatar: 'https://g/pic', googleAvatar: 'https://g/pic', avatarCustom: false, saves: 0, async save() { this.saves++; } }; }
const call = async (user, body) => { const res = fakeRes(); await updateMe({ user, body }, res, (e) => { throw e; }); return res; };

(async () => {
  // 名稱
  ck('名稱：一般中文', validateName('旅行家 小明').value === '旅行家 小明');
  ck('名稱：前後空白與連續空白被整理', validateName('  a   b  ').value === 'a b');
  ck('名稱：空白或空字串被拒絕', !validateName('   ').ok && !validateName('').ok);
  ck('名稱：超過 30 字被拒絕（以字元計，不是位元組）', !validateName('字'.repeat(31)).ok && validateName('字'.repeat(30)).ok);
  ck('名稱：含 < > 或控制字元被拒絕', !validateName('<b>x</b>').ok && !validateName('a\u0000b').ok);
  ck('名稱：非字串被拒絕', !validateName(null).ok && !validateName(123).ok && !validateName({}).ok);
  ck('名稱：換行會被當成空白整理而非拒絕', validateName('a\nb').value === 'a b');

  // 頭像
  ck('頭像：正常 JPEG', validateAvatarDataUrl(jpeg()).ok);
  ck('頭像：正常 PNG', validateAvatarDataUrl(png).ok);
  ck('頭像：超過 40KB 被拒絕', validateAvatarDataUrl(jpeg(41 * 1024)).code === 'AVATAR_TOO_LARGE');
  ck('頭像：SVG（可夾帶腳本）被拒絕', !validateAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').ok);
  ck('頭像：一般網址被拒絕（不讓使用者指定外部圖片網址）', !validateAvatarDataUrl('https://evil.example/x.png').ok);
  ck('頭像：javascript: 被拒絕', !validateAvatarDataUrl('javascript:alert(1)').ok);
  ck('頭像：宣告 PNG 但內容不是 PNG 被拒絕', !validateAvatarDataUrl(`data:image/png;base64,${b64(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(30)]))}`).ok);
  ck('頭像：base64 含非法字元被拒絕', !validateAvatarDataUrl('data:image/jpeg;base64,@@@@').ok);
  ck('頭像：非字串被拒絕', !validateAvatarDataUrl(null).ok && !validateAvatarDataUrl({}).ok);

  // PATCH /me
  let u = fakeUser(); let r = await call(u, { name: '  阿花 ' });
  ck('改名：成功並寫入', r.code === 200 && u.name === '阿花' && u.saves === 1 && r.body.user.name === '阿花');
  ck('改名：回應不含 googleSub 等內部欄位', !('googleSub' in r.body.user) && Object.keys(r.body.user).sort().join() === 'avatar,avatarCustom,email,hasGoogleAvatar,id,name');
  u = fakeUser(); r = await call(u, { avatar: jpeg() });
  ck('換頭像：成功，標記為自訂，Google 頭像仍保留', r.code === 200 && u.avatar === jpeg() && u.avatarCustom === true && u.googleAvatar === 'https://g/pic');
  r = await call(u, { avatar: null });
  ck('改回 Google 頭像', u.avatar === 'https://g/pic' && u.avatarCustom === false && r.body.user.avatarCustom === false);
  u = fakeUser(); u.googleAvatar = ''; await call(u, { avatar: jpeg() }); r = await call(u, { avatar: null });
  ck('沒有 Google 頭像時改回預設：變成空（顯示姓名第一個字）', u.avatar === '' && u.avatarCustom === false);
  u = fakeUser(); r = await call(u, { name: '新名字', avatar: 'bad' });
  ck('名稱正確但頭像錯誤：整個請求被拒絕，名稱也不會被改', r.code === 400 && u.name === '小明' && u.saves === 0);
  u = fakeUser(); r = await call(u, { name: '<x>' });
  ck('名稱不合法：400、不寫入', r.code === 400 && r.body.code === 'NAME_INVALID' && u.saves === 0);
  u = fakeUser(); r = await call(u, {});
  ck('空請求：400', r.code === 400 && r.body.code === 'NOTHING_TO_UPDATE');
  u = fakeUser(); r = await call(u, { id: 'other', email: 'evil@x.com', googleSub: 'x', name: 'ok' });
  ck('多餘欄位（email／id／googleSub）被忽略，不能改別人或改信箱', u.email === 'a@x.com' && u.id === 'u1' && !('googleSub' in u) && u.name === 'ok');
  u = fakeUser(); r = await call(u, { avatar: jpeg(41 * 1024) });
  ck('頭像太大：400 AVATAR_TOO_LARGE', r.code === 400 && r.body.code === 'AVATAR_TOO_LARGE');

  // 目前位置天氣（service）
  const NOW = Date.parse('2026-11-30T03:00:00Z');
  const calls = [];
  const okFetch = async (url) => { calls.push(String(url)); return { ok: true, json: async () => ({ current: { temperature_2m: 22.4, apparent_temperature: 23, weather_code: 3, is_day: 1 }, daily: { time: ['2026-11-30', '2026-12-01', '2026-12-02'], weather_code: [3, 61, 0], temperature_2m_max: [25, 20, 'x'], temperature_2m_min: [18, 16, 15], precipitation_probability_max: [10, 70, null] } }) }; };
  let w = await getCurrentWeather({ lat: 25.03312, lng: 121.56478 }, { fetchImpl: okFetch, now: NOW });
  ck('目前天氣：回傳現在與三天預報', w.available && w.current.temp === 22.4 && w.current.code === 3 && w.days.length === 3, w);
  ck('目前天氣：非數值欄位為 null，不亂填', w.days[2].max === null && w.days[2].rain === null);
  ck('目前天氣：只送出四捨五入到小數點後一位（約 10 公里）的座標', calls[0].includes('latitude=25&longitude=121.6'), calls[0]);
  ck('目前天氣：回應不含座標', !/latitude|longitude|"lat"|"lng"/.test(JSON.stringify(w)));
  const n0 = calls.length;
  await getCurrentWeather({ lat: 25.0299, lng: 121.5601 }, { fetchImpl: okFetch, now: NOW + 29 * 60 * 1000 });
  ck('目前天氣：30 分鐘內、約略同位置用快取', calls.length === n0);
  await getCurrentWeather({ lat: 25.03, lng: 121.56 }, { fetchImpl: okFetch, now: NOW + 31 * 60 * 1000 });
  ck('目前天氣：超過 30 分鐘重新查詢', calls.length === n0 + 1);
  ck('目前天氣：座標超出範圍／非數字被拒絕且不呼叫外部服務',
    (await getCurrentWeather({ lat: 91, lng: 0 }, { fetchImpl: okFetch, now: NOW })).reason === 'BAD_LOCATION'
    && (await getCurrentWeather({ lat: NaN, lng: 0 }, { fetchImpl: okFetch, now: NOW })).reason === 'BAD_LOCATION'
    && (await getCurrentWeather({ lat: 0, lng: 181 }, { fetchImpl: okFetch, now: NOW })).reason === 'BAD_LOCATION' && calls.length === n0 + 1);
  ck('目前天氣：外部服務丟錯 → UPSTREAM，不丟例外', (await getCurrentWeather({ lat: 1, lng: 1 }, { fetchImpl: async () => { throw new Error('x'); }, now: NOW })).reason === 'UPSTREAM');
  ck('目前天氣：HTTP 500 → UPSTREAM', (await getCurrentWeather({ lat: 2, lng: 2 }, { fetchImpl: async () => ({ ok: false, status: 500 }), now: NOW })).reason === 'UPSTREAM');
  ck('目前天氣：回應缺少現在天氣 → UPSTREAM（不顯示假資料）', (await getCurrentWeather({ lat: 3, lng: 3 }, { fetchImpl: async () => ({ ok: true, json: async () => ({ daily: {} }) }), now: NOW })).reason === 'UPSTREAM');
  // 429：先沿用舊資料並暫停呼叫；沒有舊資料才回 UPSTREAM 並說明原因
  resetHereState();
  let n429 = 0;
  const f429 = async (url) => { if (String(url).includes('open-meteo')) n429++; return { ok: false, status: 429, headers: { get: () => '120' } }; };
  let r429 = await getCurrentWeather({ lat: 40, lng: 40 }, { fetchImpl: f429, now: NOW });
  ck('目前天氣：429 且沒有舊資料 → UPSTREAM 並說明請求過多', r429.available === false && r429.reason === 'UPSTREAM' && /429/.test(r429.detail));
  await getCurrentWeather({ lat: 41, lng: 41 }, { fetchImpl: f429, now: NOW + 1000 });
  ck('目前天氣：被限流後暫停呼叫外部服務', n429 === 1);
  // 備援：Open-Meteo 被限流時改用 MET Norway
  resetHereState();
  const metBody = { properties: { timeseries: [
    { time: '2026-12-07T06:00:00Z', data: { instant: { details: { air_temperature: 17.3 } }, next_1_hours: { summary: { symbol_code: 'lightrainshowers_day' } } } },
    { time: '2026-12-07T12:00:00Z', data: { instant: { details: { air_temperature: 21.0 } }, next_6_hours: { summary: { symbol_code: 'cloudy' } } } },
    { time: '2026-12-08T06:00:00Z', data: { instant: { details: { air_temperature: 15.0 } }, next_6_hours: { summary: { symbol_code: 'clearsky_day' } } } },
  ] } };
  const metUrls = [];
  const viaMetFetch = async (url) => { metUrls.push(String(url)); return String(url).includes('met.no') ? { ok: true, json: async () => metBody } : { ok: false, status: 429, headers: { get: () => null } }; };
  const mw = await getCurrentWeather({ lat: 35.01, lng: 135.76 }, { fetchImpl: viaMetFetch, now: NOW });
  ck('備援：Open-Meteo 被限流 → 改用 MET Norway，仍有目前溫度', mw.available && mw.provider === 'met' && mw.current.temp === 17.3 && mw.current.code === 80 && mw.days.length >= 1);
  ck('備援：回應不含座標', !/latitude|longitude|"lat"|"lng"/.test(JSON.stringify(mw)));
  ck('備援：只送約略座標給 MET Norway', metUrls.some((u) => u.includes('met.no') && u.includes('lat=35&lon=135.8')));
  const bad = await getCurrentWeather({ lat: 10, lng: 10 }, { fetchImpl: async (u) => (String(u).includes('met.no') ? { ok: true, json: async () => ({ properties: { timeseries: [] } }) } : { ok: false, status: 429, headers: { get: () => null } }), now: NOW });
  ck('備援：備援資料不完整 → 回報失敗，不編造', bad.available === false && bad.reason === 'UPSTREAM');
  resetHereState();
  await getCurrentWeather({ lat: 42, lng: 42 }, { fetchImpl: okFetch, now: NOW });
  const stale = await getCurrentWeather({ lat: 42, lng: 42 }, { fetchImpl: f429, now: NOW + 40 * 60 * 1000 });
  ck('目前天氣：外部服務失敗時沿用舊資料並標示 stale', stale.available === true && stale.stale === true);
  resetHereState();
  const night = await getCurrentWeather({ lat: 4, lng: 4 }, { fetchImpl: async () => ({ ok: true, json: async () => ({ current: { temperature_2m: 5, weather_code: 0, is_day: 0 } }) }), now: NOW });
  ck('目前天氣：夜間與缺少體感／預報也能處理', night.available && night.current.isDay === false && night.current.feels === null && night.days.length === 0);

  // GET /me/weather（controller）
  const get = async (query, impl) => { const res = fakeRes(); await weatherHere({ query }, res, (e) => { throw e; }, { getCurrentWeather: impl }); return res; };
  let called = 0;
  const stub = async (p) => { called++; return { available: true, current: { code: 0, temp: 1 }, days: [], p }; };
  r = await get({ lat: '25.03', lng: '121.56' }, stub);
  ck('天氣 API：參數正常 → 200', r.code === 200 && r.body.ok && called === 1);
  r = await get({}, stub); ck('天氣 API：缺參數 → 400，不呼叫服務', r.code === 400 && called === 1);
  r = await get({ lat: '', lng: '' }, stub); ck('天氣 API：空字串 → 400', r.code === 400 && called === 1);
  r = await get({ lat: 'abc', lng: '1' }, getCurrentWeather); ck('天氣 API：非數字 → 400', r.code === 400 && r.body.code === 'BAD_LOCATION');

  // 城市備案
  const getC = async (query, deps) => { const res = fakeRes(); await weatherHere({ query }, res, (e) => { throw e; }, deps); return res; };
  let gotPos = null;
  r = await getC({ city: '台北' }, { geocodeCity: async () => ({ ok: true, lat: 25.04, lng: 121.53, name: '台北' }), getCurrentWeather: async (p) => { gotPos = p; return { available: true, current: { code: 0, temp: 20 }, days: [] }; } });
  ck('城市備案：找到城市 → 回傳天氣與地名', r.body.available && r.body.place === '台北' && gotPos.lat === 25.04);
  r = await getC({ city: 'zzzz' }, { geocodeCity: async () => ({ ok: false, reason: 'NO_LOCATION' }), getCurrentWeather: async () => { throw new Error('不該呼叫'); } });
  ck('城市備案：找不到城市 → NO_LOCATION，不查天氣', r.body.available === false && r.body.reason === 'NO_LOCATION');
  const geoOk = await geocodeCity('Taipei', async () => ({ ok: true, json: async () => ({ results: [{ name: 'Taipei', latitude: 25.05, longitude: 121.53 }] }) }));
  ck('城市備案：geocodeCity 解析結果', geoOk.ok && geoOk.lat === 25.05);
  ck('城市備案：空白或過長 → BAD_LOCATION', (await geocodeCity('  ')).reason === 'BAD_LOCATION' && (await geocodeCity('x'.repeat(61))).reason === 'BAD_LOCATION');
  const geoFail = await geocodeCity('Taipei', async () => { throw new Error('net'); });
  ck('城市備案：外部服務失敗 → UPSTREAM', geoFail.reason === 'UPSTREAM');

  console.log(`\n${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})();
