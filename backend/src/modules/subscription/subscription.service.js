const Order = require('../../models/Order');
const Plan = require('../../models/Plan');
const Profile = require('../../models/Profile');
const Subscription = require('../../models/Subscription');
const Transaction = require('../../models/Transaction');
const { ApiError } = require('../../utils/response');
const config = require('../../config');
const pricing = require('./pricing.service');
const gateway = require('./payment.gateway');
const { SM_POPULATE, usableSubjectMappings, namesOf } = require('../selection/selection.service');

const cfg = config.payment;
const DAY = 24 * 60 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Subscriptions are bought for ONE CHILD (profile) and ONE SUBJECT (a subject already belongs to a standard and a medium).
 * Everybody's subscription ends on 31 May (IST); the price is pro-rata by the month of purchase (pricing.service).
 */

// ---------- views ----------
const rupees = (paise) => paise / 100;

function quoteView(q) {
  return {
    amount: rupees(q.amountPaise),
    amountPaise: q.amountPaise,
    currency: 'INR',
    yearlyPrice: rupees(q.yearlyPricePaise),
    monthsCharged: q.monthsCharged,
    isFullYear: q.isFullYear,
    validTill: q.cycleEnd,
  };
}

function subscriptionView(s) {
  return {
    id: s._id,
    profileId: s.profile,
    subjectId: s.subject,
    subjectName: s.subjectName,
    standardName: s.standardName,
    mediumName: s.mediumName,
    boardName: s.boardName,
    planName: s.planName,
    amountPaid: rupees(s.amountPaidPaise),
    monthsCharged: s.monthsCharged,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    daysLeft: Math.max(0, Math.ceil((s.endsAt.getTime() - Date.now()) / DAY)),
  };
}

// ---------- status ----------
const activeFilter = () => ({ status: 'ACTIVE', endsAt: { $gt: new Date() } });

async function findActive(profileId, subjectId) {
  return Subscription.findOne({ profile: profileId, subject: subjectId, ...activeFilter() });
}

// Can this child use this subject? (the app checks this when the subscription lock is switched on)
async function hasAccess(profileId, subjectId) {
  return !!(await findActive(profileId, subjectId));
}

/** profileId given: that child's active subjects. Otherwise: every child of the user. */
async function getStatus(userId, profileId) {
  if (profileId) {
    const subs = await Subscription.find({ profile: profileId, ...activeFilter() }).sort({ endsAt: 1, subjectName: 1 });
    return { profileId, active: subs.length > 0, subscriptions: subs.map(subscriptionView) };
  }
  const profiles = await Profile.find({ user: userId, isActive: true }).sort({ createdAt: 1 });
  const subs = await Subscription.find({ profile: { $in: profiles.map((p) => p._id) }, ...activeFilter() }).sort({ subjectName: 1 });
  return {
    active: subs.length > 0,
    profiles: profiles.map((p) => {
      const mine = subs.filter((s) => String(s.profile) === String(p._id));
      return { profileId: p._id, name: p.name, active: mine.length > 0, subscriptions: mine.map(subscriptionView) };
    }),
  };
}

// Mark finished subscriptions as EXPIRED (the status is also derived from endsAt, so this is only housekeeping)
async function expireDue() {
  const r = await Subscription.updateMany({ status: 'ACTIVE', endsAt: { $lte: new Date() } }, { $set: { status: 'EXPIRED' } });
  return r.modifiedCount;
}

// ---------- order ----------
function orderView(order, plan, user) {
  const q = {
    amountPaise: order.amountPaise, yearlyPricePaise: order.yearlyPricePaise, monthsCharged: order.monthsCharged,
    isFullYear: order.monthsCharged === 12, cycleEnd: order.cycleEnd,
  };
  return {
    orderId: order._id,
    gateway: order.gateway,
    keyId: gateway.publicKey(),
    razorpayOrderId: order.gatewayOrderId,
    amount: rupees(order.amountPaise),
    amountPaise: order.amountPaise,
    currency: order.currency,
    planName: plan?.name || order.planName,
    profile: { id: order.profile, name: order.profileName },
    subject: { id: order.subject, name: order.subjectName, standard: order.standardName, medium: order.mediumName, board: order.boardName },
    payable: quoteView(q),
    prefill: { name: user.name, contact: `+91${user.mobile}` },
  };
}

// Plan + its subject combination (board / medium / standard / master subject)
const PLAN_POPULATE = { path: 'subject', populate: SM_POPULATE };

/** Plans that can be sold: plan active and the subject combination usable (every master and link on the way active) */
async function usablePlans(plans) {
  const list = plans.filter((p) => p && p.isActive && p.subject && p.subject.board);
  if (!list.length) return [];
  const ok = new Set((await usableSubjectMappings({ _id: { $in: list.map((p) => p.subject._id) } })).map((s) => String(s._id)));
  return list.filter((p) => ok.has(String(p.subject._id)));
}
const planUsable = async (plan) => (await usablePlans([plan])).length === 1;

async function createOrder(user, profileId, planId) {
  const profile = await Profile.findOne({ _id: profileId, user: user._id, isActive: true });
  if (!profile) throw new ApiError(404, 'Profile not found');
  const plan = await Plan.findById(planId).populate(PLAN_POPULATE);
  if (!(await planUsable(plan))) throw new ApiError(404, 'Plan not found');
  const subject = plan.subject;

  const now = new Date();
  const q = pricing.quote(now, plan.yearlyPricePaise);

  const active = await findActive(profile._id, subject._id);
  if (active) throw new ApiError(409, `${subject.name} is already active for ${profile.name}`, { endsAt: active.endsAt });

  // The same quote created a moment ago: return that order again (no duplicate orders)
  const since = new Date(now.getTime() - cfg.orderReuseMinutes * 60 * 1000);
  const existing = await Order.findOne({
    user: user._id, profile: profile._id, plan: plan._id, status: 'CREATED', cycleEnd: q.cycleEnd, amountPaise: q.amountPaise,
    gatewayOrderId: { $exists: true, $ne: null }, createdAt: { $gt: since },
  });
  if (existing) return orderView(existing, plan, user);

  const order = await Order.create({
    user: user._id, profile: profile._id, plan: plan._id, subject: subject._id,
    planName: subject.name,
    profileName: profile.name, ...namesOf(subject),
    yearlyPricePaise: q.yearlyPricePaise, monthsCharged: q.monthsCharged, amountPaise: q.amountPaise,
    cycleStart: q.cycleStart, cycleEnd: q.cycleEnd, gateway: gateway.gatewayName(),
  });
  order.receipt = `rcpt_${order._id}`;

  try {
    const g = await gateway.createOrder({
      amountPaise: q.amountPaise, receipt: order.receipt,
      notes: { orderId: String(order._id), userId: String(user._id), profileId: String(profile._id), subject: subject.name },
    });
    order.gatewayOrderId = g.id;
    await order.save();
  } catch (e) {
    await order.deleteOne(); // gateway failed -> no half-made order
    throw e;
  }
  return orderView(order, plan, user);
}

// Transaction upsert: paymentId is unique; in a parallel (verify + webhook) race the duplicate-key error is ignored
async function recordTransaction(paymentId, doc) {
  try {
    await Transaction.updateOne({ gatewayPaymentId: paymentId }, { $setOnInsert: doc }, { upsert: true });
  } catch (e) {
    if (e.code !== 11000) throw e;
  }
}

// ---------- finalize (used by the verify API and the webhook; idempotent) ----------
/**
 * Turns a paid order into a subscription.
 * payment: normalizePayment() shape
 * return: Subscription
 */
async function finalizePaid(order, payment, source) {
  // 1) Transaction record (paymentId unique -> safe to repeat)
  await recordTransaction(payment.paymentId, {
    order: order._id, user: order.user, gateway: order.gateway, gatewayOrderId: order.gatewayOrderId,
    gatewayPaymentId: payment.paymentId, amountPaise: payment.amountPaise, currency: payment.currency || 'INR',
    status: 'CAPTURED', source, method: payment.method, email: payment.email, contact: payment.contact, raw: payment.raw,
  });

  // 2) Claim the order atomically - if verify and webhook arrive together only one of them wins
  const claimed = await Order.findOneAndUpdate({ _id: order._id, status: 'CREATED' }, { $set: { status: 'PAID', paidAt: new Date() } }, { new: true });

  if (!claimed) {
    // the other request is processing it: wait for the subscription to appear
    for (let i = 0; i < 8; i++) {
      const sub = await Subscription.findOne({ order: order._id });
      if (sub) return sub;
      const cur = await Order.findById(order._id);
      if (cur.status === 'PAID_UNFULFILLED') throw new ApiError(409, 'Payment was received but the subscription was not activated. Please contact support (a refund will be issued)');
      await sleep(250);
    }
    throw new ApiError(409, 'The payment is being processed. Please check the status again shortly');
  }

  const unfulfilled = async (note, message) => {
    await Order.updateOne({ _id: claimed._id }, { $set: { status: 'PAID_UNFULFILLED', note } });
    throw new ApiError(409, message);
  };

  // 3) Old order from before subscriptions were per child/subject: cannot be activated
  if (!claimed.profile || !claimed.subject) {
    await unfulfilled('Old order without a child/subject - refund required', 'This order cannot be activated. Please contact support (a refund will be issued)');
  }

  // 4) The cycle has ended already (order made on 31 May night, paid on 1 June) -> do not activate
  const now = new Date();
  if (claimed.cycleEnd.getTime() <= now.getTime()) {
    await unfulfilled('Paid after plan cycle ended - refund required', 'This plan period had already ended. The payment must be refunded - please contact support');
  }

  // 5) Create the subscription (a child can hold a subject only once per cycle: a second payment is "unfulfilled")
  try {
    return await Subscription.create({
      user: claimed.user, profile: claimed.profile, subject: claimed.subject, plan: claimed.plan, planName: claimed.planName, order: claimed._id,
      subjectName: claimed.subjectName, standardName: claimed.standardName, mediumName: claimed.mediumName, boardName: claimed.boardName,
      amountPaidPaise: claimed.amountPaise, monthsCharged: claimed.monthsCharged,
      startsAt: now, endsAt: claimed.cycleEnd, cycleEnd: claimed.cycleEnd,
    });
  } catch (e) {
    if (e.code === 11000) {
      await unfulfilled('Duplicate payment - this subject is already active for this child - refund required', 'This subject is already active for this child. This payment must be refunded - please contact support');
    }
    throw e;
  }
}

// ---------- verify (called by the app after the Razorpay checkout) ----------
async function verifyPayment(user, body) {
  const { orderId, razorpay_order_id: gOrderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = body;

  const order = await Order.findOne({ _id: orderId, user: user._id });
  if (!order) throw new ApiError(404, 'Order not found');

  if (order.gatewayOrderId !== gOrderId) throw new ApiError(400, 'Order mismatch');
  if (!gateway.verifyPaymentSignature(gOrderId, paymentId, signature)) throw new ApiError(400, 'Payment verification failed');

  if (order.status === 'PAID') return getStatus(user._id, order.profile); // already done (idempotent)
  if (order.status === 'PAID_UNFULFILLED') throw new ApiError(409, 'The subscription was not activated for this payment. Please contact support');

  let payment;
  if (gateway.isMock()) {
    payment = { paymentId, orderId: gOrderId, status: 'captured', amountPaise: order.amountPaise, currency: 'INR', method: 'mock', contact: `+91${user.mobile}`, raw: { mock: true } };
  } else {
    payment = await gateway.fetchPayment(paymentId);
    if (payment.orderId !== order.gatewayOrderId) throw new ApiError(400, 'Order mismatch');
    if (payment.status !== 'captured') throw new ApiError(400, 'The payment is not complete');
    if (payment.amountPaise !== order.amountPaise) throw new ApiError(400, 'Payment amount mismatch');
  }

  await finalizePaid(order, payment, 'VERIFY');
  return getStatus(user._id, order.profile);
}

// ---------- webhook ----------
async function handleWebhookEvent(event) {
  const entity = event?.payload?.payment?.entity;
  if (!entity?.order_id) return { handled: false };

  const order = await Order.findOne({ gatewayOrderId: entity.order_id });
  if (!order) return { handled: false };
  const payment = gateway.normalizePayment(entity);

  if (event.event === 'payment.captured' || event.event === 'order.paid') {
    if (payment.amountPaise !== order.amountPaise) {
      console.error(`[webhook] amount mismatch for order ${order._id}: ${payment.amountPaise} != ${order.amountPaise}`);
      return { handled: false };
    }
    try {
      await finalizePaid(order, payment, 'WEBHOOK');
    } catch (e) {
      if (!(e instanceof ApiError)) throw e; // business errors (409) are answered with 200 so Razorpay does not retry
    }
    return { handled: true };
  }

  if (event.event === 'payment.failed') {
    await recordTransaction(payment.paymentId, {
      order: order._id, user: order.user, gateway: order.gateway, gatewayOrderId: order.gatewayOrderId,
      gatewayPaymentId: payment.paymentId, amountPaise: payment.amountPaise, currency: payment.currency || 'INR',
      status: 'FAILED', source: 'WEBHOOK', method: payment.method, email: payment.email, contact: payment.contact,
      errorCode: payment.errorCode, errorDescription: payment.errorDescription, raw: payment.raw,
    });
    return { handled: true };
  }
  return { handled: false };
}

module.exports = {
  quoteView, subscriptionView, getStatus, findActive, hasAccess, expireDue, createOrder, verifyPayment, handleWebhookEvent, planUsable, usablePlans, PLAN_POPULATE,
};
