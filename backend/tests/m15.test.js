// Subscription LOCK switched ON (ENFORCE_SUBSCRIPTION=true): a child needs an active subscription of the subject to start a test.
// (All other suites run with the lock OFF - everything free - which is the default.)
const B = 'http://localhost:5081/api';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 400)}`); };
const J = (x) => JSON.stringify(x);
const call = async (method, path, body, token) => {
  const r = await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const appLogin = async (mobile, name) => {
  const s = await call('POST', '/app/auth/send-otp', { mobile, role: 'PARENT' });
  const v = (await call('POST', '/app/auth/verify-otp', { mobile, otp: s.j.data.devOtp })).j.data;
  await call('PUT', '/app/me', { name }, v.token);
  const kids = [];
  for (const n of ['Kid A', 'Kid B']) kids.push((await call('POST', '/app/profiles', { name: n }, v.token)).j.data.id);
  return { token: v.token, kids };
};

(async () => {
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  const A = (m, p, b) => call(m, '/panel' + p, b, admin);
  const board = (await A('GET', '/selection/boards')).j.data.items[0]._id;
  const GUJ = (await A('GET', '/selection/mediums')).j.data.items.find((m) => m.name === 'Gujarati')._id;
  const std = (await A('POST', '/selection/standards', { name: 'Std 10', board })).j.data._id;
  const maths = (await A('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: GUJ, marksOptions: [5] })).j.data._id;
  const sci = (await A('POST', '/selection/subjects', { name: 'Science', standard: std, medium: GUJ, marksOptions: [5] })).j.data._id;
  const mkChapterWithQuestions = async (subject, tag) => {
    const ch = (await A('POST', '/selection/chapters', { name: `${tag} Ch1`, subject })).j.data._id;
    for (let i = 1; i <= 6; i++) {
      const r = await A('POST', '/questions', { type: 'MCQ', text: `${tag} q${i}`, chapter: ch, correctAnswer: 'right', wrongAnswers: ['w1', 'w2', 'w3'] });
      if (r.s !== 201) throw new Error('question failed ' + J(r));
    }
    return ch;
  };
  const chMaths = await mkChapterWithQuestions(maths, 'Maths');
  const chSci = await mkChapterWithQuestions(sci, 'Science');
  const planMaths = (await A('POST', '/plans', { subject: maths, yearlyPrice: 1000 })).j.data._id;

  const u = await appLogin('9844000001', 'Lock Parent');
  const [kidA, kidB] = u.kids;
  const start = (kid, subject, ch) => call('POST', '/app/tests/start', { profileId: kid, subjectId: subject, chapterIds: [ch], totalMarks: 5 }, u.token);

  // ---- the lock is ON ----
  let r = await call('GET', '/app/me', null, u.token);
  check('/app/me says the lock is ON', r.j.data.subscriptionEnforced === true, J(r.j.data));
  r = await call('GET', `/app/subscription/plans?profileId=${kidA}`, null, u.token);
  check('plans list says enforced=true', r.j.data.enforced === true);
  r = await start(kidA, maths, chMaths);
  check('no subscription -> test cannot start: 402 + subscriptionRequired + subjectId + profileId', r.s === 402 && r.j.subscriptionRequired === true && r.j.subjectId === maths && r.j.profileId === kidA, J(r));
  r = await call('GET', `/app/subscription/access?profileId=${kidA}&subjectId=${maths}`, null, u.token);
  check('access endpoint: allowed=false, subscribed=false, enforced=true', r.s === 200 && r.j.data.allowed === false && r.j.data.subscribed === false && r.j.data.enforced === true, J(r));
  check('no test attempt was created', (r = await call('GET', '/app/results', null, u.token)).s === 200 && (r.j.data.items || r.j.data).length === 0, J(r.j));

  // ---- buy Maths for child A ----
  const o = (await call('POST', '/app/subscription/orders', { profileId: kidA, planId: planMaths }, u.token)).j.data;
  const d = (await call('POST', '/app/subscription/dev/pay', { orderId: o.orderId }, u.token)).j.data;
  r = await call('POST', '/app/subscription/verify', { orderId: o.orderId, ...d }, u.token);
  check('child A: Maths purchased', r.s === 200 && r.j.data.active === true, J(r));

  r = await start(kidA, maths, chMaths);
  check('child A can now start a Maths test (201)', r.s === 201 && r.j.data.totalMarks === 5, J(r));
  r = await call('GET', `/app/subscription/access?profileId=${kidA}&subjectId=${maths}`, null, u.token);
  check('access: allowed=true, subscribed=true', r.j.data.allowed === true && r.j.data.subscribed === true, J(r));
  r = await start(kidA, sci, chSci);
  check('child A still cannot start Science (not bought) -> 402', r.s === 402 && r.j.subjectId === sci, J(r));
  r = await start(kidB, maths, chMaths);
  check('child B (same parent) cannot start Maths - subscription is per child -> 402', r.s === 402 && r.j.profileId === kidB, J(r));

  // ---- expiry closes the door again ----
  const mongoose = require(require('path').resolve(__dirname, '..') + '/node_modules/mongoose');
  await mongoose.connect(process.env.MONGO_URI);
  await mongoose.connection.collection('subscriptions').updateMany({}, { $set: { endsAt: new Date(Date.now() - 1000), cycleEnd: new Date(Date.now() - 2000) } });
  await mongoose.disconnect();
  r = await start(kidA, maths, chMaths);
  check('expired subscription -> 402 again', r.s === 402, J(r));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
