const Membership = require('../models/Membership');

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const notFound = (res) => res.status(404).json({ ok: false, code: 'NOT_FOUND' });

// 驗證「目前登入者是這個旅行的有效成員」。需在 requireAuth 之後使用。
// 非成員、已撤銷、旅行不存在或已封存，一律回 404，不洩漏旅行是否存在。
async function loadMembership(req, res, next) {
  try {
    const tripId = req.params.id;
    if (!OBJECT_ID.test(tripId)) return notFound(res);

    const membership = await Membership.findOne({
      tripId,
      userId: req.user._id,
      status: 'active',
    }).populate('tripId');

    if (!membership || !membership.tripId || membership.tripId.status !== 'active') {
      return notFound(res);
    }
    req.membership = membership;
    req.trip = membership.tripId;
    next();
  } catch (err) {
    next(err);
  }
}

// 需在 loadMembership 之後使用
function requireOwner(req, res, next) {
  if (!req.membership || req.membership.role !== 'Owner') {
    return res.status(403).json({ ok: false, code: 'FORBIDDEN' });
  }
  next();
}

module.exports = { loadMembership, requireOwner };
