const Membership = require('../models/Membership');

// GET /api/trips/:id/members（所有有效成員可看）
// 只回傳名稱、頭像、角色。Email 與使用者 ID 不對外提供（Email 僅 Owner 在成員管理頁可見，Phase 6）
async function listMembers(req, res, next) {
  try {
    const rank = { Owner: 0, Editor: 1, Viewer: 2 };
    const rows = await Membership.find({ tripId: req.trip._id, status: 'active' })
      .populate('userId', 'name avatar')
      .sort({ joinedAt: 1 });

    const members = rows
      .filter((m) => m.userId)
      .map((m) => ({ name: m.userId.name, avatar: m.userId.avatar || '', role: m.role }))
      .sort((a, b) => rank[a.role] - rank[b.role]);

    res.json({ ok: true, members });
  } catch (err) {
    next(err);
  }
}

module.exports = { listMembers };
