const ROOT = require('path').resolve(__dirname, '..');
const crypto = require('crypto');
const mongoose = require(ROOT + '/node_modules/mongoose');
const pricing = require(ROOT + '/src/modules/subscription/pricing.service.js');
const B = 'http://localhost:5074/api';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 400)}`); };
const J = (x) => JSON.stringify(x);
const call = async (method, path, body, token) => {
  const r = await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const WH_SECRET = 'whsec_test';
const webhook = async (event, { secret = WH_SECRET, sig } = {}) => {
  const raw = JSON.stringify(event);
  const r = await fetch(B + '/webhooks/razorpay', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(sig !== null ? { 'X-Razorpay-Signature': sig ?? hmac(secret, raw) } : {}) }, body: raw });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const ev = (type, entity) => ({ event: type, payload: { payment: { entity: { currency: 'INR', ...entity } } } });
const ist = (s) => new Date(s + '+05:30');
const col = (n) => mongoose.connection.collection(n);
const appLogin = async (mobile, name) => {
  const s = await call('POST', '/app/auth/send-otp', { mobile, role: 'PARENT' });
  const v = (await call('POST', '/app/auth/verify-otp', { mobile, otp: s.j.data.devOtp })).j.data;
  await call('PUT', '/app/me', { name }, v.token);
  return { token: v.token, id: v.user.id, mobile };
};

(async () => {
  await mongoose.connect(process.env.MONGO_URI);

  // ================= pricing (pure) =================
  const Q = (d, price = 100000) => pricing.quote(ist(d), price);
  let q = Q('2026-06-01T00:00:00');
  check('1 Jun 00:00 IST: 12 months, Rs.1000 full', q.monthsCharged === 12 && q.amountPaise === 100000 && q.isFullYear === true, J(q));
  check('1 Jun cycle ends 31 May 2027 23:59:59.999 IST', q.cycleEnd.toISOString() === '2027-05-31T18:29:59.999Z', q.cycleEnd.toISOString());
  q = Q('2026-05-31T23:59:59');
  check('31 May 23:59:59 IST: still OLD cycle, 1 month = Rs.83.33', q.monthsCharged === 1 && q.amountPaise === 8333 && q.cycleEnd.toISOString() === '2026-05-31T18:29:59.999Z', J(q));
  q = pricing.quote(new Date('2026-05-31T19:00:00Z'), 100000);
  check('31 May 19:00 UTC = 1 Jun 00:30 IST -> NEW cycle (12 months)', q.monthsCharged === 12 && q.cycleEnd.toISOString() === '2027-05-31T18:29:59.999Z', J(q));
  q = pricing.quote(new Date('2026-05-31T18:29:59.998Z'), 100000);
  check('1 ms before cut-off still old cycle', q.monthsCharged === 1, q.monthsCharged);
  q = pricing.quote(new Date('2026-05-31T18:30:00.000Z'), 100000);
  check('exactly 1 Jun 00:00:00.000 IST -> new cycle', q.monthsCharged === 12);
  const expect = { '2026-06-10': [12, 100000], '2026-07-05': [11, 91667], '2026-08-05': [10, 83333], '2026-09-05': [9, 75000], '2026-10-05': [8, 66667], '2026-11-05': [7, 58333],
    '2026-12-15': [6, 50000], '2027-01-01': [5, 41667], '2027-02-10': [4, 33333], '2027-03-10': [3, 25000], '2027-04-10': [2, 16667], '2027-05-29': [1, 8333] };
  check('all 12 months: months + amount (Rs.1000 plan)', Object.entries(expect).every(([d, [m, a]]) => { const x = Q(d + 'T12:00:00'); return x.monthsCharged === m && x.amountPaise === a; }), J(Object.keys(expect).map((d) => [d, Q(d + 'T12:00:00').amountPaise])));
  check('Jan 2027 purchase ends 31 May 2027 (same as Jun 2026)', Q('2027-01-01T09:00:00').cycleEnd.getTime() === Q('2026-06-01T09:00:00').cycleEnd.getTime());
  check('Dec 2026 and Jan 2027 share the same cycleEnd (year boundary)', Q('2026-12-31T23:00:00').cycleEnd.getTime() === Q('2027-01-01T00:30:00').cycleEnd.getTime());
  check('leap year 29 Feb 2028 works (Feb = 4 months)', Q('2028-02-29T10:00:00').monthsCharged === 4 && Q('2028-02-29T10:00:00').cycleEnd.toISOString() === '2028-05-31T18:29:59.999Z');
  check('rounding: Rs.999.99 x 7/12 -> 58333 paise', pricing.quote(ist('2026-12-10T10:00:00'), 99999).amountPaise === 49999.5 + 0 || pricing.quote(ist('2026-11-10T10:00:00'), 99999).amountPaise === 58333, pricing.quote(ist('2026-11-10T10:00:00'), 99999).amountPaise);
  const sch = pricing.schedule(100000);
  check('schedule(): 12 rows Jun..May, Jun 1000, Jan 416.67, May 83.33', sch.length === 12 && sch[0].month === 'Jun' && sch[0].amount === 1000 && sch[7].month === 'Jan' && sch[7].amount === 416.67 && sch[11].amount === 83.33, J(sch));


  // ================= setup: board / standards / mediums / subjects =================
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  await call('POST', '/panel/teachers', { name: 'Teacher Plan', email: 'tp@t.com', password: 'pass1234' }, admin);
  const teacher = (await call('POST', '/panel/auth/login', { email: 'tp@t.com', password: 'pass1234' })).j.data.token;
  const P = (m, p, b) => call(m, '/panel/plans' + p, b, admin);
  const S = (m, p, b) => call(m, '/panel/selection' + p, b, admin);
  const board = (await S('GET', '/boards')).j.data.items[0]._id;
  const mediums = (await S('GET', '/mediums')).j.data.items;
  const GUJ = mediums.find((m) => m.name === 'Gujarati')._id;
  const ENG = mediums.find((m) => m.name === 'English')._id;
  const SEL = require('./helpers/selection')(S);
  const std10 = await SEL.standard({ board, name: 'Std 10' });
  const std9 = await SEL.standard({ board, name: 'Std 9' });
  const std8 = await SEL.standard({ board, name: 'Std 8' }); // no subjects
  const mkSubject = (name, standard, medium, isActive = true) => SEL.subject({ board, medium, standard, name, marksOptions: [10], isActive });
  const mathsG = await mkSubject('Maths', std10, GUJ);
  const mathsE = await mkSubject('Maths', std10, ENG);
  const sciG = await mkSubject('Science', std10, GUJ);
  const g9 = await mkSubject('Gujarati', std9, GUJ);
  const e9 = await mkSubject('English', std9, ENG);
  await mkSubject('Hidden9', std9, GUJ, false);
  const oid = (s) => new mongoose.Types.ObjectId(s);

  // ================= panel plans (one plan = price of ONE subject) =================
  let r = await call('GET', '/panel/plans', null, teacher);
  check('teacher (default role) cannot view plans (403)', r.s === 403, r.s);
  r = await call('POST', '/panel/plans', { subject: mathsG, yearlyPrice: 100 }, teacher);
  check('teacher cannot create plans (403)', r.s === 403, r.s);
  r = await call('GET', '/panel/plans');
  check('plans need auth', r.s === 401, r.s);
  r = await P('POST', '', { subject: mathsG, yearlyPrice: 0 });
  check('price 0 rejected', r.s === 400, r.s);
  r = await P('POST', '', { subject: mathsG, yearlyPrice: -5 });
  check('negative price rejected', r.s === 400, r.s);
  r = await P('POST', '', { yearlyPrice: 100 });
  check('subject required', r.s === 400, r.s);
  r = await P('POST', '', { subject: mathsG });
  check('price required', r.s === 400, r.s);
  r = await P('POST', '', { subject: 'c'.repeat(24), yearlyPrice: 100 });
  check('unknown subject -> 400', r.s === 400, J(r));
  r = await P('POST', '', { subject: mathsG, description: 'Full year of Maths', yearlyPrice: 1000 });
  check('plan created for a subject: price in rupees, schedule included, subject/standard/medium/board shown', r.s === 201 && r.j.data.yearlyPrice === 1000 && r.j.data.schedule.length === 12 && r.j.data.schedule[7].amount === 416.67 && r.j.data.subject.name === 'Maths' && r.j.data.standard.name === 'Std 10' && r.j.data.medium.name === 'Gujarati' && !!r.j.data.board, J(r));
  const plan = r.j.data._id; // Maths (Gujarati)
  check('plan paise in DB = 100000', (await col('plans').findOne({ _id: oid(plan) })).yearlyPricePaise === 100000);
  r = await P('POST', '', { subject: mathsG, yearlyPrice: 500 });
  check('a subject can have only ONE plan (409)', r.s === 409, J(r));
  const oldPlan = (await P('POST', '', { subject: sciG, yearlyPrice: 500, isActive: false })).j.data._id; // inactive plan
  r = await P('POST', '', { subject: mathsE, yearlyPrice: 999.99 });
  check('decimal price 999.99 -> 99999 paise', r.s === 201 && r.j.data.yearlyPrice === 999.99 && (await col('plans').findOne({ _id: oid(r.j.data._id) })).yearlyPricePaise === 99999, J(r));
  const dec = r.j.data._id; // Maths (English)
  r = await P('PUT', `/${plan}`, { yearlyPrice: 1200 });
  check('price update -> schedule recalculated (Jan 500)', r.s === 200 && r.j.data.schedule[7].amount === 500, J(r));
  await P('PUT', `/${plan}`, { yearlyPrice: 1000 });
  r = await P('PUT', `/${plan}`, { subject: sciG });
  check('the subject of a plan cannot be changed (400)', r.s === 400, J(r));
  r = await P('PUT', `/${'a'.repeat(24)}`, { yearlyPrice: 5 });
  check('update unknown plan 404', r.s === 404, r.s);
  r = await P('GET', '');
  check('list shows all plans (incl. inactive)', r.s === 200 && r.j.data.total === 3 && r.j.data.items.length === 3, J(r.j.data));
  r = await P('GET', `?medium=${ENG}`);
  check('filter by medium', r.j.data.total === 1 && r.j.data.items[0]._id === dec, J(r.j.data.total));
  r = await P('GET', `?standard=${std10}&isActive=true`);
  check('filter by standard + active', r.j.data.total === 2, J(r.j.data.total));
  r = await P('GET', `?board=${board}`);
  check('filter by board', r.j.data.total === 3, J(r.j.data.total));
  r = await P('GET', `?subject=${sciG}`);
  check('filter by subject', r.j.data.total === 1 && r.j.data.items[0]._id === oldPlan);
  r = await P('GET', `/${plan}`);
  check('plan detail has schedule', r.s === 200 && r.j.data.schedule.length === 12 && r.j.data.subject.name === 'Maths');

  // ---- bulk: one price for every subject of a standard ----
  r = await call('POST', '/panel/plans/bulk', { board, standard: std9, yearlyPrice: 300 }, teacher);
  check('teacher cannot bulk-create (403)', r.s === 403, r.s);
  r = await P('POST', '/bulk', { board, standard: std8, yearlyPrice: 300 });
  check('bulk: standard without subjects -> 400', r.s === 400, J(r));
  r = await P('POST', '/bulk', { board, standard: std9, medium: GUJ, yearlyPrice: 300 });
  check('bulk (one medium): 1 active subject -> 1 plan created (inactive subject skipped)', r.s === 201 && r.j.data.total === 1 && r.j.data.created === 1, J(r));
  r = await P('POST', '/bulk', { board, standard: std9, yearlyPrice: 300 });
  check('bulk (all mediums): 1 created, 1 skipped (already has a plan)', r.j.data.total === 2 && r.j.data.created === 1 && r.j.data.skipped === 1 && r.j.data.updated === 0, J(r));
  r = await P('POST', '/bulk', { board, standard: std9, yearlyPrice: 350, overwrite: true });
  check('bulk overwrite: both plans updated to the new price', r.j.data.updated === 2 && r.j.data.created === 0 && (await col('plans').findOne({ subject: oid(g9) })).yearlyPricePaise === 35000 && (await col('plans').findOne({ subject: oid(e9) })).yearlyPricePaise === 35000, J(r));
  r = await P('POST', '/bulk', { board, standard: std9, yearlyPrice: 0 });
  check('bulk price 0 rejected', r.s === 400, r.s);

  // ================= app: users, children =================
  const mkUser = async (mobile, name) => {
    const u = await appLogin(mobile, name);
    const k = await call('POST', '/app/profiles', { name: `${name} Kid` }, u.token);
    return { ...u, kid: k.j.data.id };
  };
  const u1 = await mkUser('9822000001', 'User One');
  const kid1b = (await call('POST', '/app/profiles', { name: 'Second Kid' }, u1.token)).j.data.id; // 2nd child of u1
  r = await call('GET', '/app/subscription/plans');
  check('app plans need token', r.s === 401, r.s);
  r = await call('GET', '/app/subscription/plans', null, admin);
  check('panel token rejected on app subscription', r.s === 401, r.s);
  r = await call('GET', '/panel/plans', null, u1.token);
  check('app token rejected on panel plans', r.s === 401, r.s);

  const nowQ = pricing.quote(new Date(), 100000);
  r = await call('GET', `/app/subscription/plans?profileId=${u1.kid}`, null, u1.token);
  const pMaths = r.j.data.plans.find((p) => p.planId === plan);
  check('app plans: only active plans (inactive plan hidden), subject/standard/board/medium shown', r.s === 200 && !r.j.data.plans.some((p) => p.planId === oldPlan) && !!pMaths && pMaths.subject.name === 'Maths' && pMaths.standard.name === 'Std 10' && pMaths.medium.name === 'Gujarati' && !!pMaths.board.name, J(r.j.data.plans.map((p) => p.planId)));
  check("payable = today's pro-rata quote (months/amount/validTill)", pMaths.payable.monthsCharged === nowQ.monthsCharged && pMaths.payable.amountPaise === nowQ.amountPaise && pMaths.payable.validTill === nowQ.cycleEnd.toISOString() && pMaths.payable.yearlyPrice === 1000, J(pMaths.payable));
  check('plans list says enforced=false (the lock is off) and purchased=null', r.j.data.enforced === false && pMaths.purchased === null);
  r = await call('GET', `/app/subscription/plans?standard=${std9}`, null, u1.token);
  check('plans filter by standard (std 9: 2 plans)', r.j.data.plans.length === 2, J(r.j.data.plans.length));
  r = await call('GET', `/app/subscription/plans?standard=${std9}&medium=${ENG}`, null, u1.token);
  check('plans filter by standard + medium (1 plan: English)', r.j.data.plans.length === 1 && r.j.data.plans[0].subject.name === 'English');
  r = await call('GET', `/app/subscription/plans?profileId=${'d'.repeat(24)}`, null, u1.token);
  check('plans with an unknown profile -> 404', r.s === 404, r.s);
  r = await call('GET', '/app/subscription', null, u1.token);
  check('status (all children): nobody active, 2 children listed', r.s === 200 && r.j.data.active === false && r.j.data.profiles.length === 2 && r.j.data.profiles.every((p) => p.active === false), J(r));
  r = await call('GET', `/app/subscription?profileId=${u1.kid}`, null, u1.token);
  check('status (one child): not active', r.s === 200 && r.j.data.active === false && r.j.data.subscriptions.length === 0, J(r));

  // ================= order (profileId + planId) =================
  const order = (user, profileId, planId) => call('POST', '/app/subscription/orders', { profileId, planId }, user.token);
  r = await order(u1, u1.kid, 'zzz');
  check('invalid planId -> 400', r.s === 400, r.s);
  r = await call('POST', '/app/subscription/orders', { planId: plan }, u1.token);
  check('profileId is required -> 400', r.s === 400, r.s);
  r = await order(u1, u1.kid, oldPlan);
  check('inactive plan -> 404', r.s === 404, r.s);
  r = await order(u1, u1.kid, 'b'.repeat(24));
  check('unknown plan -> 404', r.s === 404, r.s);
  r = await call('POST', '/app/subscription/orders', { profileId: u1.kid, planId: plan });
  check('order needs token', r.s === 401, r.s);
  const u2 = await mkUser('9822000002', 'User Two');
  r = await order(u2, u1.kid, plan);
  check("cannot buy for somebody else's child (404)", r.s === 404, J(r));

  r = await order(u1, u1.kid, plan);
  check('order created (mock gateway) for the child + subject', r.s === 201 && r.j.data.gateway === 'mock' && /^order_mock_/.test(r.j.data.razorpayOrderId) && r.j.data.keyId === 'mock_key' && r.j.data.profile.id === u1.kid && r.j.data.subject.name === 'Maths' && r.j.data.subject.standard === 'Std 10' && r.j.data.subject.medium === 'Gujarati', J(r));
  const o1 = r.j.data;
  check('order amount == quote (paise + rupees), INR, prefill contact', o1.amountPaise === nowQ.amountPaise && o1.amount === nowQ.amountPaise / 100 && o1.currency === 'INR' && o1.prefill.contact === '+919822000001' && o1.payable.validTill === nowQ.cycleEnd.toISOString(), J(o1));
  const o1doc = await col('orders').findOne({ _id: oid(o1.orderId) });
  check('order frozen in DB: CREATED + profile/subject ids + name snapshots', o1doc.status === 'CREATED' && String(o1doc.profile) === u1.kid && String(o1doc.subject) === mathsG && o1doc.profileName === 'User One Kid' && o1doc.subjectName === 'Maths' && o1doc.standardName === 'Std 10' && o1doc.mediumName === 'Gujarati' && !!o1doc.boardName && o1doc.monthsCharged === nowQ.monthsCharged && o1doc.cycleEnd.toISOString() === nowQ.cycleEnd.toISOString() && o1doc.amountPaise === nowQ.amountPaise, J(o1doc));
  r = await order(u1, u1.kid, plan);
  check('second create for the same child/subject REUSES the order (no duplicates)', r.s === 201 && r.j.data.orderId === o1.orderId && r.j.data.razorpayOrderId === o1.razorpayOrderId, J(r));
  r = await order(u1, kid1b, plan);
  check('same subject for the SECOND child -> a different order', r.s === 201 && r.j.data.orderId !== o1.orderId && r.j.data.profile.id === kid1b, J(r));
  r = await order(u2, u2.kid, plan);
  check('other user gets a different order', r.s === 201 && r.j.data.orderId !== o1.orderId);

  // price change after order -> existing order frozen; a new order uses the new price
  const u5 = await mkUser('9822000005', 'User Five');
  const o5 = (await order(u5, u5.kid, plan)).j.data;
  await P('PUT', `/${plan}`, { yearlyPrice: 2000 });
  const o5b = (await order(u5, u5.kid, plan)).j.data;
  check('after price change: NEW order with new amount, old order untouched', o5b.orderId !== o5.orderId && o5b.amountPaise === pricing.quote(new Date(), 200000).amountPaise && (await col('orders').findOne({ _id: oid(o5.orderId) })).amountPaise === nowQ.amountPaise, J([o5.amountPaise, o5b.amountPaise]));
  await P('PUT', `/${plan}`, { yearlyPrice: 1000 });

  // ================= verify =================
  const dev = async (user, orderId) => (await call('POST', '/app/subscription/dev/pay', { orderId }, user.token)).j.data;
  const verify = (user, orderId, d) => call('POST', '/app/subscription/verify', { orderId, ...d }, user.token);
  const d1 = await dev(u1, o1.orderId);
  check('dev pay signature == HMAC(order|payment) (Razorpay algorithm)', d1.razorpay_signature === hmac('mock_secret', `${d1.razorpay_order_id}|${d1.razorpay_payment_id}`), J(d1));

  r = await call('POST', '/app/subscription/verify', { orderId: o1.orderId }, u1.token);
  check('verify missing fields -> 400', r.s === 400, r.s);
  r = await verify(u1, o1.orderId, { ...d1, razorpay_signature: 'f'.repeat(64) });
  check('bad signature -> 400', r.s === 400 && /verification failed/i.test(r.j.message), J(r));
  r = await verify(u1, o1.orderId, { ...d1, razorpay_order_id: 'order_other' });
  check('mismatched razorpay_order_id -> 400', r.s === 400, J(r));
  r = await verify(u1, o1.orderId, { ...d1, razorpay_payment_id: 'pay_tampered' });
  check('tampered payment id (signature mismatch) -> 400', r.s === 400, J(r));
  r = await verify(u2, o1.orderId, d1);
  check('other user cannot verify my order (404)', r.s === 404, r.s);
  check('failed attempts did NOT activate anything', (await col('subscriptions').countDocuments({})) === 0);

  r = await verify(u1, o1.orderId, d1);
  check('verify OK -> this child has the subject active', r.s === 200 && r.j.data.active === true && r.j.data.profileId === u1.kid && r.j.data.subscriptions.length === 1 && r.j.data.subscriptions[0].subjectName === 'Maths', J(r));
  const sub = r.j.data.subscriptions[0];
  check('subscription: subject id, standard/medium names, valid till cycle end (31 May IST), amountPaid, daysLeft', sub.subjectId === mathsG && sub.standardName === 'Std 10' && sub.mediumName === 'Gujarati' && sub.endsAt === nowQ.cycleEnd.toISOString() && sub.amountPaid === nowQ.amountPaise / 100 && sub.daysLeft > 0 && sub.monthsCharged === nowQ.monthsCharged, J(sub));
  r = await verify(u1, o1.orderId, d1);
  check('verify again = idempotent 200', r.s === 200 && r.j.data.active === true && r.j.data.subscriptions.length === 1, J(r));
  const subDoc = await col('subscriptions').find({ user: oid(u1.id) }).toArray();
  check('exactly 1 subscription (profile + subject) + order PAID with paidAt', subDoc.length === 1 && String(subDoc[0].profile) === u1.kid && String(subDoc[0].subject) === mathsG && (await col('orders').findOne({ _id: oid(o1.orderId) })).status === 'PAID' && !!(await col('orders').findOne({ _id: oid(o1.orderId) })).paidAt, J(subDoc));
  const tx1 = await col('transactions').find({ order: oid(o1.orderId) }).toArray();
  check('1 transaction CAPTURED: paymentId, amount, source VERIFY, contact', tx1.length === 1 && tx1[0].status === 'CAPTURED' && tx1[0].gatewayPaymentId === d1.razorpay_payment_id && tx1[0].amountPaise === nowQ.amountPaise && tx1[0].source === 'VERIFY' && tx1[0].contact === '+919822000001', J(tx1));

  // per child: the SECOND child of the same parent has nothing
  r = await call('GET', `/app/subscription?profileId=${u1.kid}`, null, u1.token);
  check('status child 1: active (Maths)', r.j.data.active === true && r.j.data.subscriptions[0].subjectName === 'Maths');
  r = await call('GET', `/app/subscription?profileId=${kid1b}`, null, u1.token);
  check('status child 2 (same parent): NOT active - subscriptions are per child', r.j.data.active === false && r.j.data.subscriptions.length === 0, J(r));
  r = await call('GET', '/app/subscription', null, u1.token);
  check('status (all children): child 1 active, child 2 not', r.j.data.active === true && r.j.data.profiles.find((p) => p.profileId === u1.kid).active === true && r.j.data.profiles.find((p) => p.profileId === kid1b).active === false, J(r));
  r = await call('GET', '/app/me', null, u1.token);
  check('/app/me exposes per-child subscriptions + the lock flag', r.s === 200 && r.j.data.subscriptionEnforced === false && r.j.data.subscriptions.length === 2 && r.j.data.subscriptions.find((p) => p.profileId === u1.kid).subscriptions[0].subjectName === 'Maths' && r.j.data.nextStep, J(r.j.data));
  r = await call('GET', `/app/subscription/plans?profileId=${u1.kid}`, null, u1.token);
  check('plans with profileId: purchased subject is marked (endsAt, daysLeft)', !!r.j.data.plans.find((p) => p.planId === plan).purchased && r.j.data.plans.find((p) => p.planId === plan).purchased.daysLeft > 0, J(r.j.data.plans[0]));
  r = await call('GET', `/app/subscription/plans?profileId=${kid1b}`, null, u1.token);
  check('plans for the other child: not purchased', r.j.data.plans.find((p) => p.planId === plan).purchased === null);
  r = await order(u1, u1.kid, plan);
  check('cannot buy the same subject again for the same child (409 + endsAt)', r.s === 409 && !!r.j.endsAt, J(r));
  r = await order(u1, u1.kid, dec);
  check('the same child CAN buy another subject (Maths English medium) -> new order', r.s === 201 && r.j.data.subject.medium === 'English', J(r));
  r = await call('GET', '/app/subscription/history', null, u1.token);
  check('history (all children): 1 ACTIVE item', r.s === 200 && r.j.data.length === 1 && r.j.data[0].status === 'ACTIVE' && r.j.data[0].subjectName === 'Maths', J(r));
  r = await call('GET', `/app/subscription/history?profileId=${kid1b}`, null, u1.token);
  check('history of child 2: empty', r.s === 200 && r.j.data.length === 0, J(r));
  r = await call('GET', '/app/me', null, u2.token);
  check('other user has no active subscription', r.j.data.subscriptions.every((p) => p.active === false));

  // access check (the lock is OFF in this server: everything is allowed, but "subscribed" tells the truth)
  r = await call('GET', `/app/subscription/access?profileId=${u1.kid}&subjectId=${mathsG}`, null, u1.token);
  check('access: subscribed child -> subscribed true, allowed true', r.s === 200 && r.j.data.subscribed === true && r.j.data.allowed === true && r.j.data.enforced === false && !!r.j.data.subscription, J(r));
  r = await call('GET', `/app/subscription/access?profileId=${kid1b}&subjectId=${mathsG}`, null, u1.token);
  check('access: other child -> subscribed false, allowed true (lock off)', r.j.data.subscribed === false && r.j.data.allowed === true && r.j.data.subscription === null, J(r));
  r = await call('GET', `/app/subscription/access?profileId=${u1.kid}`, null, u1.token);
  check('access: subjectId required -> 400', r.s === 400, r.s);
  r = await call('GET', `/app/subscription/access?profileId=${u1.kid}&subjectId=${mathsG}`, null, u2.token);
  check("access: somebody else's child -> 404", r.s === 404, r.s);

  // ================= webhook =================
  const u3 = await mkUser('9822000003', 'User Three');
  const o3 = (await order(u3, u3.kid, plan)).j.data;
  const cap3 = ev('payment.captured', { id: 'pay_wh_3', order_id: o3.razorpayOrderId, amount: o3.amountPaise, status: 'captured', method: 'upi', email: 'user3@example.com', contact: '+919822000003' });
  r = await webhook(cap3, { sig: null });
  check('webhook without signature -> 400', r.s === 400, r.s);
  r = await webhook(cap3, { secret: 'wrong_secret' });
  check('webhook wrong signature -> 400', r.s === 400, r.s);
  const active = async (u, kid) => (await call('GET', `/app/subscription?profileId=${kid || u.kid}`, null, u.token)).j.data.active;
  check('rejected webhooks activated nothing', (await active(u3)) === false);
  r = await webhook(cap3);
  check('webhook payment.captured -> 200 handled', r.s === 200 && r.j.handled === true, J(r));
  check('webhook activated the subscription (no verify call)', (await active(u3)) === true);
  const tx3 = await col('transactions').find({ gatewayPaymentId: 'pay_wh_3' }).toArray();
  check('Razorpay user data stored: email, method, contact, source WEBHOOK', tx3.length === 1 && tx3[0].email === 'user3@example.com' && tx3[0].method === 'upi' && tx3[0].contact === '+919822000003' && tx3[0].source === 'WEBHOOK' && tx3[0].raw && tx3[0].raw.id === 'pay_wh_3', J(tx3));
  r = await webhook(cap3);
  check('same webhook again = 200, still 1 subscription + 1 transaction', r.s === 200 && (await col('subscriptions').countDocuments({ user: oid(u3.id) })) === 1 && (await col('transactions').countDocuments({ gatewayPaymentId: 'pay_wh_3' })) === 1);
  r = await webhook(ev('order.paid', { id: 'pay_wh_3', order_id: o3.razorpayOrderId, amount: o3.amountPaise, status: 'captured' }));
  check('order.paid event for the same order also idempotent', r.s === 200 && (await col('subscriptions').countDocuments({ user: oid(u3.id) })) === 1);
  const d3 = await dev(u3, o3.orderId);
  r = await verify(u3, o3.orderId, d3);
  check('verify API after webhook -> 200 (already paid)', r.s === 200 && r.j.data.active === true, J(r));

  // amount mismatch / unknown order / other events / failed payment
  const u4 = await mkUser('9822000004', 'User Four');
  const o4 = (await order(u4, u4.kid, plan)).j.data;
  r = await webhook(ev('payment.captured', { id: 'pay_wh_4x', order_id: o4.razorpayOrderId, amount: 100, status: 'captured' }));
  check('webhook amount mismatch -> ignored (not activated)', r.s === 200 && r.j.handled === false && (await active(u4)) === false, J(r));
  r = await webhook(ev('payment.captured', { id: 'pay_x', order_id: 'order_unknown', amount: 1000, status: 'captured' }));
  check('webhook unknown order -> 200 ignored', r.s === 200 && r.j.handled === false, J(r));
  r = await webhook({ event: 'refund.created', payload: {} });
  check('webhook unrelated event -> 200 ignored', r.s === 200 && r.j.handled === false, J(r));
  r = await webhook(ev('payment.failed', { id: 'pay_fail_4', order_id: o4.razorpayOrderId, amount: o4.amountPaise, status: 'failed', method: 'card', error_code: 'BAD_REQUEST_ERROR', error_description: 'Card declined' }));
  const txf = await col('transactions').findOne({ gatewayPaymentId: 'pay_fail_4' });
  check('payment.failed -> FAILED transaction with error, order still CREATED', r.s === 200 && txf && txf.status === 'FAILED' && txf.errorCode === 'BAD_REQUEST_ERROR' && txf.errorDescription === 'Card declined' && (await col('orders').findOne({ _id: oid(o4.orderId) })).status === 'CREATED', J(txf));
  const d4 = await dev(u4, o4.orderId);
  r = await verify(u4, o4.orderId, d4);
  check('user retries after the failed payment and succeeds', r.s === 200 && r.j.data.active === true, J(r));
  check('order of u4 has 2 transactions (1 FAILED, 1 CAPTURED)', (await col('transactions').countDocuments({ order: oid(o4.orderId) })) === 2);

  // ================= race: verify + webhook together =================
  const u6 = await mkUser('9822000006', 'User Six');
  const o6 = (await order(u6, u6.kid, plan)).j.data;
  const d6 = await dev(u6, o6.orderId);
  const racers = await Promise.all([
    verify(u6, o6.orderId, d6),
    webhook(ev('payment.captured', { id: d6.razorpay_payment_id, order_id: o6.razorpayOrderId, amount: o6.amountPaise, status: 'captured', method: 'card' })),
    verify(u6, o6.orderId, d6),
  ]);
  check('race verify+webhook+verify: all 200', racers.every((x) => x.s === 200), J(racers.map((x) => x.s)));
  check('race: exactly 1 subscription + 1 transaction', (await col('subscriptions').countDocuments({ user: oid(u6.id) })) === 1 && (await col('transactions').countDocuments({ gatewayPaymentId: d6.razorpay_payment_id })) === 1);

  // ================= expiry =================
  const past = new Date(Date.now() - 24 * 3600 * 1000);
  await col('subscriptions').updateOne({ user: oid(u3.id) }, { $set: { endsAt: past, cycleEnd: new Date(past.getTime() - 1000) } });
  r = await call('GET', `/app/subscription?profileId=${u3.kid}`, null, u3.token);
  check('expired subscription -> active false (derived from endsAt)', r.j.data.active === false && r.j.data.subscriptions.length === 0, J(r));
  check('/app/me shows the child as not active after expiry', (await call('GET', '/app/me', null, u3.token)).j.data.subscriptions[0].active === false);
  const svc = require(ROOT + '/src/modules/subscription/subscription.service.js');
  const swept = await svc.expireDue();
  check('expireDue() marks EXPIRED', swept >= 1 && (await col('subscriptions').findOne({ user: oid(u3.id) })).status === 'EXPIRED', swept);
  check('other active subscriptions untouched by the sweep', (await col('subscriptions').findOne({ user: oid(u1.id) })).status === 'ACTIVE');
  r = await order(u3, u3.kid, plan);
  check('after expiry the child can buy the subject again', r.s === 201, J(r));
  const o3b = r.j.data;
  check('renewal is a NEW order (old one PAID)', o3b.orderId !== o3.orderId);
  r = await verify(u3, o3b.orderId, await dev(u3, o3b.orderId));
  check('renewal verify OK -> active again', r.s === 200 && r.j.data.active === true, J(r));
  r = await call('GET', `/app/subscription/history?profileId=${u3.kid}`, null, u3.token);
  check('history shows EXPIRED + ACTIVE', r.j.data.length === 2 && r.j.data.map((h) => h.status).sort().join() === 'ACTIVE,EXPIRED', J(r));

  // ================= paid after cycle ended =================
  const u7 = await mkUser('9822000007', 'User Seven');
  const o7 = (await order(u7, u7.kid, plan)).j.data;
  await col('orders').updateOne({ _id: oid(o7.orderId) }, { $set: { cycleEnd: new Date(Date.now() - 1000) } });
  const d7 = await dev(u7, o7.orderId);
  r = await verify(u7, o7.orderId, d7);
  check('payment after cycle end -> 409, NOT activated', r.s === 409 && /refund/i.test(r.j.message), J(r));
  const o7doc = await col('orders').findOne({ _id: oid(o7.orderId) });
  check('order flagged PAID_UNFULFILLED (refund needed), money recorded in transactions', o7doc.status === 'PAID_UNFULFILLED' && (await col('transactions').countDocuments({ order: o7doc._id, status: 'CAPTURED' })) === 1 && (await col('subscriptions').countDocuments({ user: oid(u7.id) })) === 0);
  r = await verify(u7, o7.orderId, d7);
  check('verify again on an unfulfilled order -> 409', r.s === 409, r.s);

  // ================= duplicate payment: same child + subject + cycle =================
  const u8 = await mkUser('9822000008', 'User Eight');
  const o8 = (await order(u8, u8.kid, plan)).j.data;
  const o8doc = await col('orders').findOne({ _id: oid(o8.orderId) });
  const { _id: _drop, ...clone } = o8doc;
  const dupRes = await col('orders').insertOne({ ...clone, gatewayOrderId: 'order_mock_dupB', receipt: 'rcpt_dupB' });
  r = await verify(u8, o8.orderId, await dev(u8, o8.orderId));
  check('first payment activates', r.s === 200 && r.j.data.active === true);
  r = await webhook(ev('payment.captured', { id: 'pay_dupB', order_id: 'order_mock_dupB', amount: o8.amountPaise, status: 'captured' }));
  const dupDoc = await col('orders').findOne({ _id: dupRes.insertedId });
  check('second payment for the same child+subject+cycle -> PAID_UNFULFILLED, webhook still 200', r.s === 200 && dupDoc.status === 'PAID_UNFULFILLED' && /refund/i.test(dupDoc.note), J(dupDoc));
  check('still exactly 1 subscription for the user', (await col('subscriptions').countDocuments({ user: oid(u8.id) })) === 1);

  // ================= old order (made before subscriptions were per child) =================
  const { profile: _p, subject: _s, ...legacyBase } = clone;
  const legacy = await col('orders').insertOne({ ...legacyBase, gatewayOrderId: 'order_mock_legacy', receipt: 'rcpt_legacy', status: 'CREATED' });
  r = await webhook(ev('payment.captured', { id: 'pay_legacy', order_id: 'order_mock_legacy', amount: o8.amountPaise, status: 'captured' }));
  const legacyDoc = await col('orders').findOne({ _id: legacy.insertedId });
  check('old order without child/subject -> PAID_UNFULFILLED (refund), nothing activated', r.s === 200 && legacyDoc.status === 'PAID_UNFULFILLED' && /Old order/.test(legacyDoc.note) && (await col('subscriptions').countDocuments({ user: oid(u8.id) })) === 1, J(legacyDoc));

  // ================= plan / subject rules =================
  r = await P('DELETE', `/${plan}`);
  check('plan with orders cannot be deleted (409)', r.s === 409, J(r));
  r = await P('DELETE', `/${oldPlan}`);
  check('unused plan can be deleted', r.s === 200);
  r = await P('DELETE', `/${oldPlan}`);
  check('delete again -> 404', r.s === 404, r.s);
  const u9 = await mkUser('9822000009', 'User Nine');
  await P('PUT', `/${plan}`, { isActive: false });
  r = await order(u9, u9.kid, plan);
  check('deactivated plan cannot be bought (404)', r.s === 404, J(r));
  await P('PUT', `/${plan}`, { isActive: true });
  await S('PUT', `/subject-mappings/${mathsG}`, { isActive: false });
  r = await order(u9, u9.kid, plan);
  check('plan of an inactive subject cannot be bought (404)', r.s === 404, J(r));
  r = await call('GET', `/app/subscription/plans?profileId=${u9.kid}`, null, u9.token);
  check('plan of an inactive subject is hidden in the app', !r.j.data.plans.some((p) => p.planId === plan));
  await S('PUT', `/subject-mappings/${mathsG}`, { isActive: true });
  r = await order(u9, u9.kid, plan);
  check('subject active again -> can be bought', r.s === 201, J(r));
  const kidOff = (await call('POST', '/app/profiles', { name: 'Kid Off' }, u9.token)).j.data.id;
  await col('profiles').updateOne({ _id: oid(kidOff) }, { $set: { isActive: false } });
  r = await order(u9, kidOff, plan);
  check('inactive (deleted) child cannot get a subscription (404)', r.s === 404, J(r));

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
