// 旅行基本資訊（名稱、目的地、日期、介紹、封面）的檢查規則。
// 建立旅行、網頁端修改旅行資訊、從試算表同步回網站，都用同一份規則。
const MAX_TRIP_DAYS = 366;

function isRealDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const dayCount = (start, end) => (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000 + 1;

// 日期組合是否合理：回傳 null 或錯誤訊息
function dateRangeError(start, end) {
  const days = dayCount(start, end);
  if (days < 1) return '結束日期不可早於開始日期';
  if (days > MAX_TRIP_DAYS) return `旅行天數不可超過 ${MAX_TRIP_DAYS} 天`;
  return null;
}

function validateTripBasics(body) {
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const value = {
    title: str(body.title),
    destination: str(body.destination),
    startDate: str(body.startDate),
    endDate: str(body.endDate),
    description: str(body.description),
    coverUrl: str(body.coverUrl),
    mapProvider: str(body.mapProvider),
  };
  const errors = {};

  if (!value.title || value.title.length > 80) errors.title = '請填寫旅行名稱（80 字以內）';
  if (!value.destination || value.destination.length > 80) errors.destination = '請填寫目的地（80 字以內）';
  if (value.description.length > 1000) errors.description = '旅行介紹最多 1000 字';

  if (!isRealDate(value.startDate)) errors.startDate = '請選擇有效的開始日期';
  if (!isRealDate(value.endDate)) errors.endDate = '請選擇有效的結束日期';
  if (!errors.startDate && !errors.endDate) {
    const e = dateRangeError(value.startDate, value.endDate);
    if (e) errors.endDate = e;
  }

  if (value.mapProvider && !['google', 'amap'].includes(value.mapProvider)) errors.mapProvider = '地圖服務只能選 Google 或高德';
  if (value.coverUrl) {
    let ok = false;
    try { ok = new URL(value.coverUrl).protocol === 'https:' && value.coverUrl.length <= 500; } catch (e) { /* 無效網址 */ }
    if (!ok) errors.coverUrl = '封面圖片請使用 https 開頭的網址';
  }
  return { value, errors };
}

function validateTripInput(body) {
  const { value, errors } = validateTripBasics(body);
  // 建立旅行時不再選擇 Google Sheets 方式（建立好之後才在旅行頁選）；欄位只是為了相容舊資料，固定為 'new'
  value.sheetMode = 'new';
  delete value.mapProvider; // 建立時一律用預設（Google），建立後由擁有者在旅行設定改
  return { value, errors };
}

module.exports = { isRealDate, dateRangeError, validateTripBasics, validateTripInput, MAX_TRIP_DAYS };
