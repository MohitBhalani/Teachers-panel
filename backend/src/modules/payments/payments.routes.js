// Panel (Super Admin): Orders, Transactions (Razorpay data), summary, CSV export, refund mark
const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { protect, requirePermission, requireAnyPermission } = require('../../middlewares/auth');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const Order = require('../../models/Order');
const Transaction = require('../../models/Transaction');
const Subscription = require('../../models/Subscription');
const AppUser = require('../../models/AppUser');
const { istParts, istInstant, IST_OFFSET_MS } = require('../subscription/pricing.service');

const objectId = Joi.string().hex().length(24);
const idSchema = Joi.object({ id: objectId.required() });
const day = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).messages({ 'string.pattern.base': 'Date must be in YYYY-MM-DD format' });
const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const baseList = {
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
  search: Joi.string().trim().allow('').max(100),
  from: day,
  to: day,
};
const orderListSchema = Joi.object({ ...baseList, status: Joi.string().valid('CREATED', 'PAID', 'PAID_UNFULFILLED', 'REFUNDED') });
const txListSchema = Joi.object({ ...baseList, status: Joi.string().valid('CAPTURED', 'FAILED'), method: Joi.string().trim().max(30) });

// Guard only these paths (the rest of /api/panel is not touched). Each route checks its own permission.
router.use(['/orders', '/transactions', '/payments'], protect);

// ---------- helpers ----------
// 'YYYY-MM-DD' (IST) -> instant. Invalid date (e.g. 2026-02-31) -> 400
function parseDay(str, endOfDay) {
  const [y, m, d] = str.split('-').map(Number);
  const inst = endOfDay ? istInstant(y, m, d, 23, 59, 59, 999) : istInstant(y, m, d, 0, 0, 0, 0);
  const p = istParts(inst);
  if (p.y !== y || p.m !== m || p.d !== d) throw new ApiError(400, `Invalid date: ${str}`);
  return inst;
}

function dateRange(q) {
  if (!q.from && !q.to) return null;
  const r = {};
  if (q.from) r.$gte = parseDay(q.from, false);
  if (q.to) r.$lte = parseDay(q.to, true);
  if (r.$gte && r.$lte && r.$gte > r.$lte) throw new ApiError(400, 'From date cannot be after To date');
  return r;
}

const userIdsMatching = async (rx) =>
  (await AppUser.find({ $or: [{ mobile: rx }, { name: rx }] }).select('_id').limit(500).lean()).map((u) => u._id);

async function orderFilter(q) {
  const f = {};
  if (q.status) f.status = q.status;
  const range = dateRange(q);
  if (range) f.createdAt = range;
  if (q.search) {
    const rx = new RegExp(escapeRx(q.search), 'i');
    f.$or = [{ gatewayOrderId: rx }, { receipt: rx }, { planName: rx }, { profileName: rx }, { subjectName: rx }, { standardName: rx }, { user: { $in: await userIdsMatching(rx) } }];
  }
  return f;
}

async function txFilter(q) {
  const f = {};
  if (q.status) f.status = q.status;
  if (q.method) f.method = q.method.toLowerCase();
  const range = dateRange(q);
  if (range) f.createdAt = range;
  if (q.search) {
    const rx = new RegExp(escapeRx(q.search), 'i');
    f.$or = [{ gatewayPaymentId: rx }, { gatewayOrderId: rx }, { email: rx }, { contact: rx }, { user: { $in: await userIdsMatching(rx) } }];
  }
  return f;
}

const userView = (u) => (u ? { id: u._id, name: u.name, mobile: u.mobile, role: u.role } : null);

function orderView(o, txs = []) {
  const paidTx = txs.find((t) => t.status === 'CAPTURED') || txs[0];
  return {
    _id: o._id,
    user: userView(o.user),
    planName: o.planName,
    child: o.profileName || null, // the child the subject was bought for (old orders: null)
    subject: o.subjectName || o.planName,
    standard: o.standardName || null,
    medium: o.mediumName || null,
    board: o.boardName || null,
    monthsCharged: o.monthsCharged,
    yearlyPrice: o.yearlyPricePaise / 100,
    amount: o.amountPaise / 100,
    amountPaise: o.amountPaise,
    currency: o.currency,
    cycleEnd: o.cycleEnd,
    gateway: o.gateway,
    gatewayOrderId: o.gatewayOrderId,
    receipt: o.receipt,
    status: o.status,
    note: o.note,
    refundedAt: o.refundedAt,
    refundNote: o.refundNote,
    createdAt: o.createdAt,
    paidAt: o.paidAt,
    // Razorpay user data (payment thi)
    payment: paidTx ? { paymentId: paidTx.gatewayPaymentId, method: paidTx.method, email: paidTx.email, contact: paidTx.contact, status: paidTx.status } : null,
    attempts: txs.length,
  };
}

function txView(t, withRaw = false) {
  return {
    _id: t._id,
    gatewayPaymentId: t.gatewayPaymentId,
    gatewayOrderId: t.gatewayOrderId,
    gateway: t.gateway,
    order: t.order && t.order._id ? { id: t.order._id, status: t.order.status, planName: t.order.planName, child: t.order.profileName || null, subject: t.order.subjectName || t.order.planName, standard: t.order.standardName || null, medium: t.order.mediumName || null } : t.order,
    user: userView(t.user),
    amount: t.amountPaise / 100,
    amountPaise: t.amountPaise,
    currency: t.currency,
    status: t.status,
    source: t.source,
    method: t.method,
    email: t.email,
    contact: t.contact,
    errorCode: t.errorCode,
    errorDescription: t.errorDescription,
    createdAt: t.createdAt,
    ...(withRaw ? { raw: t.raw } : {}),
  };
}

// ---------- CSV ----------
const istText = (d) => (d ? new Date(new Date(d).getTime() + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ') : '');
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // CSV/Excel formula injection thi bachav
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function sendCsv(res, filename, headers, rows) {
  const body = '﻿' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(body);
}
const EXPORT_MAX = 5000;

// ---------- summary ----------
router.get('/payments/summary', requireAnyPermission('orders.view', 'transactions.view'), asyncHandler(async (req, res) => {
  const now = new Date();
  const p = istParts(now);
  const todayStart = istInstant(p.y, p.m, p.d, 0, 0, 0, 0);
  const monthStart = istInstant(p.y, p.m, 1, 0, 0, 0, 0);

  const sumCaptured = async (extra = {}) => {
    const [r] = await Transaction.aggregate([{ $match: { status: 'CAPTURED', ...extra } }, { $group: { _id: null, paise: { $sum: '$amountPaise' }, n: { $sum: 1 } } }]);
    return r || { paise: 0, n: 0 };
  };
  const [collected, today, month, byStatusRows, failedTx] = await Promise.all([
    sumCaptured(),
    sumCaptured({ createdAt: { $gte: todayStart } }),
    sumCaptured({ createdAt: { $gte: monthStart } }),
    Order.aggregate([{ $group: { _id: '$status', n: { $sum: 1 }, paise: { $sum: '$amountPaise' } } }]),
    Transaction.countDocuments({ status: 'FAILED' }),
  ]);
  const by = Object.fromEntries(byStatusRows.map((r) => [r._id, r]));
  const get = (s) => by[s] || { n: 0, paise: 0 };
  const refunded = get('REFUNDED').paise;

  return ok(res, {
    collected: collected.paise / 100,
    refunded: refunded / 100,
    net: (collected.paise - refunded) / 100, // collected - refunded (REFUNDED orders)
    today: today.paise / 100,
    thisMonth: month.paise / 100,
    successfulPayments: collected.n,
    failedPayments: failedTx,
    orders: {
      total: byStatusRows.reduce((s, r) => s + r.n, 0),
      paid: get('PAID').n,
      pending: get('CREATED').n,
      refundRequired: get('PAID_UNFULFILLED').n,
      refundRequiredAmount: get('PAID_UNFULFILLED').paise / 100,
      refunded: get('REFUNDED').n,
    },
  });
}));

// ---------- orders ----------
router.get('/orders/export', requirePermission('orders.view'), validate(orderListSchema.fork(['page', 'limit'], (s) => s.strip()), 'query'), asyncHandler(async (req, res) => {
  const docs = await Order.find(await orderFilter(req.query)).sort({ createdAt: -1 }).limit(EXPORT_MAX).populate('user', 'name mobile role').lean();
  const txs = await Transaction.find({ order: { $in: docs.map((d) => d._id) } }).sort({ createdAt: 1 }).lean();
  const byOrder = new Map();
  for (const t of txs) byOrder.set(String(t.order), [...(byOrder.get(String(t.order)) || []), t]);
  const rows = docs.map((o) => {
    const v = orderView(o, byOrder.get(String(o._id)) || []);
    return [v._id, v.gatewayOrderId, v.user?.name, v.user?.mobile, v.child, v.board, v.standard, v.medium, v.subject, v.monthsCharged, v.amount, v.status, v.payment?.paymentId, v.payment?.method, v.payment?.email, v.payment?.contact, istText(v.createdAt), istText(v.paidAt), istText(v.cycleEnd)];
  });
  sendCsv(res, 'orders.csv', ['Order ID', 'Razorpay Order ID', 'User', 'Mobile', 'Child', 'Board', 'Standard', 'Medium', 'Subject', 'Months', 'Amount (INR)', 'Status', 'Payment ID', 'Method', 'Email', 'Contact', 'Created (IST)', 'Paid (IST)', 'Valid till (IST)'], rows);
}));

router.get('/orders', requirePermission('orders.view'), validate(orderListSchema, 'query'), asyncHandler(async (req, res) => {
  const { page, limit } = req.query;
  const filter = await orderFilter(req.query);
  const [docs, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('user', 'name mobile role').lean(),
    Order.countDocuments(filter),
  ]);
  const txs = await Transaction.find({ order: { $in: docs.map((d) => d._id) } }).sort({ createdAt: 1 }).lean();
  const byOrder = new Map();
  for (const t of txs) byOrder.set(String(t.order), [...(byOrder.get(String(t.order)) || []), t]);
  return ok(res, { items: docs.map((o) => orderView(o, byOrder.get(String(o._id)) || [])), total, page, limit });
}));

router.get('/orders/:id', requirePermission('orders.view'), validate(idSchema, 'params'), asyncHandler(async (req, res) => {
  const o = await Order.findById(req.params.id).populate('user', 'name mobile role').lean();
  if (!o) throw new ApiError(404, 'Order not found');
  const [txs, sub] = await Promise.all([
    Transaction.find({ order: o._id }).sort({ createdAt: 1 }).lean(),
    Subscription.findOne({ order: o._id }).lean(),
  ]);
  return ok(res, {
    ...orderView(o, txs),
    transactions: txs.map((t) => txView({ ...t, order: o._id, user: o.user })),
    subscription: sub ? { id: sub._id, profileId: sub.profile, subjectId: sub.subject, startsAt: sub.startsAt, endsAt: sub.endsAt, status: sub.endsAt > new Date() && sub.status === 'ACTIVE' ? 'ACTIVE' : 'EXPIRED' } : null,
  });
}));

// Refund Razorpay dashboard ma thai gayo pachhi admin record mate mark kare (paisa aa API thi nathi jata)
router.patch('/orders/:id/mark-refunded', requirePermission('orders.refund'), validate(idSchema, 'params'), validate(Joi.object({ note: Joi.string().trim().allow('').max(300) })), asyncHandler(async (req, res) => {
  const o = await Order.findOneAndUpdate(
    { _id: req.params.id, status: 'PAID_UNFULFILLED' },
    { $set: { status: 'REFUNDED', refundedAt: new Date(), refundNote: req.body.note || '' } },
    { new: true }
  );
  if (!o) {
    if (!(await Order.exists({ _id: req.params.id }))) throw new ApiError(404, 'Order not found');
    throw new ApiError(409, 'Only orders marked "refund required" can be marked as refunded');
  }
  return ok(res, { _id: o._id, status: o.status, refundedAt: o.refundedAt, refundNote: o.refundNote }, 'Marked as refunded');
}));

// ---------- transactions ----------
router.get('/transactions/export', requirePermission('transactions.view'), validate(txListSchema.fork(['page', 'limit'], (s) => s.strip()), 'query'), asyncHandler(async (req, res) => {
  const docs = await Transaction.find(await txFilter(req.query)).sort({ createdAt: -1 }).limit(EXPORT_MAX).populate('user', 'name mobile role').lean();
  const rows = docs.map((t) => [t.gatewayPaymentId, t.gatewayOrderId, t.user?.name, t.user?.mobile, t.email, t.contact, t.method, t.amountPaise / 100, t.status, t.source, t.errorCode, t.errorDescription, istText(t.createdAt)]);
  sendCsv(res, 'transactions.csv', ['Payment ID', 'Razorpay Order ID', 'User', 'Mobile', 'Email', 'Contact', 'Method', 'Amount (INR)', 'Status', 'Source', 'Error code', 'Error', 'Date (IST)'], rows);
}));

router.get('/transactions', requirePermission('transactions.view'), validate(txListSchema, 'query'), asyncHandler(async (req, res) => {
  const { page, limit } = req.query;
  const filter = await txFilter(req.query);
  const [docs, total] = await Promise.all([
    Transaction.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('user', 'name mobile role').populate('order', 'status planName profileName subjectName standardName mediumName').lean(),
    Transaction.countDocuments(filter),
  ]);
  return ok(res, { items: docs.map((t) => txView(t)), total, page, limit });
}));

router.get('/transactions/:id', requirePermission('transactions.view'), validate(idSchema, 'params'), asyncHandler(async (req, res) => {
  const t = await Transaction.findById(req.params.id).populate('user', 'name mobile role').populate('order', 'status planName profileName subjectName standardName mediumName').lean();
  if (!t) throw new ApiError(404, 'Transaction not found');
  return ok(res, txView(t, true));
}));

module.exports = router;
