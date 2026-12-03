const path = require('path');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const B = 'http://localhost:5077/api';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 500)}`); };
const J = (x) => JSON.stringify(x);
const call = async (method, p, body, token) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const col = (n) => mongoose.connection.collection(n);
const oid = (s) => new mongoose.Types.ObjectId(s);

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  const A = (m, p, b) => call(m, '/panel' + p, b, admin);
  await A('POST', '/teachers', { name: 'Teacher Sel', email: 'tsel@t.com', password: 'pass1234' });
  const teacher = (await call('POST', '/panel/auth/login', { email: 'tsel@t.com', password: 'pass1234' })).j.data.token;

  // ================= default mediums =================
  let r = await A('GET', '/selection/mediums');
  const mediums = r.j.data.items;
  check('3 default mediums created automatically: Gujarati, Hindi, English (in this order)', r.s === 200 && mediums.map((m) => m.name).join() === 'Gujarati,Hindi,English' && mediums.every((m) => m.isActive), J(mediums.map((m) => m.name)));
  const [GUJ, HIN, ENG] = mediums.map((m) => m._id);
  r = await call('GET', '/panel/selection/mediums', null, teacher);
  check('teacher can read mediums', r.s === 200 && r.j.data.total === 3);
  r = await call('POST', '/panel/selection/mediums', { name: 'Marathi' }, teacher);
  check('teacher cannot create a medium (403)', r.s === 403, r.s);
  r = await call('GET', '/panel/selection/mediums');
  check('mediums need login (401)', r.s === 401);

  // ================= medium CRUD =================
  r = await A('POST', '/selection/mediums', { name: 'Marathi', order: 4 });
  check('admin creates a medium', r.s === 201 && r.j.data.name === 'Marathi', J(r));
  const MAR = r.j.data._id;
  r = await A('POST', '/selection/mediums', { name: 'Marathi' });
  check('duplicate medium name -> 409', r.s === 409, r.s);
  r = await A('PUT', `/selection/mediums/${MAR}`, { name: 'Marathi (MH)', isActive: false });
  check('update medium (rename + deactivate)', r.s === 200 && r.j.data.name === 'Marathi (MH)' && r.j.data.isActive === false);
  r = await A('GET', '/selection/mediums?isActive=true');
  check('isActive filter hides deactivated medium', r.j.data.total === 3);
  r = await A('DELETE', `/selection/mediums/${MAR}`);
  check('unused medium can be deleted', r.s === 200);
  r = await A('DELETE', `/selection/mediums/${MAR}`);
  check('delete again -> 404', r.s === 404);

  // ================= boards (no parent/child) =================
  const gseb = (await A('GET', '/selection/boards')).j.data.items[0];
  r = await A('POST', '/selection/boards', { name: 'CBSE', parentBoard: gseb._id });
  check('board create ignores parentBoard (boards are independent)', r.s === 201 && !('parentBoard' in r.j.data) && !('parentBoard' in (await col('boards').findOne({ name: 'CBSE' }))), J(r.j.data));
  const cbse = r.j.data._id;
  r = await A('POST', '/selection/boards', { name: 'ICSE' });
  const icse = r.j.data._id;

  // ================= standard: one create for many boards =================
  r = await A('POST', '/selection/standards/bulk', { name: 'Standard 10', boards: [gseb._id, cbse] });
  check('bulk standard: created for BOTH boards', r.s === 201 && r.j.data.created.length === 2 && r.j.data.skipped.length === 0, J(r));
  const std10 = Object.fromEntries(r.j.data.created.map((s) => [String(s.board), s._id]));
  check('each standard belongs to its own board', !!std10[gseb._id] && !!std10[cbse] && std10[gseb._id] !== std10[cbse]);
  r = await A('POST', '/selection/standards/bulk', { name: 'Standard 10', boards: [gseb._id, cbse] });
  check('bulk standard again (exists everywhere) -> 409', r.s === 409, J(r));
  r = await A('POST', '/selection/standards/bulk', { name: 'Standard 10', boards: [gseb._id, cbse, icse] });
  check('bulk standard: existing boards skipped, new board created', r.s === 201 && r.j.data.created.length === 1 && r.j.data.skipped.length === 2 && r.j.data.skipped.every((s) => /exists/.test(s.reason)), J(r));
  r = await A('POST', '/selection/standards/bulk', { name: 'Standard 9', boards: [gseb._id, 'f'.repeat(24)] });
  check('bulk standard: unknown board -> 400 (nothing created)', r.s === 400 && (await col('standards').countDocuments({ name: 'Standard 9' })) === 0, J(r));
  r = await A('POST', '/selection/standards/bulk', { name: 'X', boards: [] });
  check('bulk standard: empty boards -> 400', r.s === 400);
  r = await A('POST', '/selection/standards/bulk', { name: 'X', boards: [gseb._id, gseb._id] });
  check('bulk standard: duplicate board ids -> 400', r.s === 400);
  r = await call('POST', '/panel/selection/standards/bulk', { name: 'Standard 8', boards: [gseb._id] }, teacher);
  check('bulk standard: teacher 403', r.s === 403);
  r = await A('GET', `/selection/standards?board=${cbse}`);
  check('standards listed per board', r.j.data.total === 1 && r.j.data.items[0].name === 'Standard 10' && r.j.data.items[0].board.name === 'CBSE', J(r.j.data));
  r = await A('POST', '/selection/standards', { name: 'Standard 10', board: cbse });
  check('single create still rejects duplicate in same board (409)', r.s === 409);

  // ================= subject: medium-wise =================
  const std = std10[gseb._id];
  r = await A('POST', '/selection/subjects', { name: 'Maths', standard: std });
  check('subject without medium -> 400', r.s === 400, J(r));
  r = await A('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: 'zzz' });
  check('subject with invalid medium id -> 400', r.s === 400);
  r = await A('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: 'e'.repeat(24) });
  check('subject with unknown medium -> 400', r.s === 400, J(r));
  r = await A('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: GUJ, marksOptions: [24, 50] });
  check('subject created with medium', r.s === 201 && r.j.data.medium === GUJ, J(r));
  const mathsGuj = r.j.data._id;
  r = await A('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: GUJ });
  check('same name + same medium -> 409', r.s === 409);
  r = await A('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: ENG, marksOptions: [100] });
  check('same name in another medium is allowed (separate subject)', r.s === 201);
  const mathsEng = r.j.data._id;
  r = await A('GET', `/selection/subjects?standard=${std}`);
  check('subject list populates medium name', r.j.data.total === 2 && r.j.data.items.every((s) => s.medium && s.medium.name), J(r.j.data.items.map((s) => s.medium)));
  r = await A('GET', `/selection/subjects?standard=${std}&medium=${GUJ}`);
  check('filter subjects by medium', r.j.data.total === 1 && r.j.data.items[0]._id === mathsGuj);
  r = await A('PUT', `/selection/subjects/${mathsGuj}`, { name: 'Maths A', marksOptions: [35], medium: HIN });
  const after = await col('subjects').findOne({ _id: oid(mathsGuj) });
  check('subject edit works but medium can NOT be changed', r.s === 200 && after.name === 'Maths A' && String(after.medium) === GUJ && J(after.marksOptions) === J([35]), J(after));
  await A('PUT', `/selection/subjects/${mathsGuj}`, { name: 'Maths' });

  // ---- bulk subject ----
  r = await A('POST', '/selection/subjects/bulk', { name: 'Science', standard: std, mediums: [GUJ, HIN, ENG], marksOptions: [50] });
  check('bulk subject: created in all 3 mediums', r.s === 201 && r.j.data.created.length === 3 && r.j.data.created.every((s) => J(s.marksOptions) === J([50])), J(r));
  r = await A('POST', '/selection/subjects/bulk', { name: 'Science', standard: std, mediums: [GUJ, HIN] });
  check('bulk subject again -> 409', r.s === 409);
  r = await A('POST', '/selection/subjects/bulk', { name: 'Science', standard: std, mediums: [GUJ, MAR] });
  check('bulk subject with deleted medium -> 400', r.s === 400, J(r));
  const mar2 = (await A('POST', '/selection/mediums', { name: 'Urdu' })).j.data._id;
  r = await A('POST', '/selection/subjects/bulk', { name: 'Science', standard: std, mediums: [GUJ, mar2] });
  check('bulk subject: existing skipped, new medium created', r.s === 201 && r.j.data.created.length === 1 && r.j.data.skipped.length === 1 && r.j.data.skipped[0].medium === 'Gujarati', J(r));
  r = await A('POST', '/selection/subjects/bulk', { name: 'X', standard: 'a'.repeat(24), mediums: [GUJ] });
  check('bulk subject: unknown standard -> 400', r.s === 400);
  r = await A('POST', '/selection/subjects/bulk', { name: 'X', standard: std, mediums: [] });
  check('bulk subject: empty mediums -> 400', r.s === 400);
  r = await call('POST', '/panel/selection/subjects/bulk', { name: 'X', standard: std, mediums: [GUJ] }, teacher);
  check('bulk subject: teacher 403', r.s === 403);

  // ================= delete protections =================
  r = await A('DELETE', `/selection/mediums/${GUJ}`);
  check('medium in use cannot be deleted (409)', r.s === 409 && /subjects/.test(r.j.message), J(r));
  r = await A('DELETE', `/selection/standards/${std}`);
  check('standard with subjects cannot be deleted (409)', r.s === 409);

  // ================= question carries medium =================
  const ch = (await A('POST', '/selection/chapters', { name: 'Ch 1', subject: mathsGuj })).j.data._id;
  const chEng = (await A('POST', '/selection/chapters', { name: 'Ch 1', subject: mathsEng })).j.data._id;
  const mk = (chapter, text) => A('POST', '/questions', { type: 'MCQ', text, chapter, correctAnswer: 'a', wrongAnswers: ['b', 'c', 'd'] });
  r = await mk(ch, 'Gujarati medium question');
  check('question gets board/standard/MEDIUM/subject from its chapter', r.s === 201 && r.j.data.medium.name === 'Gujarati' && r.j.data.subject.name === 'Maths' && r.j.data.standard.name === 'Standard 10', J(r.j.data));
  await mk(chEng, 'English medium question');
  r = await A('GET', `/questions?medium=${ENG}`);
  check('questions filter by medium', r.j.data.total === 1 && r.j.data.items[0].text === 'English medium question');
  r = await A('GET', `/questions?standard=${std}`);
  check('both mediums visible when only standard filtered', r.j.data.total === 2);

  // ================= app selection =================
  const s = await call('POST', '/app/auth/send-otp', { mobile: '9855000001', role: 'PARENT' });
  const app = (await call('POST', '/app/auth/verify-otp', { mobile: '9855000001', otp: s.j.data.devOtp })).j.data.token;
  r = await call('GET', '/app/mediums');
  check('app mediums need token (401)', r.s === 401);
  r = await call('GET', '/app/mediums', null, app);
  const am = Object.fromEntries(r.j.data.map((m) => [m.name, m]));
  check('app mediums: default board counts subjects per medium (Gujarati 2, Hindi 1, English 2, Urdu 1 inactive?)', r.s === 200 && am.Gujarati.subjectCount === 2 && am.Hindi.subjectCount === 1 && am.English.subjectCount === 2 && am.Urdu.subjectCount === 1, J(r.j.data));
  r = await call('GET', `/app/mediums?board=${cbse}`, null, app);
  check('app mediums for another board: counts 0', r.j.data.every((m) => m.subjectCount === 0), J(r.j.data));
  await A('PUT', `/selection/mediums/${mar2}`, { isActive: false });
  r = await call('GET', '/app/mediums', null, app);
  check('inactive medium hidden in app', !r.j.data.some((m) => m.name === 'Urdu'));
  r = await call('GET', `/app/standards?medium=${HIN}`, null, app);
  check('app standards filtered by medium (only standards having subjects in it)', r.j.data.length === 1 && r.j.data[0].id === std, J(r.j.data));
  r = await call('GET', `/app/standards?board=${cbse}&medium=${GUJ}`, null, app);
  check('app standards: board without subjects in medium -> empty', r.j.data.length === 0, J(r.j.data));
  r = await call('GET', `/app/standards?board=${cbse}`, null, app);
  check('app standards without medium filter still list board standards', r.j.data.length === 1);
  r = await call('GET', `/app/subjects?standard=${std}&medium=${GUJ}`, null, app);
  check('app subjects by standard + medium (with medium info)', r.s === 200 && r.j.data.every((x) => x.medium.name === 'Gujarati') && r.j.data.map((x) => x.name).sort().join() === 'Maths,Science', J(r.j.data));
  r = await call('GET', `/app/subjects?standard=${std}`, null, app);
  check('app subjects without medium = all mediums', r.j.data.length === 6 || r.j.data.length === 5, r.j.data.length);

  // ================= test attempt remembers medium =================
  const kid = (await (async () => { await call('PUT', '/app/me', { name: 'Parent' }, app); return call('POST', '/app/profiles', { name: 'Kid' }, app); })()).j.data.id;
  await A('PUT', `/selection/subjects/${mathsGuj}`, { marksOptions: [1] });
  r = await call('POST', '/app/tests/start', { profileId: kid, subjectId: mathsGuj, chapterIds: [ch], totalMarks: 1 }, app);
  check('test meta stores mediumName', r.s === 201 && r.j.data.meta.mediumName === 'Gujarati' && r.j.data.meta.subjectName === 'Maths', J(r));

  // ================= legacy data upgrade =================
  const { ensureDefaults } = require(path.join(ROOT, 'src/modules/selection/defaults'));
  await col('subjects').createIndex({ standard: 1, name: 1 }, { unique: true, name: 'standard_1_name_1', partialFilterExpression: { name: 'Legacy Subject' } });
  check('old-style unique index exists before the upgrade', (await col('subjects').indexes()).some((i) => i.name === 'standard_1_name_1'));
  const legacyStd = (await A('POST', '/selection/standards', { name: 'Legacy Std', board: icse })).j.data._id;
  const legacySubj = await col('subjects').insertOne({ name: 'Legacy Subject', standard: oid(legacyStd), marksOptions: [], isActive: true, createdAt: new Date(), updatedAt: new Date() });
  const legacyCh = await col('chapters').insertOne({ name: 'LC', subject: legacySubj.insertedId, order: 0, isActive: true, createdAt: new Date(), updatedAt: new Date() });
  const legacyQ = await col('questions').insertOne({ type: 'MCQ', text: 'legacy', textKey: 'legacy', options: [{ _id: oid('a'.repeat(24)), text: 'x' }, { _id: oid('b'.repeat(24)), text: 'y' }], correctOptionId: oid('a'.repeat(24)), marks: 1, board: oid(icse), standard: oid(legacyStd), subject: legacySubj.insertedId, chapter: legacyCh.insertedId, source: 'MANUAL', isActive: true });
  await col('boards').updateOne({ name: 'ICSE' }, { $set: { parentBoard: oid(cbse) } });
  await ensureDefaults();
  const gujDoc = await col('media').findOne({ name: 'Gujarati' });
  const ls = await col('subjects').findOne({ _id: legacySubj.insertedId });
  const lq = await col('questions').findOne({ _id: legacyQ.insertedId });
  check('legacy subject (no medium) upgraded to Gujarati', String(ls.medium) === String(gujDoc._id), J(ls));
  check('legacy question gets its subject medium', String(lq.medium) === String(gujDoc._id), J(lq));
  check('legacy board.parentBoard field removed', !('parentBoard' in (await col('boards').findOne({ name: 'ICSE' }))));
  const idx = (await col('subjects').indexes()).map((i) => i.name);
  check('old unique index {standard,name} dropped; new {standard,medium,name} present', !idx.includes('standard_1_name_1') && idx.includes('standard_1_medium_1_name_1'), J(idx));
  check('defaults are idempotent (still exactly 3 default mediums + extras)', (await col('media').countDocuments({ name: { $in: ['Gujarati', 'Hindi', 'English'] } })) === 3);
  r = await A('POST', '/selection/subjects', { name: 'Legacy Subject', standard: legacyStd, medium: ENG });
  check('after upgrade the same subject name can exist in another medium', r.s === 201, J(r));

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
