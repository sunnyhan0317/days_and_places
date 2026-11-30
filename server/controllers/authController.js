const crypto = require('crypto');
const User = require('../models/User');
const { buildAuthRequest, verifyAuthCode } = require('../services/googleOAuth');
const { SESSION_COOKIE } = require('../config/session');

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

const loginError = (res, code) => res.redirect(`/login.html?error=${code}`);

// GET /api/auth/google：導向 Google 登入
async function startGoogleLogin(req, res, next) {
  try {
    const { url, state, codeVerifier } = await buildAuthRequest();
    req.session.oauth = { state, codeVerifier };
    req.session.save((err) => (err ? next(err) : res.redirect(url)));
  } catch (err) {
    next(err);
  }
}

// GET /api/auth/google/callback：Google 導回
async function googleCallback(req, res) {
  const { code, state, error } = req.query;
  const pending = req.session && req.session.oauth;
  if (req.session) delete req.session.oauth; // state 只能使用一次

  if (error) return loginError(res, 'denied');
  if (!pending || typeof code !== 'string' || typeof state !== 'string' || !safeEqual(state, pending.state)) {
    return loginError(res, 'state');
  }

  try {
    const profile = await verifyAuthCode(code, pending.codeVerifier);
    if (!profile.sub || !profile.email || profile.email_verified !== true) {
      return loginError(res, 'unverified');
    }

    // 以 googleSub 判斷使用者是否存在：不存在則建立，存在則更新信箱與頭像
    // 名稱只在建立時採用 Google 名稱，之後保留給帳號設定頁修改
    const user = await User.findOneAndUpdate(
      { googleSub: profile.sub },
      {
        $set: { email: profile.email, googleAvatar: profile.picture || '', lastLoginAt: new Date() },
        $setOnInsert: { name: profile.name || profile.email.split('@')[0], avatar: profile.picture || '' },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    // 使用者自己上傳過頭像就不覆蓋；否則跟著 Google 最新的頭像
    if (!user.avatarCustom && user.avatar !== (profile.picture || '')) {
      user.avatar = profile.picture || '';
      await user.save();
    }

    // 登入成功後重新產生 Session ID，防止 Session Fixation
    req.session.regenerate((err) => {
      if (err) return loginError(res, 'server');
      req.session.userId = user.id;
      req.session.save((err2) => (err2 ? loginError(res, 'server') : res.redirect('/dashboard.html')));
    });
  } catch (err) {
    console.error('[auth] Google 登入失敗：', err.message);
    return loginError(res, 'google');
  }
}

// POST /api/auth/logout
function logout(req, res) {
  req.session.destroy(() => {
    res.clearCookie(SESSION_COOKIE);
    res.json({ ok: true });
  });
}

module.exports = { startGoogleLogin, googleCallback, logout };
