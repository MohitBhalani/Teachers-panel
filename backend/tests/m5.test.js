const mongoose = require('mongoose');
const B = 'http://localhost:5072/api';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + extra}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, path, body, token) => {
  const r = await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const login = async (mobile, role) => {
  const s = await call('POST', '/app/auth/send-otp', { mobile, role });
  const v = await call('POST', '/app/auth/verify-otp', { mobile, otp: s.j.data.devOtp });
  return v.j.data;
};
const J = (x) => JSON.stringify(x);

(async () => {
  await mongoose.connect(process.env.MONGO_URI);

  // ---- roles ----
  let r = await call('GET', '/app/auth/roles');
  check('roles: PARENT + CHILD', r.s === 200 && r.j.data.map((x) => x.key).join() === 'PARENT,CHILD', J(r.j));

  // ---- send-otp validation ----
  r = await call('POST', '/app/auth/send-otp', { mobile: '12345', role: 'PARENT' });
  check('invalid mobile rejected', r.s === 400 && /10 digit/.test(r.j.message), J(r));
  r = await call('POST', '/app/auth/send-otp', { mobile: '5876543210', role: 'PARENT' });
  check('mobile must start with 6-9', r.s === 400, r.s);
  r = await call('POST', '/app/auth/send-otp', { mobile: '9876543210', role: 'ADMIN' });
  check('invalid role rejected', r.s === 400, r.s);
  r = await call('POST', '/app/auth/send-otp', { mobile: '9876543210' });
  check('role required', r.s === 400, r.s);
  r = await call('POST', '/app/auth/resend-otp', { mobile: '9123456780' });
  check('resend without prior send -> 400', r.s === 400, J(r));
  r = await call('POST', '/app/auth/verify-otp', { mobile: '9123456780', otp: '123456' });
  check('verify without send -> 400', r.s === 400, J(r));

  // ---- send / normalize / cooldown / resend ----
  r = await call('POST', '/app/auth/send-otp', { mobile: '+91 98765-43210', role: 'PARENT' });
  check('send-otp OK (+91 formatted number normalized)', r.s === 200 && r.j.data.devOtp === '123456' && r.j.data.expiresIn === 300, J(r));
  r = await call('POST', '/app/auth/send-otp', { mobile: '9876543210', role: 'PARENT' });
  check('immediate 2nd send -> 429 with retryAfter', r.s === 429 && r.j.retryAfter >= 1, J(r));
  r = await call('POST', '/app/auth/resend-otp', { mobile: '9876543210' });
  check('immediate resend -> 429 cooldown', r.s === 429 && r.j.retryAfter >= 1, J(r));
  await sleep(2200);
  r = await call('POST', '/app/auth/resend-otp', { mobile: '9876543210' });
  check('resend after cooldown OK', r.s === 200 && r.j.data.devOtp === '123456', J(r));

  // ---- wrong OTP / attempts lock ----
  r = await call('POST', '/app/auth/verify-otp', { mobile: '9876543210', otp: 'abc' });
  check('otp must be 6 digits', r.s === 400, r.s);
  r = await call('POST', '/app/auth/verify-otp', { mobile: '9876543210', otp: '000000' });
  check('wrong otp -> 400 with attempts left', r.s === 400 && /4/.test(r.j.message), J(r));
  r = await call('POST', '/app/auth/verify-otp', { mobile: '9876543210', otp: '123456' });
  check('correct OTP after a wrong one still verifies (new PARENT)', r.s === 200 && r.j.data.isNewUser === true, J(r));
  const parent = r.j.data;
  check('new parent: role PARENT, mobile normalized, nextStep ENTER_NAME', parent.user.role === 'PARENT' && parent.user.mobile === '9876543210' && parent.nextStep === 'ENTER_NAME' && parent.profiles.length === 0, J(parent));
  const payload = JSON.parse(Buffer.from(parent.token.split('.')[1], 'base64').toString());
  check('token carries typ=app', payload.typ === 'app' && payload.role === 'PARENT');
  r = await call('POST', '/app/auth/verify-otp', { mobile: '9876543210', otp: '123456' });
  check('OTP cannot be reused after success', r.s === 400, r.s);

  // ---- expiry ----
  await call('POST', '/app/auth/send-otp', { mobile: '9000000001', role: 'CHILD' });
  await mongoose.connection.collection('otpsessions').updateOne({ mobile: '9000000001' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  r = await call('POST', '/app/auth/verify-otp', { mobile: '9000000001', otp: '123456' });
  check('expired OTP -> 400 expire', r.s === 400 && /expire/i.test(r.j.message), J(r));

  // ---- hourly send cap ----
  const cap = '9000000002';
  for (let i = 0; i < 5; i++) { r = await call('POST', '/app/auth/send-otp', { mobile: cap, role: 'CHILD' }); if (i < 4) await sleep(2200); }
  check('5 sends in an hour allowed', r.s === 200, J(r));
  await sleep(2200);
  r = await call('POST', '/app/auth/send-otp', { mobile: cap, role: 'CHILD' });
  check('6th send in an hour -> 429 limit', r.s === 429 && /limit/i.test(r.j.message) && r.j.retryAfter > 60, J(r));

  // ---- token isolation ----
  r = await call('GET', '/app/me');
  check('/app/me needs token', r.s === 401, r.s);
  r = await call('GET', '/app/me', null, 'garbage');
  check('/app/me garbage token 401', r.s === 401, r.s);
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  r = await call('GET', '/app/me', null, admin);
  check('PANEL token rejected on app API', r.s === 401, r.s);
  r = await call('GET', '/panel/auth/me', null, parent.token);
  check('APP token rejected on panel API', r.s === 401, r.s);
  r = await call('GET', '/panel/teachers', null, parent.token);
  check('APP token rejected on panel teachers API', r.s === 401, r.s);

  // ---- PARENT flow ----
  const PT = parent.token;
  r = await call('POST', '/app/profiles', { name: 'Early Child' }, PT);
  check('parent cannot add child before own name', r.s === 400, J(r));
  r = await call('PUT', '/app/me', { name: 'A' }, PT);
  check('name too short rejected', r.s === 400, r.s);
  r = await call('PUT', '/app/me', { name: 'x'.repeat(51) }, PT);
  check('name too long rejected', r.s === 400, r.s);
  r = await call('PUT', '/app/me', { name: 'Ramesh Patel', mobile: '9999999999' }, PT);
  check('mobile number update rejected', r.s === 400 && /Mobile/i.test(r.j.message), J(r));
  r = await call('PUT', '/app/me', { name: '  Ramesh Patel  ' }, PT);
  check('parent name saved (trimmed) -> nextStep ADD_CHILDREN', r.s === 200 && r.j.data.user.name === 'Ramesh Patel' && r.j.data.nextStep === 'ADD_CHILDREN', J(r));
  check('mobile unchanged after update attempt', r.j.data.user.mobile === '9876543210');
  r = await call('POST', '/app/profiles', { name: 'Aarav' }, PT);
  check('child profile created', r.s === 201 && r.j.data.kind === 'CHILD' && r.j.data.name === 'Aarav', J(r));
  const aarav = r.j.data;
  r = await call('POST', '/app/profiles', { name: 'Diya' }, PT);
  const diya = r.j.data;
  r = await call('POST', '/app/profiles', { name: ' aarav ' }, PT);
  check('duplicate child name (case-insens) -> 409', r.s === 409, J(r));
  r = await call('GET', '/app/profiles', null, PT);
  check('list = 2 children', r.s === 200 && r.j.data.length === 2, J(r));
  r = await call('PUT', `/app/profiles/${aarav.id}`, { name: 'Aarav P' }, PT);
  check('rename child', r.s === 200 && r.j.data.name === 'Aarav P', J(r));
  r = await call('PUT', `/app/profiles/${aarav.id}`, { name: 'Diya' }, PT);
  check('rename into existing name -> 409', r.s === 409, r.s);
  r = await call('GET', '/app/me', null, PT);
  check('/app/me: nextStep HOME with 2 profiles', r.j.data.nextStep === 'HOME' && r.j.data.profiles.length === 2, J(r));

  // other parent cannot touch my children
  const p2 = await login('9876500002', 'PARENT');
  await call('PUT', '/app/me', { name: 'Other Parent' }, p2.token);
  r = await call('PUT', `/app/profiles/${aarav.id}`, { name: 'Hacked' }, p2.token);
  check("other parent cannot rename my child (404)", r.s === 404, r.s);
  r = await call('DELETE', `/app/profiles/${aarav.id}`, null, p2.token);
  check("other parent cannot delete my child (404)", r.s === 404, r.s);
  r = await call('GET', '/app/profiles', null, p2.token);
  check('other parent sees none of my children', r.j.data.length === 0, J(r));

  // delete = soft, hidden from list, name reusable
  r = await call('DELETE', `/app/profiles/${diya.id}`, null, PT);
  check('delete child ok', r.s === 200, J(r));
  r = await call('GET', '/app/profiles', null, PT);
  check('deleted child hidden', r.j.data.length === 1 && r.j.data[0].name === 'Aarav P', J(r));
  const soft = await mongoose.connection.collection('profiles').findOne({ _id: new mongoose.Types.ObjectId(diya.id) });
  check('delete is SOFT (doc kept, isActive=false)', soft && soft.isActive === false);
  r = await call('DELETE', `/app/profiles/${diya.id}`, null, PT);
  check('delete again -> 404', r.s === 404, r.s);
  r = await call('POST', '/app/profiles', { name: 'Diya' }, PT);
  check('deleted name can be reused', r.s === 201, J(r));

  // no limit on the number of children
  let allCreated = true;
  for (let i = 0; i < 14; i++) { const x = await call('POST', '/app/profiles', { name: `Kid ${i}` }, PT); if (x.s !== 201) allCreated = false; }
  check('NO limit on children (14 more created, 16 in total)', allCreated);

  // re-login existing parent
  const again = await login('9876543210', 'PARENT');
  check('re-login: isNewUser=false, HOME, profiles present', again.isNewUser === false && again.nextStep === 'HOME' && again.profiles.length === 16, J([again.isNewUser, again.nextStep, again.profiles.length]));
  r = await call('POST', '/app/auth/send-otp', { mobile: '9876543210', role: 'CHILD' });
  check('PARENT mobile cannot login as CHILD (409)', r.s === 409 && /Parent/.test(r.j.message), J(r));

  // ---- CHILD flow ----
  const child = await login('9811111111', 'CHILD');
  check('new child: ENTER_NAME, no profiles', child.isNewUser && child.nextStep === 'ENTER_NAME' && child.profiles.length === 0 && child.user.role === 'CHILD');
  const CT = child.token;
  r = await call('PUT', '/app/me', { name: 'Kabir' }, CT);
  check('child name saved -> HOME + SELF profile', r.s === 200 && r.j.data.nextStep === 'HOME' && r.j.data.profiles.length === 1 && r.j.data.profiles[0].kind === 'SELF' && r.j.data.profiles[0].name === 'Kabir', J(r));
  const selfId = r.j.data.profiles[0].id;
  r = await call('PUT', '/app/me', { name: 'Kabir Shah' }, CT);
  check('child rename via /me updates SELF profile (still 1 profile)', r.j.data.profiles.length === 1 && r.j.data.profiles[0].name === 'Kabir Shah' && r.j.data.profiles[0].id === selfId, J(r));
  r = await call('POST', '/app/profiles', { name: 'Sibling' }, CT);
  check('child cannot create profiles (403)', r.s === 403, r.s);
  r = await call('DELETE', `/app/profiles/${selfId}`, null, CT);
  check('child cannot delete SELF profile (403)', r.s === 403, r.s);
  r = await call('PUT', `/app/profiles/${selfId}`, { name: 'Kabir S' }, CT);
  check('child renames SELF via /profiles -> user name synced', r.s === 200, J(r));
  r = await call('GET', '/app/me', null, CT);
  check('/app/me reflects synced name', r.j.data.user.name === 'Kabir S' && r.j.data.profiles[0].name === 'Kabir S', J(r));
  r = await call('POST', '/app/auth/send-otp', { mobile: '9811111111', role: 'PARENT' });
  check('CHILD mobile cannot login as PARENT (409)', r.s === 409 && /Child/.test(r.j.message), J(r));

  // ---- inactive account ----
  await mongoose.connection.collection('appusers').updateOne({ mobile: '9811111111' }, { $set: { isActive: false } });
  r = await call('GET', '/app/me', null, CT);
  check('inactive account token rejected (401)', r.s === 401, r.s);
  r = await call('POST', '/app/auth/send-otp', { mobile: '9811111111', role: 'CHILD' });
  check('inactive account cannot request OTP (403)', r.s === 403, r.s);

  // ---- sensitive data never leaked ----
  const raw = JSON.stringify(parent);
  check('responses do not leak otp hash / internals', !/otpHash|__v/.test(raw));

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
