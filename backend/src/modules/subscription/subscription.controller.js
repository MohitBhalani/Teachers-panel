const Plan = require('../../models/Plan');
const Order = require('../../models/Order');
const Profile = require('../../models/Profile');
const Subject = require('../../models/Subject');
const Standard = require('../../models/Standard');
const Subscription = require('../../models/Subscription');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const { enforceSubscription } = require('../../config');
const svc = require('./subscription.service');
const pricing = require('./pricing.service');
const gateway = require('./payment.gateway');

const ownProfile = async (req, profileId) => {
  const p = await Profile.findOne({ _id: profileId, user: req.appUser._id, isActive: true });
  if (!p) throw new ApiError(404, 'Profile not found');
  return p;
};

/**
 * Plans (subject prices) with "how much do I pay if I buy today" and, when profileId is given, whether this child already has it.
 * Filters: standard, medium, subject (so the app can show the subjects of the standard the child is studying in).
 */
exports.plans = asyncHandler(async (req, res) => {
  const { profileId, standard, medium, subject } = req.query;
  if (profileId) await ownProfile(req, profileId);

  const sf = { isActive: true };
  if (subject) sf._id = subject;
  if (medium) sf.medium = medium;
  if (standard) sf.standard = standard;
  const subjectIds = (await Subject.find(sf).select('_id').lean()).map((s) => s._id);
  const plans = await Plan.find({ isActive: true, subject: { $in: subjectIds } }).populate(svc.PLAN_POPULATE);

  const owned = new Map();
  if (profileId) {
    const subs = await Subscription.find({ profile: profileId, status: 'ACTIVE', endsAt: { $gt: new Date() } });
    subs.forEach((s) => owned.set(String(s.subject), s));
  }

  const now = new Date();
  const items = plans
    .filter((p) => svc.planUsable(p))
    .map((p) => {
      const s = p.subject;
      const sub = owned.get(String(s._id));
      return {
        planId: p._id,
        subject: { id: s._id, name: s.name },
        standard: { id: s.standard._id, name: s.standard.name },
        board: { id: s.standard.board._id, name: s.standard.board.name },
        medium: s.medium ? { id: s.medium._id, name: s.medium.name } : null,
        description: p.description,
        payable: svc.quoteView(pricing.quote(now, p.yearlyPricePaise)),
        purchased: sub ? { endsAt: sub.endsAt, daysLeft: Math.max(0, Math.ceil((sub.endsAt - now) / 86400000)) } : null,
      };
    })
    .sort((a, b) => a.standard.name.localeCompare(b.standard.name) || a.subject.name.localeCompare(b.subject.name));

  return ok(res, { enforced: enforceSubscription, plans: items });
});

// Active subjects of one child (profileId) or of every child of the user
exports.status = asyncHandler(async (req, res) => {
  if (req.query.profileId) await ownProfile(req, req.query.profileId);
  return ok(res, await svc.getStatus(req.appUser._id, req.query.profileId));
});

// May this child take a test in this subject? (the lock is switched on with ENFORCE_SUBSCRIPTION)
exports.access = asyncHandler(async (req, res) => {
  const { profileId, subjectId } = req.query;
  const profile = await ownProfile(req, profileId);
  const sub = await svc.findActive(profile._id, subjectId);
  return ok(res, {
    enforced: enforceSubscription,
    allowed: !enforceSubscription || !!sub,
    subscribed: !!sub,
    subscription: sub ? svc.subscriptionView(sub) : null,
  });
});

exports.createOrder = asyncHandler(async (req, res) =>
  ok(res, await svc.createOrder(req.appUser, req.body.profileId, req.body.planId), 'Order created', 201));

exports.verify = asyncHandler(async (req, res) => ok(res, await svc.verifyPayment(req.appUser, req.body), 'Payment verified'));

// Subscription history (optionally of one child)
exports.history = asyncHandler(async (req, res) => {
  const filter = { user: req.appUser._id };
  if (req.query.profileId) { await ownProfile(req, req.query.profileId); filter.profile = req.query.profileId; }
  const items = await Subscription.find(filter).sort({ createdAt: -1 });
  return ok(res, items.map((s) => ({ ...svc.subscriptionView(s), status: s.endsAt > new Date() && s.status === 'ACTIVE' ? 'ACTIVE' : 'EXPIRED' })));
});

// DEV ONLY (PAYMENT_MODE=mock): simulates a successful payment so the app developer can test without Razorpay
exports.devPay = asyncHandler(async (req, res) => {
  const order = await Order.findOne({ _id: req.body.orderId, user: req.appUser._id });
  if (!order) throw new ApiError(404, 'Order not found');
  const p = gateway.mockPay(order.gatewayOrderId); // only works in mock mode
  return ok(res, { razorpay_order_id: order.gatewayOrderId, razorpay_payment_id: p.paymentId, razorpay_signature: p.signature });
});

// Razorpay webhook (public, protected by the signature). Needs the raw body.
exports.webhook = asyncHandler(async (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  if (!req.rawBody || !gateway.verifyWebhookSignature(req.rawBody, signature)) throw new ApiError(400, 'Invalid signature');
  const result = await svc.handleWebhookEvent(req.body);
  return res.json({ success: true, ...result }); // always 200 (so Razorpay does not retry)
});

module.exports.Standard = Standard;
