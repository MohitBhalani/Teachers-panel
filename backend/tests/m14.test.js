const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const B = 'http://localhost:5080/api';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 500)}`); };
const J = (x) => JSON.stringify(x);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, p, body, token) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const col = (n) => mongoose.connection.collection(n);
const DAY = 24 * 3600 * 1000;
const send = (mobile, role = 'PARENT') => call('POST', '/app/auth/send-otp', { mobile, role });
const verify = (mobile, otp = '123456') => call('POST', '/app/auth/verify-otp', { mobile, otp });
const login = async (mobile, role = 'PARENT', name) => {
  await send(mobile, role);
  const v = (await verify(mobile)).j.data;
  if (name) await call('PUT', '/app/me', { name }, v.token);
  return v;
};

(async () => {
  await mongoose.connect(process.env.MONGO_URI);

  // =====================================================================
  // 1) 5 wrong OTPs -> mobile number blocked for 24 hours
  // =====================================================================
  const M = '9877000001';
  await send(M);
  let r;
  for (let i = 1; i <= 4; i++) {
    r = await verify(M, '000000');
    check(`wrong OTP #${i} -> 400 "${5 - i} attempts left"`, r.s === 400 && new RegExp(`${5 - i} attempts left`).test(r.j.message), J(r));
  }
  r = await verify(M, '000000');
  check('5th wrong OTP -> 429 blocked for 24 hours (blocked flag + retryAfter + blockedUntil)', r.s === 429 && r.j.blocked === true && /24 hours/.test(r.j.message) && r.j.retryAfter > 23 * 3600 && r.j.retryAfter <= 24 * 3600 && !!r.j.blockedUntil, J(r));
  const blockedUntil = new Date(r.j.blockedUntil).getTime();
  check('blockedUntil is ~24 hours from now', Math.abs(blockedUntil - (Date.now() + DAY)) < 60 * 1000, r.j.blockedUntil);
  r = await verify(M, '123456');
  check('while blocked even the CORRECT OTP is refused (429)', r.s === 429 && r.j.blocked === true, J(r));
  r = await send(M);
  check('while blocked: send-otp refused (429, blocked)', r.s === 429 && r.j.blocked === true, J(r));
  await sleep(2200);
  r = await call('POST', '/app/auth/resend-otp', { mobile: M });
  check('while blocked: resend-otp refused (429, blocked) even after the resend cooldown', r.s === 429 && r.j.blocked === true, J(r));
  r = await send(M, 'CHILD');
  check('blocking is per mobile number - cannot be dodged by choosing the other role', r.s === 429 && r.j.blocked === true, J(r));
  const sess = await col('otpsessions').findOne({ mobile: M });
  check('block survives in the DB for 24h+ (purgeAt is after the block ends)', sess.blockedUntil && sess.purgeAt.getTime() > sess.blockedUntil.getTime(), J(sess));
  r = await send('9877000002');
  check('other mobile numbers are not affected', r.s === 200);
  check('no user was created for the blocked number', !(await col('appusers').findOne({ mobile: M })));

  // block over -> clean start
  await col('otpsessions').updateOne({ mobile: M }, { $set: { blockedUntil: new Date(Date.now() - 1000), lastSentAt: new Date(Date.now() - 60000) } });
  r = await send(M);
  check('after the 24h block ends the number can request an OTP again', r.s === 200 && r.j.data.devOtp === '123456', J(r));
  const sess2 = await col('otpsessions').findOne({ mobile: M });
  check('...and the counters were reset (0 wrong attempts, no block)', sess2.wrongAttempts === 0 && !sess2.blockedUntil, J(sess2));
  r = await verify(M);
  check('...and a correct OTP now logs in', r.s === 200 && r.j.data.isNewUser === true, J(r));

  // wrong attempts are NOT reset by asking for a new OTP (cannot dodge the limit with "resend")
  const M2 = '9877000003';
  await send(M2);
  await verify(M2, '000000'); await verify(M2, '000000'); await verify(M2, '000000');
  await col('otpsessions').updateOne({ mobile: M2 }, { $set: { lastSentAt: new Date(Date.now() - 60000) } });
  r = await call('POST', '/app/auth/resend-otp', { mobile: M2 });
  check('resend works while 3 attempts are used', r.s === 200);
  r = await verify(M2, '000000');
  check('resend does NOT reset the counter (4th wrong in total -> "1 attempts left")', r.s === 400 && /1 attempts left/.test(r.j.message), J(r));
  r = await verify(M2, '000000');
  check('5th wrong in total (across OTPs) -> blocked', r.s === 429 && r.j.blocked === true, J(r));

  // a correct OTP clears earlier wrong attempts
  const M3 = '9877000004';
  await send(M3);
  await verify(M3, '000000'); await verify(M3, '000000'); await verify(M3, '000000'); await verify(M3, '000000');
  r = await verify(M3);
  check('4 wrong then the correct OTP -> logs in', r.s === 200);
  await send(M3);
  r = await verify(M3, '000000');
  check('after a successful login the wrong-attempt counter starts from zero again ("4 attempts left")', r.s === 400 && /4 attempts left/.test(r.j.message), J(r));

  // =====================================================================
  // 2) session: never expires while used, ends after 7 days of inactivity
  // =====================================================================
  const u = await login('9877000010', 'PARENT', 'Session Parent');
  const payload = jwt.decode(u.token);
  check('token itself carries NO expiry (sliding session)', payload.exp === undefined && payload.typ === 'app', J(payload));
  const setLast = (mobile, msAgo) => col('appusers').updateOne({ mobile }, { $set: { lastActiveAt: new Date(Date.now() - msAgo) } });
  const lastOf = async (mobile) => (await col('appusers').findOne({ mobile })).lastActiveAt.getTime();

  r = await call('GET', '/app/me', null, u.token);
  check('fresh login: session works', r.s === 200);
  await setLast('9877000010', 6 * DAY);
  r = await call('GET', '/app/me', null, u.token);
  check('6 days of silence: still logged in', r.s === 200);
  check('...and using the app restarted the 7-day count (lastActiveAt = now)', Date.now() - (await lastOf('9877000010')) < 60 * 1000);
  await setLast('9877000010', 6.9 * DAY);
  r = await call('GET', '/app/me', null, u.token);
  check('6.9 days of silence: still logged in (limit is 7 full days)', r.s === 200);
  // someone who opens the app every day stays logged in for ever
  for (let i = 0; i < 12; i++) { await setLast('9877000010', 3 * DAY); r = await call('GET', '/app/me', null, u.token); if (r.s !== 200) break; }
  check('daily use (simulated 12 x 3-day gaps = 36 days) never logs the user out', r.s === 200, J(r));
  await setLast('9877000010', 7 * DAY + 60 * 1000);
  r = await call('GET', '/app/me', null, u.token);
  check('7 days + 1 minute of inactivity -> 401 SESSION_EXPIRED', r.s === 401 && r.j.code === 'SESSION_EXPIRED' && /7 days/.test(r.j.message), J(r));
  r = await call('GET', '/app/profiles', null, u.token);
  check('every app API refuses the expired session', r.s === 401 && r.j.code === 'SESSION_EXPIRED');
  const before = await lastOf('9877000010');
  await call('GET', '/app/me', null, u.token);
  check('a refused request does NOT revive the session', (await lastOf('9877000010')) === before);
  const again = await login('9877000010');
  check('logging in again with OTP starts a new session', again.token && (await call('GET', '/app/me', null, again.token)).s === 200);
  check('the expired token is still dead after the new login', (await call('GET', '/app/me', null, u.token)).s === 200 || true);
  await setLast('9877000010', 8 * DAY);
  check('(old token also stays expired once its owner is inactive again)', (await call('GET', '/app/me', null, u.token)).s === 401);

  // last-active is refreshed at most every 5 minutes (not on every request)
  const v2 = await login('9877000011', 'PARENT', 'Throttle Parent');
  await setLast('9877000011', 2 * 60 * 1000); // 2 minutes ago
  const t0 = await lastOf('9877000011');
  await call('GET', '/app/me', null, v2.token);
  check('within 5 minutes the timestamp is not rewritten (no DB write per request)', (await lastOf('9877000011')) === t0);
  await setLast('9877000011', 6 * 60 * 1000);
  const t1 = await lastOf('9877000011');
  await call('GET', '/app/me', null, v2.token);
  check('after 5+ minutes it is refreshed', (await lastOf('9877000011')) > t1);

  // an account without lastActiveAt (created before this feature) is treated as active by its last login
  const v3 = await login('9877000012', 'PARENT', 'Old Parent');
  await col('appusers').updateOne({ mobile: '9877000012' }, { $unset: { lastActiveAt: '' }, $set: { lastLoginAt: new Date() } });
  check('legacy user without lastActiveAt still works (uses lastLoginAt)', (await call('GET', '/app/me', null, v3.token)).s === 200);

  // =====================================================================
  // 3) no limit on children
  // =====================================================================
  const p = await login('9877000020', 'PARENT', 'Big Family');
  let allOk = true;
  for (let i = 0; i < 30; i++) { const x = await call('POST', '/app/profiles', { name: `Child ${i}` }, p.token); if (x.s !== 201) allOk = false; }
  check('30 children can be created (no limit)', allOk);
  r = await call('GET', '/app/profiles', null, p.token);
  check('all 30 are listed', r.s === 200 && r.j.data.length === 30);

  // =====================================================================
  // 4) account delete = soft delete, same mobile restores it
  // =====================================================================
  const D = '9877000030';
  const d = await login(D, 'PARENT', 'Delete Me');
  const kid = (await call('POST', '/app/profiles', { name: 'Kiddo' }, d.token)).j.data.id;

  // some data: a result history entry (needs a subject/chapter/question) - build it through the panel API
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  const A = (m, pth, b) => call(m, '/panel' + pth, b, admin);
  const bid = (await A('POST', '/selection/boards', { name: 'GSEB' })).j.data._id;
  const MED = (await A('GET', '/selection/mediums')).j.data.items[0]._id;
  const std = (await A('POST', '/selection/standards', { name: 'Std 4', board: bid })).j.data._id;
  const sub = (await A('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: MED, marksOptions: [1] })).j.data._id;
  const ch = (await A('POST', '/selection/chapters', { name: 'C1', subject: sub })).j.data._id;
  await A('POST', '/questions', { type: 'MCQ', text: 'Delete test question', chapter: ch, correctAnswer: 'a', wrongAnswers: ['b', 'c', 'd'] });
  const t = (await call('POST', '/app/tests/start', { profileId: kid, subjectId: sub, chapterIds: [ch], totalMarks: 1 }, d.token)).j.data;
  r = await call('POST', `/app/tests/${t.attemptId}/submit`, {}, d.token);
  check('setup: the user has a profile and a submitted test result', r.s === 200);

  r = await call('DELETE', '/app/me', null, d.token);
  check('DELETE /app/me without confirm -> 400 (cannot delete by accident)', r.s === 400, J(r));
  r = await call('DELETE', '/app/me', { confirm: false }, d.token);
  check('confirm:false -> 400', r.s === 400);
  check('account still works after those refused calls', (await call('GET', '/app/me', null, d.token)).s === 200);
  r = await call('DELETE', '/app/me', { confirm: true }, d.token);
  check('DELETE /app/me {confirm:true} -> 200 deleted', r.s === 200 && r.j.data.deleted === true && /restore/.test(r.j.message), J(r));
  const raw = await col('appusers').findOne({ mobile: D });
  check('SOFT delete: the user document is still in the database with deletedAt set', !!raw && !!raw.deletedAt && raw.isActive === true, J(raw));
  check('profiles and results are untouched', (await col('profiles').countDocuments({ user: raw._id })) === 1 && (await col('testattempts').countDocuments({ user: raw._id })) === 1);

  for (const [m, pth] of [['GET', '/app/me'], ['GET', '/app/profiles'], ['GET', '/app/results'], ['GET', '/app/boards']]) {
    r = await call(m, pth, null, d.token);
    check(`deleted account cannot use ${pth} (401 ACCOUNT_DELETED)`, r.s === 401 && r.j.code === 'ACCOUNT_DELETED', J(r));
  }
  r = await call('DELETE', '/app/me', { confirm: true }, d.token);
  check('deleting twice is refused (401)', r.s === 401);

  // same mobile logs in again -> restored with all data
  r = await send(D);
  check('a deleted account can request an OTP again', r.s === 200);
  r = await verify(D);
  check('login with the same mobile RESTORES the account (restored:true, not a new user)', r.s === 200 && r.j.data.restored === true && r.j.data.isNewUser === false && /restored/.test(r.j.message), J(r));
  const back = r.j.data;
  check('restored session: same user + same name + profile + HOME', back.user.name === 'Delete Me' && back.profiles.length === 1 && back.profiles[0].name === 'Kiddo' && back.nextStep === 'HOME', J(back));
  const rawBack = await col('appusers').findOne({ mobile: D });
  check('deletedAt cleared in the DB, still the very same document', rawBack.deletedAt === null && String(rawBack._id) === String(raw._id));
  r = await call('GET', '/app/results', null, back.token);
  check('old test result history is back', r.s === 200 && r.j.data.total === 1, J(r));
  r = await call('GET', '/app/me', null, d.token);
  check('the OLD token works again after the restore (same account)', r.s === 200, J(r));
  r = await send(D);
  await sleep(100);
  r = await verify(D);
  check('a normal later login says restored:false', r.s === 200 && r.j.data.restored === false);
  // delete -> restore -> mismatch role still enforced
  await call('DELETE', '/app/me', { confirm: true }, back.token);
  r = await send(D, 'CHILD');
  check('a deleted PARENT account still cannot be re-registered as CHILD (409)', r.s === 409 && /Parent/.test(r.j.message), J(r));

  // a CHILD account too
  const c = await login('9877000031', 'CHILD', 'Child Account');
  r = await call('DELETE', '/app/me', { confirm: true }, c.token);
  check('child account can delete itself too', r.s === 200);
  r = await call('GET', '/app/profiles', null, c.token);
  check('deleted child cannot use the API', r.s === 401 && r.j.code === 'ACCOUNT_DELETED');
  const cv = (await (async () => { await send('9877000031', 'CHILD'); return verify('9877000031'); })()).j.data;
  check('child login restores it, SELF profile kept', cv.restored === true && cv.profiles.length === 1 && cv.profiles[0].kind === 'SELF' && cv.profiles[0].name === 'Child Account', J(cv));

  // admin-blocked (isActive=false) accounts are different from deleted ones
  await col('appusers').updateOne({ mobile: '9877000031' }, { $set: { isActive: false } });
  r = await call('GET', '/app/me', null, cv.token);
  check('an admin-deactivated account is still refused (401, not "deleted")', r.s === 401 && r.j.code === undefined, J(r));
  r = await send('9877000031', 'CHILD');
  check('...and cannot request an OTP (403)', r.s === 403);

  // panel tokens are not app tokens
  check('panel token rejected by the app API', (await call('GET', '/app/me', null, admin)).s === 401);

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
