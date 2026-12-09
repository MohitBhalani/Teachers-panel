const ROOT = require('path').resolve(__dirname, '..');
const crypto = require('crypto');
const mongoose = require(ROOT + '/node_modules/mongoose');
const pricing = require(ROOT + '/src/modules/subscription/pricing.service.js');
const B = 'http://localhost:5075/api';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 500)}`); };
const J = (x) => JSON.stringify(x);
const call = async (method, path, body, token) => {
  const r = await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const raw = async (path, token) => {
  const r = await fetch(B + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const buf = Buffer.from(await r.arrayBuffer());
  return { s: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), bom: buf.length > 2 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, text: buf.toString('utf8') };
};
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const webhook = async (event) => {
  const body = JSON.stringify(event);
  const r = await fetch(B + '/webhooks/razorpay', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': hmac('whsec_test', body) }, body });
  return r.status;
};
const ev = (type, entity) => ({ event: type, payload: { payment: { entity: { currency: 'INR', ...entity } } } });
const col = (n) => mongoose.connection.collection(n);
const oid = (s) => new mongoose.Types.ObjectId(s);
const appLogin = async (mobile, name) => {
  const s = await call('POST', '/app/auth/send-otp', { mobile, role: 'PARENT' });
  const v = (await call('POST', '/app/auth/verify-otp', { mobile, otp: s.j.data.devOtp })).j.data;
  await call('PUT', '/app/me', { name }, v.token);
  const k = await call('POST', '/app/profiles', { name: `${name} Kid` }, v.token);
  return { token: v.token, id: v.user.id, kid: k.j.data.id };
};
const makeOrder = async (u, planId) => (await call('POST', '/app/subscription/orders', { profileId: u.kid, planId }, u.token)).j.data;
const devVerify = async (u, order) => {
  const d = (await call('POST', '/app/subscription/dev/pay', { orderId: order.orderId }, u.token)).j.data;
  return call('POST', '/app/subscription/verify', { orderId: order.orderId, ...d }, u.token);
};
const csvRows = (t) => t.replace(/^\uFEFF/, '').split('\r\n');
const istToday = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const istShift = (days) => new Date(Date.now() + 5.5 * 3600 * 1000 + days * 86400000).toISOString().slice(0, 10);

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  const SEL = require('./helpers/selection')((m, p, b) => call(m, '/panel/selection' + p, b, admin));
  await call('POST', '/panel/teachers', { name: 'Teacher Pay', email: 'tpay@t.com', password: 'pass1234' }, admin);
  const teacher = (await call('POST', '/panel/auth/login', { email: 'tpay@t.com', password: 'pass1234' })).j.data.token;
  const board = (await call('GET', '/panel/selection/boards', null, admin)).j.data.items[0]._id;
  const GUJ = (await call('GET', '/panel/selection/mediums', null, admin)).j.data.items.find((m) => m.name === 'Gujarati')._id;
  const std = await SEL.standard({ board: board, name: 'Std 10' });
  const subj = await SEL.subject({ board: board, medium: GUJ, standard: std, name: 'Maths', marksOptions: [10] });
  const plan = (await call('POST', '/panel/plans', { subject: subj, yearlyPrice: 1000 }, admin)).j.data._id;
  const A = pricing.quote(new Date(), 100000).amountPaise; // each order's amount

  // ================= data =================
  const u1 = await appLogin('9833000001', 'Ravi Patel');
  const o1 = await makeOrder(u1, plan);
  await devVerify(u1, o1);

  const u2 = await appLogin('9833000002', 'Meena Shah');
  const o2 = await makeOrder(u2, plan);
  await webhook(ev('payment.captured', { id: 'pay_m9_2', order_id: o2.razorpayOrderId, amount: A, status: 'captured', method: 'upi', email: 'meena@example.com', contact: '+919833000002' }));

  const u3 = await appLogin('9833000003', '=cmd|calc');
  const o3 = await makeOrder(u3, plan); // pending

  const u4 = await appLogin('9833000004', 'Late Payer');
  const o4 = await makeOrder(u4, plan);
  await col('orders').updateOne({ _id: oid(o4.orderId) }, { $set: { cycleEnd: new Date(Date.now() - 1000) } });
  await devVerify(u4, o4); // -> PAID_UNFULFILLED

  const u5 = await appLogin('9833000005', 'Failed User');
  const o5 = await makeOrder(u5, plan);
  await webhook(ev('payment.failed', { id: 'pay_m9_5f', order_id: o5.razorpayOrderId, amount: A, status: 'failed', method: 'card', email: 'fail@example.com', contact: '+919833000005', error_code: 'BAD_REQUEST_ERROR', error_description: 'Card declined' }));

  const u6 = await appLogin('9833000006', 'Refund Me');
  const o6 = await makeOrder(u6, plan);
  await col('orders').updateOne({ _id: oid(o6.orderId) }, { $set: { cycleEnd: new Date(Date.now() - 1000) } });
  await devVerify(u6, o6);

  // ================= auth =================
  const paths = ['/panel/orders', '/panel/transactions', '/panel/payments/summary', '/panel/orders/export', '/panel/transactions/export', `/panel/orders/${o1.orderId}`];
  for (const p of paths) {
    check(`${p.replace(o1.orderId, ':id')}: no token 401`, (await call('GET', p)).s === 401);
    check(`${p.replace(o1.orderId, ':id')}: teacher 403`, (await call('GET', p, null, teacher)).s === 403);
    check(`${p.replace(o1.orderId, ':id')}: app token 401`, (await call('GET', p, null, u1.token)).s === 401);
  }
  let r = await call('PATCH', `/panel/orders/${o4.orderId}/mark-refunded`, {}, teacher);
  check('mark-refunded: teacher 403', r.s === 403, r.s);
  r = await call('PATCH', `/panel/orders/${o4.orderId}/mark-refunded`, {}, u1.token);
  check('mark-refunded: app token 401', r.s === 401, r.s);

  // ================= orders list =================
  const O = (qs = '') => call('GET', '/panel/orders' + qs, null, admin);
  r = await O();
  check('orders: 6 total, defaults page=1 limit=10', r.s === 200 && r.j.data.total === 6 && r.j.data.items.length === 6 && r.j.data.page === 1 && r.j.data.limit === 10, J([r.s, r.j.data && r.j.data.total]));
  check('orders sorted newest first (Refund Me first, Ravi last)', r.j.data.items[0].user.name === 'Refund Me' && r.j.data.items[5].user.name === 'Ravi Patel');
  const byName = Object.fromEntries(r.j.data.items.map((o) => [o.user.name, o]));
  check('order item: user populated (name, mobile), plan, amount in rupees, months, status', byName['Ravi Patel'].user.mobile === '9833000001' && byName['Ravi Patel'].planName === 'Maths' && byName['Ravi Patel'].amount === A / 100 && byName['Ravi Patel'].amountPaise === A && byName['Ravi Patel'].status === 'PAID' && !!byName['Ravi Patel'].paidAt && byName['Ravi Patel'].gateway === 'mock', J(byName['Ravi Patel']));
  check('Razorpay user data on order: email, method, contact, paymentId (webhook payment)', J(byName['Meena Shah'].payment) === J({ paymentId: 'pay_m9_2', method: 'upi', email: 'meena@example.com', contact: '+919833000002', status: 'CAPTURED' }), J(byName['Meena Shah'].payment));
  check('pending order has no payment; failed attempt shown (attempts=1, FAILED)', byName['=cmd|calc'].payment === null && byName['Failed User'].payment.status === 'FAILED' && byName['Failed User'].attempts === 1 && byName['Failed User'].status === 'CREATED');
  check('unfulfilled order flagged PAID_UNFULFILLED with note', byName['Late Payer'].status === 'PAID_UNFULFILLED' && /refund/i.test(byName['Late Payer'].note), J(byName['Late Payer']));

  for (const [st, n] of [['PAID', 2], ['CREATED', 2], ['PAID_UNFULFILLED', 2], ['REFUNDED', 0]]) {
    r = await O(`?status=${st}`);
    check(`filter status=${st} -> ${n}`, r.s === 200 && r.j.data.total === n, J(r.j.data && r.j.data.total));
  }
  r = await O('?status=BOGUS');
  check('invalid status -> 400', r.s === 400, r.s);

  const searchCount = async (s) => (await O('?search=' + encodeURIComponent(s))).j.data.total;
  check('search by name "Ravi" -> 1', (await searchCount('Ravi')) === 1);
  check('search by name case-insensitive "meena" -> 1', (await searchCount('meena')) === 1);
  check('search by full mobile -> 1', (await searchCount('9833000002')) === 1);
  check('search by partial mobile "98330000" -> 6', (await searchCount('98330000')) === 6);
  check('search by razorpay order id -> 1', (await searchCount(o1.razorpayOrderId)) === 1);
  check('search "order_mock_" -> 6', (await searchCount('order_mock_')) === 6);
  check('search by plan name "Maths" -> 6', (await searchCount('Maths')) === 6);
  check('order item shows child, subject, standard, medium, board', byName['Ravi Patel'].child === 'Ravi Patel Kid' && byName['Ravi Patel'].subject === 'Maths' && byName['Ravi Patel'].standard === 'Std 10' && byName['Ravi Patel'].medium === 'Gujarati' && !!byName['Ravi Patel'].board, J(byName['Ravi Patel']));
  check('search by child name "Meena Shah Kid" -> 1', (await searchCount('Meena Shah Kid')) === 1);
  check('search by standard "Std 10" -> 6', (await searchCount('Std 10')) === 6);
  check('search no match -> 0', (await searchCount('zzzzzz')) === 0);
  check('regex chars in search are escaped (".*" -> 0, not everything)', (await searchCount('.*')) === 0);
  r = await O('?status=PAID&search=Ravi');
  check('status + search combine', r.j.data.total === 1);

  check(`date range today IST (${istToday}) -> 6`, (await O(`?from=${istToday}&to=${istToday}`)).j.data.total === 6);
  check('from tomorrow -> 0', (await O(`?from=${istShift(1)}`)).j.data.total === 0);
  check('to yesterday -> 0', (await O(`?to=${istShift(-1)}`)).j.data.total === 0);
  check('from yesterday only -> 6', (await O(`?from=${istShift(-1)}`)).j.data.total === 6);
  check('invalid date format -> 400', (await O('?from=abc')).s === 400);
  check('impossible date 2026-02-31 -> 400', (await O('?from=2026-02-31')).s === 400);
  check('from after to -> 400', (await O(`?from=${istShift(2)}&to=${istShift(1)}`)).s === 400);

  r = await O('?limit=2&page=2');
  check('pagination: page 2 of limit 2 -> 2 items, total 6', r.j.data.items.length === 2 && r.j.data.total === 6 && r.j.data.page === 2, J(r.j.data.items.length));
  check('limit > 100 -> 400', (await O('?limit=101')).s === 400);
  check('page 0 -> 400', (await O('?page=0')).s === 400);

  // ================= order detail =================
  r = await call('GET', `/panel/orders/${o1.orderId}`, null, admin);
  check('detail (paid via verify): user, 1 CAPTURED tx (source VERIFY), subscription ACTIVE till cycleEnd', r.s === 200 && r.j.data.user.name === 'Ravi Patel' && r.j.data.transactions.length === 1 && r.j.data.transactions[0].status === 'CAPTURED' && r.j.data.transactions[0].source === 'VERIFY' && r.j.data.subscription && r.j.data.subscription.status === 'ACTIVE' && r.j.data.subscription.endsAt === pricing.quote(new Date(), 100000).cycleEnd.toISOString(), J(r));
  check('detail tx has no raw payload (list-safe)', !('raw' in r.j.data.transactions[0]));
  r = await call('GET', `/panel/orders/${o5.orderId}`, null, admin);
  check('detail (failed attempt): FAILED tx with error, no subscription', r.j.data.transactions.length === 1 && r.j.data.transactions[0].status === 'FAILED' && r.j.data.transactions[0].errorCode === 'BAD_REQUEST_ERROR' && r.j.data.transactions[0].errorDescription === 'Card declined' && r.j.data.subscription === null, J(r.j.data));
  r = await call('GET', `/panel/orders/${o4.orderId}`, null, admin);
  check('detail (unfulfilled): money captured but NO subscription', r.j.data.status === 'PAID_UNFULFILLED' && r.j.data.transactions[0].status === 'CAPTURED' && r.j.data.subscription === null);
  check('detail unknown id -> 404', (await call('GET', `/panel/orders/${'a'.repeat(24)}`, null, admin)).s === 404);
  check('detail bad id -> 400', (await call('GET', '/panel/orders/not-an-id', null, admin)).s === 400);

  // ================= transactions =================
  const T = (qs = '') => call('GET', '/panel/transactions' + qs, null, admin);
  r = await T();
  check('transactions: 5 (4 captured + 1 failed), newest first', r.s === 200 && r.j.data.total === 5 && r.j.data.items.length === 5, J(r.j.data.total));
  check('tx list has no raw payload', r.j.data.items.every((t) => !('raw' in t)));
  const tx2 = r.j.data.items.find((t) => t.gatewayPaymentId === 'pay_m9_2');
  check('tx: Razorpay user data (email, contact, method) + user + order info + source', tx2.email === 'meena@example.com' && tx2.contact === '+919833000002' && tx2.method === 'upi' && tx2.user.name === 'Meena Shah' && tx2.source === 'WEBHOOK' && tx2.order.planName === 'Maths' && tx2.amount === A / 100 && tx2.status === 'CAPTURED', J(tx2));
  check('filter status=FAILED -> 1', (await T('?status=FAILED')).j.data.total === 1);
  check('filter status=CAPTURED -> 4', (await T('?status=CAPTURED')).j.data.total === 4);
  check('filter method=upi -> 1', (await T('?method=upi')).j.data.total === 1);
  check('filter method=UPI (case-insens) -> 1', (await T('?method=UPI')).j.data.total === 1);
  check('filter method=card -> 1 (the failed one)', (await T('?method=card')).j.data.total === 1);
  check('search email -> 1', (await T('?search=meena@example')).j.data.total === 1);
  check('search payment id -> 1', (await T('?search=pay_m9_2')).j.data.total === 1);
  check('search contact -> 1', (await T('?search=919833000005')).j.data.total === 1);
  check('search user name -> 1', (await T('?search=Ravi')).j.data.total === 1);
  check('search user mobile -> 1', (await T('?search=9833000004')).j.data.total === 1);
  check('search razorpay order id -> 1', (await T('?search=' + o2.razorpayOrderId)).j.data.total === 1);
  check('tx status + method combine', (await T('?status=FAILED&method=card')).j.data.total === 1 && (await T('?status=CAPTURED&method=card')).j.data.total === 0);
  check('tx date range today -> 5, tomorrow -> 0', (await T(`?from=${istToday}&to=${istToday}`)).j.data.total === 5 && (await T(`?from=${istShift(1)}`)).j.data.total === 0);
  check('tx bad status -> 400', (await T('?status=PAID')).s === 400);
  r = await T('?limit=2&page=3');
  check('tx pagination page 3 limit 2 -> 1 item', r.j.data.items.length === 1 && r.j.data.total === 5);

  const txId = tx2._id;
  r = await call('GET', `/panel/transactions/${txId}`, null, admin);
  check('tx detail has RAW Razorpay payload', r.s === 200 && r.j.data.raw && r.j.data.raw.id === 'pay_m9_2' && r.j.data.raw.email === 'meena@example.com', J(r.j.data));
  check('tx detail unknown -> 404, bad id -> 400', (await call('GET', `/panel/transactions/${'b'.repeat(24)}`, null, admin)).s === 404 && (await call('GET', '/panel/transactions/xyz', null, admin)).s === 400);

  // ================= summary (before refund mark) =================
  r = await call('GET', '/panel/payments/summary', null, admin);
  let s = r.j.data;
  check('summary: collected = 4 captured payments (incl. unfulfilled money)', r.s === 200 && s.collected === (4 * A) / 100 && s.successfulPayments === 4, J(s));
  check('summary: failed payments 1, refunded 0, net = collected', s.failedPayments === 1 && s.refunded === 0 && s.net === s.collected, J(s));
  check('summary: today/thisMonth = collected', s.today === s.collected && s.thisMonth === s.collected);
  check('summary orders: total 6, paid 2, pending 2, refundRequired 2 (amount), refunded 0', J(s.orders) === J({ total: 6, paid: 2, pending: 2, refundRequired: 2, refundRequiredAmount: (2 * A) / 100, refunded: 0 }), J(s.orders));
  r = await call('GET', '/panel/dashboard', null, admin);
  check('dashboard: refundPending = 2 for admin', r.j.data.refundPending === 2, J(r.j.data));
  r = await call('GET', '/panel/dashboard', null, teacher);
  check('dashboard: refundPending hidden (null) for teacher', r.j.data.refundPending === null);

  // ================= mark refunded =================
  r = await call('PATCH', `/panel/orders/${o1.orderId}/mark-refunded`, {}, admin);
  check('mark-refunded on PAID order -> 409', r.s === 409, J(r));
  r = await call('PATCH', `/panel/orders/${o3.orderId}/mark-refunded`, {}, admin);
  check('mark-refunded on pending order -> 409', r.s === 409, J(r));
  r = await call('PATCH', `/panel/orders/${'c'.repeat(24)}/mark-refunded`, {}, admin);
  check('mark-refunded unknown order -> 404', r.s === 404, r.s);
  r = await call('PATCH', '/panel/orders/zzz/mark-refunded', {}, admin);
  check('mark-refunded bad id -> 400', r.s === 400, r.s);
  r = await call('PATCH', `/panel/orders/${o6.orderId}/mark-refunded`, { note: 'x'.repeat(301) }, admin);
  check('note > 300 chars -> 400', r.s === 400, r.s);
  r = await call('PATCH', `/panel/orders/${o6.orderId}/mark-refunded`, { note: 'Refunded via Razorpay dashboard rfnd_123' }, admin);
  check('mark-refunded OK: status REFUNDED + refundedAt + note', r.s === 200 && r.j.data.status === 'REFUNDED' && !!r.j.data.refundedAt && r.j.data.refundNote === 'Refunded via Razorpay dashboard rfnd_123', J(r));
  r = await call('PATCH', `/panel/orders/${o6.orderId}/mark-refunded`, {}, admin);
  check('mark-refunded again -> 409 (not double)', r.s === 409, r.s);
  r = await O('?status=REFUNDED');
  check('list status=REFUNDED -> 1 with refundNote', r.j.data.total === 1 && r.j.data.items[0].user.name === 'Refund Me' && /rfnd_123/.test(r.j.data.items[0].refundNote), J(r.j.data.items));
  check('PAID_UNFULFILLED now 1', (await O('?status=PAID_UNFULFILLED')).j.data.total === 1);
  r = await call('GET', '/panel/payments/summary', null, admin);
  s = r.j.data;
  check('summary after refund: refunded = 1 order, net = collected - refunded, refundRequired 1', s.refunded === A / 100 && Math.abs(s.net - (s.collected - A / 100)) < 0.005 && s.orders.refundRequired === 1 && s.orders.refunded === 1 && s.orders.refundRequiredAmount === A / 100, J(s));
  check('captured transaction history untouched by refund mark', (await col('transactions').countDocuments({ order: oid(o6.orderId), status: 'CAPTURED' })) === 1);
  check('dashboard refundPending -> 1', (await call('GET', '/panel/dashboard', null, admin)).j.data.refundPending === 1);

  // ================= CSV =================
  let c = await raw('/panel/orders/export', admin);
  let rows = csvRows(c.text);
  check('orders CSV: 200, text/csv, attachment filename, BOM', c.s === 200 && /text\/csv/.test(c.type) && /orders\.csv/.test(c.disp) && c.bom === true, J([c.s, c.type, c.disp]));
  check('orders CSV: header + 6 rows', rows[0].startsWith('Order ID,Razorpay Order ID,User,Mobile,Child,Board,Standard,Medium,Subject,Months,Amount (INR),Status') && rows.length === 7, rows.length);
  check('CSV injection guarded: "=cmd|calc" exported as \'=cmd|calc', c.text.includes("'=cmd|calc") && !/,=cmd\|calc/.test(c.text), c.text.split('\r\n').find((l) => l.includes('cmd')));
  check('orders CSV has child + subject columns', c.text.includes('Ravi Patel Kid') && c.text.includes('Std 10') && c.text.includes('Gujarati') && c.text.includes('Maths'));
  check('orders CSV has Razorpay user data (email/method/contact)', c.text.includes('meena@example.com') && c.text.includes('+919833000002') && c.text.includes('upi'));
  c = await raw('/panel/orders/export?status=PAID', admin);
  check('orders CSV honours filters (status=PAID -> 2 rows)', csvRows(c.text).length === 3);
  c = await raw(`/panel/orders/export?from=${istShift(1)}`, admin);
  check('orders CSV date filter (tomorrow -> header only)', csvRows(c.text).length === 1);
  c = await raw('/panel/orders/export?limit=1&page=5', admin);
  check('export ignores page/limit (still all 6)', csvRows(c.text).length === 7);
  c = await raw('/panel/orders/export?status=BAD', admin);
  check('export validates filters (400)', c.s === 400);
  c = await raw('/panel/transactions/export', admin);
  rows = csvRows(c.text);
  check('transactions CSV: header + 5 rows, filename', c.s === 200 && /transactions\.csv/.test(c.disp) && rows.length === 6 && rows[0].startsWith('Payment ID,Razorpay Order ID,User,Mobile,Email,Contact,Method'), J([c.s, rows.length]));
  check('transactions CSV has failed tx error text', c.text.includes('BAD_REQUEST_ERROR') && c.text.includes('Card declined'));
  c = await raw('/panel/transactions/export?status=FAILED', admin);
  check('transactions CSV filter FAILED -> 1 row', csvRows(c.text).length === 2);
  check('IST date format in CSV (YYYY-MM-DD HH:mm)', /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(c.text));

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
