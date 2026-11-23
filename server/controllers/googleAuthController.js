const crypto = require('crypto');
const env = require('../config/env');
const Trip = require('../models/Trip');
const Membership = require('../models/Membership');
const DataSource = require('../models/DataSource');
const ActivityLog = require('../models/ActivityLog');
const { assertCryptoReady } = require('../utils/crypto');
const google = require('../services/googleDrive');

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

// GET /api/google/connect?tripId=...：Owner 授權網站建立並管理其試算表
async function connect(req, res, next) {
  try {
    assertCryptoReady();

    let tripId = '';
    if (typeof req.query.tripId === 'string' && req.query.tripId) {
      if (!OBJECT_ID.test(req.query.tripId)) return res.redirect('/dashboard.html');
      const owner = await Membership.findOne({ tripId: req.query.tripId, userId: req.user._id, role: 'Owner', status: 'active' });
      if (!owner) return res.redirect('/dashboard.html');
      tripId = req.query.tripId;
    }

    const { url, state, codeVerifier } = await google.buildConnectRequest(req.user.email);
    req.session.gOauth = { state, codeVerifier, tripId };
    req.session.save((err) => (err ? next(err) : res.redirect(url)));
  } catch (err) {
    if (err.code === 'NOT_CONFIGURED') return res.status(503).send('伺服器尚未設定 TOKEN_ENC_KEY，請參考 .env.example');
    next(err);
  }
}

// GET /api/google/callback
async function callback(req, res) {
  const pending = req.session && req.session.gOauth;
  if (req.session) delete req.session.gOauth; // state 只能使用一次
  const tripId = pending && pending.tripId;
  const back = (result) =>
    res.redirect(tripId ? `/trip.html?id=${tripId}&gauth=${result}` : `/dashboard.html?gauth=${result}`);

  const { code, state, error } = req.query;
  if (error) return back('denied');
  if (!pending || typeof code !== 'string' || typeof state !== 'string' || !safeEqual(state, pending.state)) {
    return back('state');
  }

  try {
    const result = await google.exchangeConnectCode(code, pending.codeVerifier);

    // 使用者可以在同意畫面取消勾選權限，必須確認 drive.file 確實被授予
    if (!result.scopes.includes(google.DRIVE_FILE_SCOPE)) return back('scope');
    // 授權的 Google 帳號必須與登入的帳號相同
    if (result.sub !== req.user.googleSub) return back('account');
    if (!result.refreshToken) return back('google');

    await google.saveCredential(req.user._id, result.refreshToken, result.scopes);

    const owned = await Trip.find({ ownerId: req.user._id }).select('_id');
    await DataSource.updateMany({ tripId: { $in: owned.map((t) => t._id) } }, { $set: { ownerAuthStatus: 'ok' } });
    await ActivityLog.create({ tripId: tripId || undefined, actorId: req.user._id, action: 'google.connect' });

    return back('ok');
  } catch (err) {
    console.error('[google] 授權失敗：', err.message);
    return back(err.code === 'NOT_CONFIGURED' ? 'server' : 'google');
  }
}

// POST /api/google/disconnect：撤銷授權
async function disconnect(req, res, next) {
  try {
    await google.revokeAndForget(req.user._id);
    const owned = await Trip.find({ ownerId: req.user._id }).select('_id');
    await DataSource.updateMany({ tripId: { $in: owned.map((t) => t._id) } }, { $set: { ownerAuthStatus: 'revoked' } });
    await ActivityLog.create({ actorId: req.user._id, action: 'google.disconnect' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// GET /api/google/picker-config：提供瀏覽器端 Google Picker 所需的公開設定
// 這三個值本來就會出現在瀏覽器（用戶端 ID、受網域限制的 API Key、專案編號），不含任何密鑰
function pickerConfig(req, res) {
  if (!env.pickerApiKey || !env.google.projectNumber) {
    return res.status(503).json({ ok: false, code: 'NOT_CONFIGURED', message: '伺服器尚未設定 PICKER_API_KEY' });
  }
  res.json({
    ok: true,
    clientId: env.google.clientId,
    apiKey: env.pickerApiKey,
    appId: env.google.projectNumber,
    email: req.user.email,
  });
}

module.exports = { connect, callback, disconnect, pickerConfig };
