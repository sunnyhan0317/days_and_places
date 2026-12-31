const express = require('express');
const env = require('../config/env');
const { requireAuth } = require('../middleware/requireAuth');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
const limiter = rateLimit({ name: 'amap-service', windowMs: 60 * 1000, max: 120 });

// 高德 JS API 2.0 的「安全密鑰」代理：瀏覽器把需要簽署的請求送到這裡，由伺服器補上 jscode 再轉給高德，
// 這樣「安全密鑰」永遠不會出現在前端。只放行高德的 REST 路徑（/v3、/v4、/v5），只接受 GET，且必須已登入。
// 參考高德官方做法：以 serviceHost 指向自己的代理，由代理加上 jscode。
const PATH_OK = /^\/v[345]\/[a-z0-9_]+(?:\/[a-z0-9_]+)*$/i;
const UPSTREAM = 'https://restapi.amap.com';

async function proxy(req, res, next, deps = {}) {
  try {
    const secret = deps.secret !== undefined ? deps.secret : env.amapJsSecurityCode;
    if (!secret) return res.status(503).json({ ok: false, code: 'AMAP_NOT_CONFIGURED' });
    const path = req.path || '';
    if (!PATH_OK.test(path)) return res.status(404).json({ ok: false, code: 'NOT_FOUND' });

    const qs = new URLSearchParams();
    let cb = false;
    Object.entries(req.query || {}).forEach(([k, v]) => {
      if (k === 'jscode' || Array.isArray(v) || typeof v !== 'string') return; // 不接受前端自帶的 jscode
      if (k === 'callback') { if (!/^[A-Za-z0-9_.$]{1,64}$/.test(v)) return; cb = true; } // callback 只接受單純的函式名稱
      qs.append(k, v);
    });
    qs.set('jscode', secret);
    const f = deps.fetchImpl || globalThis.fetch;
    const up = await f(`${UPSTREAM}${path}?${qs.toString()}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined });
    const text = await up.text();
    // 高德 JS API 會用 <script> 以 JSONP 呼叫（帶 callback）：這時必須回 JavaScript 型別，瀏覽器才肯執行
    res.status(up.ok ? 200 : 502).type(cb ? 'application/javascript' : 'application/json').send(text);
  } catch (err) {
    res.status(502).json({ ok: false, code: 'UPSTREAM' });
  }
}

router.get('/*', requireAuth, limiter, (req, res, next) => proxy(req, res, next));

module.exports = router;
module.exports.proxy = proxy;
module.exports.PATH_OK = PATH_OK;
