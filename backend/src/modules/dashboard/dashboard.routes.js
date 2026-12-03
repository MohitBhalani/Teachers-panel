const router = require('express').Router();
const { protect } = require('../../middlewares/auth');
const { ok, asyncHandler } = require('../../utils/response');
const Admin = require('../../models/Admin');
const Board = require('../../models/Board');
const Standard = require('../../models/Standard');
const Subject = require('../../models/Subject');
const Chapter = require('../../models/Chapter');
const Question = require('../../models/Question');
const Order = require('../../models/Order');

router.get(
  '/',
  protect,
  asyncHandler(async (req, res) => {
    const isAdmin = req.user.role === 'SUPER_ADMIN';
    const [teachers, boards, standards, subjects, chapters, questions, myQuestions, types, refundPending] = await Promise.all([
      isAdmin ? Admin.countDocuments({ role: 'TEACHER' }) : null,
      Board.countDocuments(),
      Standard.countDocuments(),
      Subject.countDocuments(),
      Chapter.countDocuments(),
      Question.countDocuments(),
      Question.countDocuments({ createdBy: req.user._id }),
      Question.aggregate([{ $group: { _id: '$type', n: { $sum: 1 } } }]),
      req.user.perms.has('orders.view') ? Order.countDocuments({ status: 'PAID_UNFULFILLED' }) : null, // only for users who may see orders
    ]);
    const byType = Object.fromEntries(types.map((t) => [t._id, t.n]));
    return ok(res, { teachers, boards, standards, subjects, chapters, questions, myQuestions, byType, refundPending });
  })
);

module.exports = router;
