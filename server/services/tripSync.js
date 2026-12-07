const Trip = require('../models/Trip');
const { isRealDate, dateRangeError } = require('../utils/tripValidation');

// 試算表的「旅行資訊」是旅行基本資訊的正式來源；網站資料庫只是顯示用的快取。
// 每次讀到試算表資料時，把有效的欄位同步回網站。逐欄位檢查：某一欄格式不對，只略過那一欄，不影響其他欄位。
// 回傳 { changed: string[] }。無效的值（空白名稱、不存在的日期、結束早於開始…）一律不採用，網站沿用原本的值。
function planSync(trip, info) {
  const set = {};
  if (!info || typeof info !== 'object') return set;
  const str = (v) => (typeof v === 'string' ? v.trim() : '');

  const title = str(info.trip_name);
  if (title && title.length <= 80 && title !== trip.title) set.title = title;
  const destination = str(info.destination);
  if (destination && destination.length <= 80 && destination !== trip.destination) set.destination = destination;
  const description = str(info.description);
  if (typeof info.description === 'string' && description.length <= 1000 && description !== (trip.description || '')) set.description = description;

  // 日期必須成對有效，才一起採用
  const start = str(info.start_date), end = str(info.end_date);
  if (isRealDate(start) && isRealDate(end) && !dateRangeError(start, end)) {
    if (start !== trip.startDate) set.startDate = start;
    if (end !== trip.endDate) set.endDate = end;
  }
  return set;
}

async function syncTripFromSheet(trip, info) {
  const set = planSync(trip, info);
  const changed = Object.keys(set);
  if (!changed.length) return { changed };
  await Trip.updateOne({ _id: trip._id }, { $set: set });
  Object.assign(trip, set); // 讓這次請求後續的處理（天氣、回應）直接用新值
  return { changed };
}

module.exports = { syncTripFromSheet, planSync };
