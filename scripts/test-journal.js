// 旅行手帳功能測試：倒數、今日行程、分類、回顧、天氣（天氣用假的 fetch，不連網）。執行：node scripts/test-journal.js
const J = require('../client/js/journal.js');
const { getWeather, centroid } = require('../server/services/weather');
let pass = 0, fail = 0;
const ck = (n, c, x) => { c ? pass++ : fail++; console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${!c && x !== undefined ? ' → ' + JSON.stringify(x) : ''}`); };

(async () => {
  // 1. 倒數
  ck('出發前：還有 5 天', J.phaseText(J.phase('2026-12-05', '2026-12-09', '2026-11-30')) === '還有 5 天出發');
  ck('出發前一天：明天出發', J.phaseText(J.phase('2026-12-05', '2026-12-09', '2026-12-04')) === '明天出發');
  ck('出發當天算旅行中（第 1 天）', J.phase('2026-12-05', '2026-12-09', '2026-12-05').dayNo === 1);
  ck('最後一天仍是旅行中', J.phase('2026-12-05', '2026-12-09', '2026-12-09').phase === 'during' && J.phase('2026-12-05', '2026-12-09', '2026-12-09').totalDays === 5);
  ck('結束後是回憶', J.phaseText(J.phase('2026-12-05', '2026-12-09', '2026-12-20')) === '回憶');
  ck('跨月跨年計算正確', J.phase('2027-01-02', '2027-01-05', '2026-12-30').daysToStart === 3);
  ck('缺日期不顯示', J.phaseText(J.phase('', '', '2026-12-01')) === '');

  // 4. 分類
  const cat = (name, description) => J.categoryOf({ place_name: name, description }).label;
  ck('一般景點 → 景點', cat('清水寺') === '景點');
  ck('拉麵 → 餐飲', cat('一蘭拉麵') === '餐飲');
  ck('飯店 → 住宿', cat('京都車站前飯店') === '住宿');
  ck('車站 → 交通', cat('京都站') === '交通' && cat('關西機場') === '交通');
  ck('藥妝店 → 購物', cat('松本清藥妝') === '購物');
  ck('說明裡提到「站」不會被當成交通', cat('伏見稻荷大社', '從稻荷站下車') === '景點');
  ck('標籤優先於關鍵字', cat('一蘭拉麵', '#景點') === '景點' && cat('清水寺', '拍照 #餐飲') === '餐飲' && cat('某處', '#其他') === '其他');
  ck('標籤不會顯示在說明裡', J.stripTags('很好吃 #餐飲') === '很好吃' && J.stripTags('#景點') === '');
  const cc = J.categoryCounts([{ place_name: '清水寺' }, { place_name: '三年坂' }, { place_name: '拉麵' }]);
  ck('分類計數', cc.length === 2 && cc.find((c) => c.key === 'sight').count === 2);

  // 2. 今日行程
  const stops = [
    { place_name: 'A', start_time: '09:00', end_time: '10:30' },
    { place_name: 'B', start_time: '12:00', end_time: '', stay_duration: 60 },
    { place_name: 'C', start_time: '15:00', end_time: '' },
  ];
  const at = (hhmm) => J.nowStatus(stops, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));
  ck('第一站前：before，下一站 A', at('08:00').state === 'before' && at('08:00').next.place_name === 'A' && at('08:00').minutesToNext === 60);
  ck('A 進行中：現在 A、下一站 B', at('09:30').state === 'current' && at('09:30').current.place_name === 'A' && at('09:30').next.place_name === 'B');
  ck('A 結束後到 B 之間：between', at('11:00').state === 'between' && at('11:00').next.place_name === 'B');
  ck('用停留時間推算 B 的結束（12:00+60）', at('12:30').current.place_name === 'B' && at('12:30').until === 13 * 60);
  ck('B 結束後、C 之前：between', at('13:30').state === 'between');
  ck('最後一站沒有結束時間：持續到當天結束仍視為進行中', at('18:00').state === 'last' && at('18:00').current.place_name === 'C');
  ck('沒有行程：empty', J.nowStatus([], 600).state === 'empty');
  ck('沒有填開始時間：untimed，不亂猜', J.nowStatus([{ place_name: 'X', start_time: '' }], 600).state === 'untimed');
  ck('全部都有結束時間且已過：done', J.nowStatus([{ place_name: 'A', start_time: '09:00', end_time: '10:00' }], 700).state === 'done');

  // 3. 回顧
  const sched = [
    { date: '2026-12-05', place_name: 'A', start_time: '09:00', end_time: '10:00', stay_duration: 60, travel_minutes: 20, transport_type: 'walking' },
    { date: '2026-12-05', place_name: 'B', start_time: '11:00', end_time: '12:30', stay_duration: 90, travel_minutes: null, transport_type: 'transit' },
    { date: '2026-12-06', place_name: 'C', start_time: '08:30', end_time: '', stay_duration: null, travel_minutes: 30, transport_type: 'walking' },
  ];
  const r = J.recap(sched);
  ck('回顧：景點與有行程天數', r.stops === 3 && r.activeDays === 2);
  ck('回顧：只加總有填的數值', r.stayMinutes === 150 && r.travelMinutes === 50, r);
  ck('回顧：最滿的一天', r.busiest.date === '2026-12-05' && r.busiest.count === 2);
  ck('回顧：最早與最晚', r.earliest === '08:30' && r.latest === '12:30');
  ck('回顧：交通次數', r.transport.walking === 2 && r.transport.transit === 1);
  ck('回顧：每天起訖', r.days[0].first === 'A' && r.days[0].last === 'B');
  ck('回顧：每天都只有 1 個景點時不顯示「最滿的一天」', J.recap([sched[0], sched[2]]).busiest === null);
  ck('回顧：空資料不出錯', J.recap([]).stops === 0 && J.recap([]).earliest === null);

  // 移動時間不夠
  const P = (st, en, stay) => ({ place_name: 'P', start_time: st, end_time: en || '', stay_duration: stay === undefined ? null : stay });
  const C = (st) => ({ place_name: 'C', start_time: st });
  ck('提醒：間隔比移動時間短 → 提醒', JSON.stringify(J.tightIssue(P('09:00', '10:00'), C('10:10'), 25)) === JSON.stringify({ type: 'tight', from_name: 'P', needed: 25, gap: 10 }));
  ck('提醒：間隔剛好等於移動時間 → 不提醒', J.tightIssue(P('09:00', '10:00'), C('10:25'), 25) === null);
  ck('提醒：間隔足夠 → 不提醒', J.tightIssue(P('09:00', '10:00'), C('11:00'), 25) === null);
  ck('提醒：上一站沒有結束時間但有停留時間 → 用開始＋停留', J.tightIssue(P('09:00', '', 60), C('10:10'), 25).gap === 10);
  ck('提醒：上一站沒有結束也沒有停留 → 不判斷', J.tightIssue(P('09:00'), C('09:05'), 25) === null);
  ck('提醒：已經重疊（gap<0）不在這裡提醒', J.tightIssue(P('09:00', '10:00'), C('09:30'), 25) === null);
  ck('提醒：沒有移動時間或下一站沒填開始時間 → 不判斷', J.tightIssue(P('09:00', '10:00'), C('10:10'), null) === null && J.tightIssue(P('09:00', '10:00'), { place_name: 'C' }, 25) === null && J.tightIssue(null, C('10:10'), 25) === null);

  // 5. 天氣
  ck('中心點取有座標的景點', JSON.stringify(centroid([{ latitude: 35, longitude: 135 }, { latitude: 36, longitude: 137 }, { latitude: null, longitude: null }])) === '{"lat":35.5,"lng":136}');
  ck('中心點：沒有座標 → null；座標超出範圍被忽略', centroid([{ latitude: null }]) === null && centroid([{ latitude: 999, longitude: 0 }]) === null);
  const NOW = Date.parse('2026-12-01T03:00:00Z');
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('geocoding')) return { ok: true, json: async () => ({ results: [{ latitude: 34.6937, longitude: 135.5023 }] }) };
    return { ok: true, json: async () => ({ daily: { time: ['2026-12-02', '2026-12-03'], weather_code: [0, 61], temperature_2m_max: [15.2, 12], temperature_2m_min: [6, 'x'], precipitation_probability_max: [10, 80] } }) };
  };
  let w = await getWeather({ stops: [{ latitude: 35.0116, longitude: 135.7681 }], destination: '京都', startDate: '2026-12-02', endDate: '2026-12-05' }, { fetchImpl: fakeFetch, now: NOW });
  ck('天氣：回傳逐日資料', w.available && w.days['2026-12-02'].code === 0 && w.days['2026-12-03'].rain === 80, w);
  ck('天氣：非數值欄位變成 null，不亂填', w.days['2026-12-03'].min === null);
  ck('天氣：只送出四捨五入的座標', calls[0].includes('latitude=35.01&longitude=135.77'), calls[0]);
  ck('天氣：請求不含任何使用者資料', !/email|user|trip/i.test(calls[0]));
  const n0 = calls.length;
  await getWeather({ stops: [{ latitude: 35.0116, longitude: 135.7681 }], destination: '京都', startDate: '2026-12-02', endDate: '2026-12-05' }, { fetchImpl: fakeFetch, now: NOW + 1000 });
  ck('天氣：一小時內使用快取，不重複呼叫', calls.length === n0);
  w = await getWeather({ stops: [], destination: '大阪', startDate: '2026-12-02', endDate: '2026-12-05' }, { fetchImpl: fakeFetch, now: NOW });
  ck('天氣：沒有座標時用目的地地名查詢', w.available && calls.some((c) => c.includes('geocoding') && c.includes('name=%E5%A4%A7%E9%98%AA')));
  w = await getWeather({ stops: [{ latitude: 1, longitude: 1 }], destination: 'x', startDate: '2026-12-30', endDate: '2027-01-02' }, { fetchImpl: fakeFetch, now: NOW });
  ck('天氣：超過預報範圍 → OUT_OF_RANGE，不呼叫外部服務', !w.available && w.reason === 'OUT_OF_RANGE');
  w = await getWeather({ stops: [{ latitude: 2, longitude: 2 }], destination: 'x', startDate: '2026-11-01', endDate: '2026-11-05' }, { fetchImpl: fakeFetch, now: NOW });
  ck('天氣：旅行已結束 → OUT_OF_RANGE', w.reason === 'OUT_OF_RANGE');
  w = await getWeather({ stops: [{ latitude: 3, longitude: 3 }], destination: 'x', startDate: '2026-12-02', endDate: '2026-12-03' }, { fetchImpl: async () => { throw new Error('boom'); }, now: NOW });
  ck('天氣：外部服務失敗 → UPSTREAM，不丟例外', !w.available && w.reason === 'UPSTREAM');
  w = await getWeather({ stops: [], destination: '不存在的地方', startDate: '2026-12-02', endDate: '2026-12-03' }, { fetchImpl: async () => ({ ok: true, json: async () => ({}) }), now: NOW });
  ck('天氣：查不到地名 → NO_LOCATION', w.reason === 'NO_LOCATION');
  w = await getWeather({ stops: [{ latitude: 4, longitude: 4 }], destination: 'x', startDate: '2026-12-02', endDate: '2026-12-03' }, { fetchImpl: async () => ({ ok: false, status: 500 }), now: NOW });
  ck('天氣：HTTP 500 → UPSTREAM', w.reason === 'UPSTREAM');
  ck('天氣代碼對應', J.weatherLabel(0).label === '晴' && J.weatherLabel(65).label === '大雨' && J.weatherLabel(95).label === '雷雨' && J.weatherLabel(999).label === '天氣不明');

  console.log(`\n${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})();
