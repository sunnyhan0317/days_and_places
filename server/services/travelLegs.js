// 景點之間「要查哪些路段」的純函式（Google 與高德共用，不依賴任何設定或網路）
const MODES = new Set(['WALKING', 'DRIVING', 'TRANSIT', 'BICYCLING']);

const validCoord = (lat, lng) => typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
  && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const legKey = (from, to, mode) => `${from.lat},${from.lng}>${to.lat},${to.lng}:${mode}`;

// 純函式：由已排序的行程組出要查的路段。schedule 的順序＝日期、開始時間、排序（Apps Script 已排好）
function buildLegs(schedule) {
  const legs = [];
  const lastOfDay = {};
  (schedule || []).forEach((s) => {
    const prev = lastOfDay[s.date];
    lastOfDay[s.date] = s;
    if (!prev) return;
    if (!MODES.has(s.transport_type)) return;
    if (!validCoord(prev.latitude, prev.longitude) || !validCoord(s.latitude, s.longitude)) return;
    legs.push({
      key: s.schedule_id,
      from: { lat: r4(prev.latitude), lng: r4(prev.longitude) },
      to: { lat: r4(s.latitude), lng: r4(s.longitude) },
      mode: s.transport_type,
    });
  });
  return legs;
}

// 沒有任何可查的路段時，說明是缺什麼（只算每天第二站起的地點，因為移動時間是「前往這個地點」）
function whyNoLegs(schedule) {
  const lastOfDay = {};
  let nonFirst = 0, withTransport = 0, withBoth = 0;
  (schedule || []).forEach((s) => {
    const prev = lastOfDay[s.date];
    lastOfDay[s.date] = s;
    if (!prev) return;
    nonFirst += 1;
    if (!MODES.has(s.transport_type)) return;
    withTransport += 1;
    if (validCoord(prev.latitude, prev.longitude) && validCoord(s.latitude, s.longitude)) withBoth += 1;
  });
  if (nonFirst === 0 || withBoth > 0) return undefined;
  return withTransport === 0 ? 'NO_TRANSPORT' : 'NO_COORDS';
}

module.exports = { MODES, validCoord, r4, legKey, buildLegs, whyNoLegs };
