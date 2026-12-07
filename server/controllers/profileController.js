const { validateName, validateAvatarDataUrl } = require('../utils/profile');
const { getCurrentWeather, geocodeCity } = require('../services/weather');

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, avatar: u.avatar, avatarCustom: !!u.avatarCustom, hasGoogleAvatar: !!u.googleAvatar });

// PATCH /api/users/me：修改自己的名稱與頭像。
// 只能改自己：對象一律是 req.user，沒有任何可指定的使用者 ID。
// body: { name?: string, avatar?: dataURL | null }；avatar 為 null 表示改回 Google 頭像
async function updateMe(req, res, next) {
  try {
    const body = req.body || {};
    const u = req.user;
    const bad = (code, message) => res.status(400).json({ ok: false, code, message });
    if (body.name === undefined && body.avatar === undefined) return bad('NOTHING_TO_UPDATE', '沒有要更新的內容。');

    // 先全部驗證，都通過才寫入，避免只改到一半
    let name; let avatar; let custom;
    if (body.name !== undefined) {
      const r = validateName(body.name);
      if (!r.ok) return bad(r.code, '名稱需為 1–30 個字，且不能包含 < 或 > 等符號。');
      name = r.value;
    }
    if (body.avatar !== undefined) {
      if (body.avatar === null) { avatar = u.googleAvatar || ''; custom = false; } else {
        const r = validateAvatarDataUrl(body.avatar);
        if (!r.ok) return bad(r.code, r.code === 'AVATAR_TOO_LARGE' ? '圖片太大，請換一張。' : '圖片格式不支援，請使用 JPG、PNG 或 WebP。');
        avatar = r.value; custom = true;
      }
    }
    if (name !== undefined) u.name = name;
    if (avatar !== undefined) { u.avatar = avatar; u.avatarCustom = custom; }
    await u.save();
    return res.json({ ok: true, user: publicUser(u) });
  } catch (err) { return next(err); }
}

// GET /api/users/me/weather?lat=&lng=
async function weatherHere(req, res, next, deps = {}) {
  try {
    const { lat, lng, city } = req.query || {};
    if (typeof city === 'string' && city.trim()) {
      const g = await (deps.geocodeCity || geocodeCity)(city);
      if (!g.ok) return res.json({ ok: true, available: false, reason: g.reason });
      const w = await (deps.getCurrentWeather || getCurrentWeather)({ lat: g.lat, lng: g.lng });
      return res.json({ ok: true, ...w, place: g.name });
    }
    const bad = () => res.status(400).json({ ok: false, code: 'BAD_LOCATION', message: '位置資料不正確。' });
    if (lat === undefined || lng === undefined || lat === '' || lng === '') return bad();
    const w = await (deps.getCurrentWeather || getCurrentWeather)({ lat: Number(lat), lng: Number(lng) });
    if (w.reason === 'BAD_LOCATION') return bad();
    return res.json({ ok: true, ...w });
  } catch (err) { return next(err); }
}

module.exports = { updateMe, weatherHere, publicUser };
