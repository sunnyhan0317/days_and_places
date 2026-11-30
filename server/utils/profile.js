// 個人資料驗證（純函式，方便測試）。
// 頭像由前端縮成 160×160 的小圖後以 data URL 上傳，存在使用者資料裡，不另開檔案儲存。
const NAME_MAX = 30;
const AVATAR_MAX_BYTES = 40 * 1024;

const MAGIC = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP',
};

// 回傳 { ok, value } 或 { ok:false, code }
function validateName(input) {
  if (typeof input !== 'string') return { ok: false, code: 'NAME_INVALID' };
  const v = input.replace(/\s+/g, ' ').trim();
  // eslint-disable-next-line no-control-regex
  if (!v || [...v].length > NAME_MAX || /[\u0000-\u001f\u007f<>]/.test(v)) return { ok: false, code: 'NAME_INVALID' };
  return { ok: true, value: v };
}

function validateAvatarDataUrl(input) {
  if (typeof input !== 'string') return { ok: false, code: 'AVATAR_INVALID' };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(input);
  if (!m) return { ok: false, code: 'AVATAR_INVALID' };
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > AVATAR_MAX_BYTES) return { ok: false, code: 'AVATAR_TOO_LARGE' };
  if (bytes.length < 12 || !MAGIC[m[1]](bytes)) return { ok: false, code: 'AVATAR_INVALID' }; // 檔頭與宣告的格式不符
  return { ok: true, value: input };
}

module.exports = { validateName, validateAvatarDataUrl, NAME_MAX, AVATAR_MAX_BYTES };
