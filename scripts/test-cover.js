// 封面圖片上傳（server 端）測試。不連網、不連資料庫。執行：node scripts/test-cover.js
const Module = require('module');
let pass = 0, fail = 0;
const ck = (n, c, x) => { c ? pass++ : fail++; console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${!c && x !== undefined ? ' → ' + JSON.stringify(x) : ''}`); };

const updates = [];
let stored = null;
const TripStub = {
  updateOne: async (q, u) => { updates.push(u); },
  findById: (id) => ({ select: async () => stored }),
};
const orig = Module._load;
Module._load = function (request, parent, isMain) { if (request === '../models/Trip') return TripStub; return orig.apply(this, arguments); };
const { uploadCover, getCover, deleteCover, MAX_BYTES } = require('../server/controllers/coverController');
const { sniffImage } = require('../server/utils/imageSniff');

const mkRes = () => { const r = { code: 200, body: null, headers: {}, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; }, set(k, v) { r.headers[k] = v; return r; }, send(b) { r.body = b; return r; } }; return r; };
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50, 2)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20)]);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const html = Buffer.from('<html><body>hi</body></html>  padding');

(async () => {
  ck('辨識 JPEG / PNG / WebP', sniffImage(jpeg) === 'image/jpeg' && sniffImage(png) === 'image/png' && sniffImage(webp) === 'image/webp');
  ck('SVG、HTML、空內容不接受', sniffImage(svg) === null && sniffImage(html) === null && sniffImage(Buffer.alloc(0)) === null && sniffImage('abc') === null);

  const mkTrip = () => ({ _id: 'T1', id: 'T1', coverUrl: 'https://old.example/x.jpg', coverVer: 0 });
  let t = mkTrip(); let res = mkRes();
  await uploadCover({ trip: t, body: jpeg }, res, (e) => { throw e; });
  ck('上傳 JPEG：成功，回傳帶版本號的網址', res.code === 200 && /^\/api\/trips\/T1\/cover\?v=\d+$/.test(res.body.coverUrl), res.body);
  ck('上傳後寫入圖片與型別、清掉舊的外部網址', updates[0].$set.coverImage.contentType === 'image/jpeg' && updates[0].$set.coverUrl === '' && updates[0].$set.coverVer > 0 && t.coverUrl === '');

  res = mkRes(); await uploadCover({ trip: mkTrip(), body: svg }, res, () => {});
  ck('上傳 SVG：415 拒絕', res.code === 415 && res.body.code === 'BAD_TYPE');
  res = mkRes(); await uploadCover({ trip: mkTrip(), body: html }, res, () => {});
  ck('改副檔名的 HTML：415 拒絕', res.code === 415);
  res = mkRes(); await uploadCover({ trip: mkTrip(), body: Buffer.concat([jpeg, Buffer.alloc(MAX_BYTES)]) }, res, () => {});
  ck('超過大小上限：413', res.code === 413 && res.body.code === 'TOO_LARGE');
  res = mkRes(); await uploadCover({ trip: mkTrip(), body: {} }, res, () => {});
  ck('沒有內容：400', res.code === 400);

  stored = { coverImage: { data: png, contentType: 'image/png' } };
  res = mkRes(); await getCover({ trip: mkTrip() }, res, () => {});
  ck('讀取：回傳圖片與正確的 Content-Type，快取只限私人', res.code === 200 && res.headers['Content-Type'] === 'image/png' && /private/.test(res.headers['Cache-Control']) && res.body === png);
  stored = {};
  res = mkRes(); await getCover({ trip: mkTrip() }, res, () => {});
  ck('沒有封面：404', res.code === 404);

  updates.length = 0; res = mkRes(); await deleteCover({ trip: mkTrip() }, res, () => {});
  ck('移除封面：清掉圖片、版本與網址', res.body.ok && updates[0].$unset.coverImage === 1 && updates[0].$set.coverVer === 0 && updates[0].$set.coverUrl === '');

  // 路由權限：上傳與移除只有 Owner，讀取是成員；非成員 404（由 loadMembership）
  const routes = require('fs').readFileSync(require('path').join(__dirname, '../server/routes/trips.js'), 'utf8');
  ck('路由：PUT/DELETE 需要 Owner，GET 需要成員', /router\.put\('\/:id\/cover', loadMembership, requireOwner/.test(routes) && /router\.delete\('\/:id\/cover', loadMembership, requireOwner/.test(routes) && /router\.get\('\/:id\/cover', loadMembership, getCover/.test(routes));
  console.log(`\n${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})();
