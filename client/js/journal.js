// 旅行手帳的共用計算：倒數、今日行程、景點分類、旅行回顧。全部是純函式，只讀取行程資料，不修改任何東西。
const DPJournal = (function () {
  const DAY_MS = 86400000;
  const dayNum = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY_MS);
  const pad = (n) => String(n).padStart(2, '0');

  function localToday(now = new Date()) {
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }
  function localMinutes(now = new Date()) { return now.getHours() * 60 + now.getMinutes(); }

  // ---------- 1. 倒數 ----------
  // phase：before 還沒出發／during 旅行中／after 已結束
  function phase(start, end, today) {
    if (!start || !end) return { phase: 'unknown' };
    const t = dayNum(today), s = dayNum(start), e = dayNum(end);
    if (t < s) return { phase: 'before', daysToStart: s - t };
    if (t > e) return { phase: 'after', daysSinceEnd: t - e };
    return { phase: 'during', dayNo: t - s + 1, totalDays: e - s + 1 };
  }
  function phaseText(p) {
    if (p.phase === 'before') return p.daysToStart === 1 ? '明天出發' : `還有 ${p.daysToStart} 天出發`;
    if (p.phase === 'during') return `旅行中・第 ${p.dayNo} 天／共 ${p.totalDays} 天`;
    if (p.phase === 'after') return p.daysSinceEnd === 0 ? '昨天剛結束' : '回憶';
    return '';
  }

  // ---------- 4. 景點分類 ----------
  // 試算表沒有「分類」欄位，所以由兩種方式決定：
  //   1) 在說明（description）裡寫 #餐飲 #景點 #住宿 #交通 #購物 #其他，以標籤為準；
  //   2) 沒有標籤時，依景點名稱與說明的關鍵字推測。推測可能不準，想修正就加標籤。
  const CATEGORIES = [
    { key: 'stay', label: '住宿', words: /飯店|旅館|旅店|民宿|酒店|青旅|hotel|hostel|inn\b|airbnb|check-?in|入住/i },
    { key: 'move', label: '交通', words: /機場|車站|高鐵|新幹線|巴士|客運|轉乘|碼頭|渡輪|租車|airport|station|搭乘|站$/i },
    { key: 'food', label: '餐飲', words: /餐|食|飯|麵|壽司|燒肉|燒烤|居酒屋|咖啡|茶|甜點|早午餐|小吃|夜市|拉麵|火鍋|牛排|cafe|coffee|bar\b|restaurant/i },
    { key: 'shop', label: '購物', words: /百貨|商場|購物|outlet|藥妝|商店街|超市|唐吉訶德|免稅|伴手禮|市場|mall|shop/i },
  ];
  const SIGHT = { key: 'sight', label: '景點' };
  const OTHER = { key: 'other', label: '其他' };
  const TAG_MAP = { 餐飲: 'food', 餐廳: 'food', 美食: 'food', 景點: 'sight', 住宿: 'stay', 交通: 'move', 購物: 'shop', 其他: 'other' };
  const TAG_RE = /#(餐飲|餐廳|美食|景點|住宿|交通|購物|其他)/;
  const ALL = [...CATEGORIES, SIGHT, OTHER];

  function categoryOf(stop) {
    const m = TAG_RE.exec(stop.description || '');
    if (m) return ALL.find((c) => c.key === TAG_MAP[m[1]]);
    const text = `${stop.place_name || ''} ${stop.description || ''}`;
    const name = stop.place_name || '';
    for (const c of CATEGORIES) {
      // 「站」只看名稱結尾，避免說明文字裡的「站」誤判
      if (c.key === 'move') { if (c.words.test(name)) return c; continue; }
      if (c.words.test(text)) return c;
    }
    return SIGHT;
  }
  const stripTags = (desc) => String(desc || '').replace(/\s*#(餐飲|餐廳|美食|景點|住宿|交通|購物|其他)/g, '').trim();
  function categoryCounts(stops) {
    const counts = {};
    stops.forEach((s) => { const c = categoryOf(s); counts[c.key] = (counts[c.key] || 0) + 1; });
    return ALL.filter((c) => counts[c.key]).map((c) => ({ key: c.key, label: c.label, count: counts[c.key] }));
  }

  // ---------- 2. 今日行程 ----------
  const toMin = (hhmm) => (/^\d{2}:\d{2}$/.test(hhmm || '') ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) : null);
  const fmtMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  // stops 已依時間排序。回傳目前所處的狀態，所有時間只依試算表已填寫的欄位計算
  function nowStatus(stops, nowMin) {
    if (!stops.length) return { state: 'empty' };
    const timed = stops.map((s) => ({ s, st: toMin(s.start_time) })).filter((x) => x.st !== null);
    if (!timed.length) return { state: 'untimed', count: stops.length };
    const endOf = (x) => {
      const e = toMin(x.s.end_time);
      if (e !== null && e > x.st) return e;
      if (typeof x.s.stay_duration === 'number') return x.st + x.s.stay_duration;
      return null; // 沒有結束時間：視為到下一站開始
    };
    let current = null;
    for (let i = 0; i < timed.length; i += 1) {
      const x = timed[i];
      if (x.st > nowMin) break;
      const e = endOf(x);
      const nextStart = timed[i + 1] ? timed[i + 1].st : null;
      const until = e !== null ? e : nextStart;
      if (until === null || nowMin < until) current = { stop: x.s, until: e };
    }
    const next = timed.find((x) => x.st > nowMin);
    if (current && !next) return { state: 'last', current: current.stop, until: current.until };
    if (current) return { state: 'current', current: current.stop, until: current.until, next: next.s, minutesToNext: next.st - nowMin, nextAt: next.st };
    if (next) {
      const first = timed[0] === next;
      return { state: first ? 'before' : 'between', next: next.s, minutesToNext: next.st - nowMin, nextAt: next.st };
    }
    return { state: 'done' };
  }

  // ---------- 移動時間不夠的提醒（用 Google 地圖估算的時間，不是使用者填的）----------
  // 上一站的結束時間 = 結束時間，或「開始＋停留」；兩者都沒有就不判斷。有重疊的情況由試算表端另外提醒，這裡不重複。
  function endMinutes(s) {
    const st = toMin(s.start_time);
    if (st === null) return null;
    const e = toMin(s.end_time);
    if (e !== null && e > st) return e;
    if (typeof s.stay_duration === 'number' && s.stay_duration > 0) return st + s.stay_duration;
    return null;
  }
  function tightIssue(prev, cur, travelMinutes) {
    if (!prev || typeof travelMinutes !== 'number' || travelMinutes <= 0) return null;
    const prevEnd = endMinutes(prev);
    const curStart = toMin(cur.start_time);
    if (prevEnd === null || curStart === null) return null;
    const gap = curStart - prevEnd;
    if (gap < 0 || gap >= travelMinutes) return null; // 重疊（gap<0）不在這裡處理；時間足夠就不提醒
    return { type: 'tight', from_name: prev.place_name, needed: travelMinutes, gap };
  }

  // ---------- 3. 旅行回顧 ----------
  const sum = (stops, f) => stops.reduce((a, s) => (typeof s[f] === 'number' ? a + s[f] : a), 0);
  function recap(schedule) {
    const byDate = {};
    schedule.forEach((s) => { (byDate[s.date] = byDate[s.date] || []).push(s); });
    const dates = Object.keys(byDate).sort();
    const days = dates.map((d) => {
      const stops = byDate[d];
      return { date: d, count: stops.length, first: stops[0].place_name, last: stops[stops.length - 1].place_name };
    });
    const busiest = days.reduce((b, d) => (!b || d.count > b.count ? d : b), null);
    const starts = schedule.map((s) => toMin(s.start_time)).filter((x) => x !== null);
    const ends = schedule.map((s) => toMin(s.end_time)).filter((x) => x !== null);
    const transport = {};
    schedule.forEach((s) => { if (s.transport_type) transport[s.transport_type] = (transport[s.transport_type] || 0) + 1; });
    return {
      stops: schedule.length,
      activeDays: dates.length,
      stayMinutes: sum(schedule, 'stay_duration'),
      travelMinutes: sum(schedule, 'travel_minutes'), // 由網站向 Google 地圖估算後放進來（不是使用者填的）
      busiest: busiest && busiest.count > 1 ? busiest : null,
      earliest: starts.length ? fmtMin(Math.min(...starts)) : null,
      latest: ends.length ? fmtMin(Math.max(...ends)) : null,
      transport,
      categories: categoryCounts(schedule),
      days,
    };
  }

  // ---------- 5. 天氣代碼（WMO，Open-Meteo 使用） ----------
  function weatherLabel(code) {
    if (code === 0) return { label: '晴', symbol: '☀' };
    if (code === 1) return { label: '大致晴朗', symbol: '☀' };
    if (code === 2) return { label: '局部多雲', symbol: '⛅' };
    if (code === 3) return { label: '陰', symbol: '☁' };
    if (code === 45 || code === 48) return { label: '霧', symbol: '〰' };
    if (code >= 51 && code <= 57) return { label: '毛毛雨', symbol: '☂' };
    if (code >= 61 && code <= 67) return { label: code >= 65 ? '大雨' : '雨', symbol: '☂' };
    if (code >= 71 && code <= 77) return { label: '雪', symbol: '❄' };
    if (code >= 80 && code <= 82) return { label: '陣雨', symbol: '☂' };
    if (code === 85 || code === 86) return { label: '陣雪', symbol: '❄' };
    if (code >= 95 && code <= 99) return { label: '雷雨', symbol: '⚡' };
    return { label: '天氣不明', symbol: '·' };
  }

  return { localToday, localMinutes, phase, phaseText, categoryOf, stripTags, categoryCounts, nowStatus, recap, weatherLabel, fmtMin, endMinutes, tightIssue };
})();
if (typeof module !== 'undefined') module.exports = DPJournal;
