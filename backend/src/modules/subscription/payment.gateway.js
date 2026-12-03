const crypto = require('crypto');
const { payment: cfg } = require('../../config');
const { ApiError } = require('../../utils/response');

/**
 * Payment gateway abstraction.
 *  - mode 'mock'     : dev/testing. Fake order/payment, signature mock secret thi (Razorpay jevu j HMAC).
 *  - mode 'razorpay' : real Razorpay (test/live keys .env ma).
 */
const isMock = () => cfg.mode !== 'razorpay';
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

let client;
const razorpay = () => {
  if (!client) {
    const Razorpay = require('razorpay');
    client = new Razorpay({ key_id: cfg.keyId, key_secret: cfg.keySecret });
  }
  return client;
};

const gatewayName = () => (isMock() ? 'mock' : 'razorpay');
const publicKey = () => (isMock() ? 'mock_key' : cfg.keyId);

/** Gateway ma order banave. return { id } */
async function createOrder({ amountPaise, receipt, notes }) {
  if (isMock()) return { id: `order_mock_${crypto.randomBytes(8).toString('hex')}` };
  try {
    const o = await razorpay().orders.create({ amount: amountPaise, currency: 'INR', receipt, notes });
    return { id: o.id };
  } catch (e) {
    console.error('Razorpay order create failed:', e?.error || e?.message);
    throw new ApiError(502, 'Could not create the order with the payment gateway. Please try again');
  }
}

// Checkout success signature: HMAC_SHA256(key_secret, order_id + "|" + payment_id)
function verifyPaymentSignature(orderId, paymentId, signature) {
  const secret = isMock() ? cfg.mockSecret : cfg.keySecret;
  return safeEqual(hmac(secret, `${orderId}|${paymentId}`), signature);
}

// Webhook signature: HMAC_SHA256(webhook_secret, raw body)
function verifyWebhookSignature(rawBody, signature) {
  if (!cfg.webhookSecret) return false;
  return safeEqual(hmac(cfg.webhookSecret, rawBody), signature);
}

/** Real mode: payment details gateway mathi (amount/status/user data). */
async function fetchPayment(paymentId) {
  let p;
  try {
    p = await razorpay().payments.fetch(paymentId);
    if (p.status === 'authorized') p = await razorpay().payments.capture(paymentId, p.amount, p.currency);
  } catch (e) {
    console.error('Razorpay fetch/capture failed:', e?.error || e?.message);
    throw new ApiError(502, 'Could not verify the payment. Please try again');
  }
  return normalizePayment(p);
}

// Razorpay payment entity -> ame vaparta fields
function normalizePayment(p) {
  return {
    paymentId: p.id,
    orderId: p.order_id,
    status: p.status, // captured | failed | authorized ...
    amountPaise: p.amount,
    currency: p.currency,
    method: p.method,
    email: p.email,
    contact: p.contact,
    errorCode: p.error_code || undefined,
    errorDescription: p.error_description || undefined,
    raw: p,
  };
}

// Mock mode: "payment success" simulate (dev endpoint ane tests mate)
function mockPay(orderId) {
  if (!isMock()) throw new ApiError(404, 'Not found');
  const paymentId = `pay_mock_${crypto.randomBytes(8).toString('hex')}`;
  return { paymentId, signature: hmac(cfg.mockSecret, `${orderId}|${paymentId}`) };
}

module.exports = {
  isMock, gatewayName, publicKey, createOrder, verifyPaymentSignature, verifyWebhookSignature,
  fetchPayment, normalizePayment, mockPay,
};
