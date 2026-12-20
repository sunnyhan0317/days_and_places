const Trip = require('../models/Trip');
const { sniffImage } = require('../utils/imageSniff');

const MAX_BYTES = 1.5 * 1024 * 1024; // 前端會先縮圖壓縮；這裡是後端的硬上限

// 封面圖片存在 MongoDB（旅行基本資訊的一部分，不是行程內容）。
// 讀取：任何有效成員；上傳／移除：僅 Owner。非成員由 loadMembership 回 404。
async function uploadCover(req, res, next) {
  try {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ ok: false, code: 'NO_IMAGE', message: '沒有收到圖片。' });
    if (buf.length > MAX_BYTES) return res.status(413).json({ ok: false, code: 'TOO_LARGE', message: '圖片太大，請換一張較小的圖片。' });
    const type = sniffImage(buf);
    if (!type) return res.status(415).json({ ok: false, code: 'BAD_TYPE', message: '只支援 JPG、PNG、WebP 圖片。' });

    const trip = req.trip;
    await Trip.updateOne({ _id: trip._id }, { $set: { coverImage: { data: buf, contentType: type }, coverVer: Date.now(), coverUrl: '' } });
    trip.coverVer = Date.now();
    trip.coverUrl = '';
    res.json({ ok: true, coverUrl: `/api/trips/${trip.id}/cover?v=${trip.coverVer}` });
  } catch (err) { next(err); }
}

async function getCover(req, res, next) {
  try {
    const doc = await Trip.findById(req.trip._id).select('+coverImage');
    if (!doc || !doc.coverImage || !doc.coverImage.data) return res.status(404).json({ ok: false, code: 'NOT_FOUND' });
    res.set('Content-Type', doc.coverImage.contentType);
    res.set('Cache-Control', 'private, max-age=86400'); // 網址帶 ?v=，換圖時網址會變
    res.send(doc.coverImage.data);
  } catch (err) { next(err); }
}

async function deleteCover(req, res, next) {
  try {
    const trip = req.trip;
    await Trip.updateOne({ _id: trip._id }, { $set: { coverVer: 0, coverUrl: '' }, $unset: { coverImage: 1 } });
    res.json({ ok: true, coverUrl: '' });
  } catch (err) { next(err); }
}

module.exports = { uploadCover, getCover, deleteCover, MAX_BYTES };
