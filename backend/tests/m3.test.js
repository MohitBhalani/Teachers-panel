const B = 'http://localhost:5070/api/panel';
let pass = 0, fail = 0;
const call = async (method, path, body, token) => {
  const r = await fetch(B + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = {}; try { j = await r.json(); } catch {}
  return { s: r.status, j };
};
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + extra}`); };

(async () => {
  const a = (await call('POST', '/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  const boards = (await call('GET', '/selection/boards', null, a)).j.data;
  check('default limit/page applied (query defaults)', boards.limit === 100 && boards.page === 1, JSON.stringify([boards.limit, boards.page]));
  const bid = boards.items[0]._id;
  const std = (await call('POST', '/selection/standards', { name: 'Std 10', board: bid }, a)).j.data._id;
  const MED = (await call('GET', '/selection/mediums', null, a)).j.data.items[0]._id;
  const sub = (await call('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: MED, marksOptions: [24, 50, 100] }, a)).j.data._id;
  const ch = (await call('POST', '/selection/chapters', { name: 'Ch 1', subject: sub }, a)).j.data._id;
  const ch2 = (await call('POST', '/selection/chapters', { name: 'Ch 2', subject: sub }, a)).j.data._id;

  // teachers
  const mk = async (name, email, perms) => (await call('POST', '/teachers', { name, email, password: 'pass1234', permissions: perms }, a)).j.data._id;
  const t1id = await mk('Teacher NoPerm', 'np@t.com', ['questions.create']);
  const t2id = await mk('Teacher EditOnly', 'eo@t.com', ['questions.create', 'questions.edit']);
  const t3id = await mk('Teacher DelOnly', 'do@t.com', ['questions.create', 'questions.delete']);
  const login = async (e) => (await call('POST', '/auth/login', { email: e, password: 'pass1234' })).j.data.token;
  const [t1, t2, t3] = [await login('np@t.com'), await login('eo@t.com'), await login('do@t.com')];

  // --- create MCQ ---
  const mcq = { type: 'MCQ', text: 'Capital of Gujarat?', chapter: ch, marks: 2, correctAnswer: 'Gandhinagar', wrongAnswers: ['Surat', 'Rajkot', 'Vadodara'] };
  let r = await call('POST', '/questions', mcq, t1);
  check('teacher WITHOUT permission can create', r.s === 201, JSON.stringify(r.j));
  const q1 = r.j.data;
  check('derived board/standard/subject from chapter', q1.board._id === bid && q1.standard._id === std && q1.subject._id === sub);
  check('4 options, correctOptionId matches correct text', q1.options.length === 4 && q1.options.find((o) => o._id === q1.correctOptionId).text === 'Gandhinagar');
  check('correctAnswer / wrongAnswers formatted', q1.correctAnswer === 'Gandhinagar' && q1.wrongAnswers.length === 3);
  check('createdBy is teacher', q1.createdBy.name === 'Teacher NoPerm');

  // --- validation ---
  r = await call('POST', '/questions', { ...mcq, text: 'Another one?', wrongAnswers: ['A', 'B'] }, a);
  check('MCQ with 2 wrong answers rejected', r.s === 400, r.s);
  r = await call('POST', '/questions', { ...mcq, text: 'Another one?', wrongAnswers: ['Surat', 'surat', 'X'] }, a);
  check('duplicate answers (case-insens) rejected', r.s === 400, r.s + JSON.stringify(r.j));
  r = await call('POST', '/questions', { ...mcq, text: 'Another one?', wrongAnswers: ['Gandhinagar', 'X', 'Y'] }, a);
  check('wrong answer equal to correct rejected', r.s === 400, r.s);
  r = await call('POST', '/questions', { ...mcq, text: '  capital   of GUJARAT?  ' }, a);
  check('duplicate question text (normalized) -> 409', r.s === 409, r.s);
  r = await call('POST', '/questions', { ...mcq, text: 'Same text other chapter?', chapter: ch2 }, a);
  const sameOtherChapter = (await call('POST', '/questions', { ...mcq, text: 'Capital of Gujarat?', chapter: ch2 }, a));
  check('same text allowed in a different chapter', sameOtherChapter.s === 201, sameOtherChapter.s);
  r = await call('POST', '/questions', { ...mcq, text: 'Bad chapter', chapter: 'a'.repeat(24) }, a);
  check('non-existent chapter -> 400', r.s === 400, r.s);
  r = await call('POST', '/questions', { ...mcq, text: 'Marks ignored', marks: 99 }, a);
  check('marks input is ignored - every question is worth 1 mark', r.s === 201 && r.j.data.marks === 1, JSON.stringify(r.j));
  r = await call('POST', '/questions', { ...mcq, type: 'IMAGE' }, a);
  check('unknown type rejected', r.s === 400, r.s);

  // --- fill blank + true/false ---
  r = await call('POST', '/questions', { type: 'FILL_BLANK', text: 'Sun rises in the ____.', chapter: ch, correctAnswer: 'East', wrongAnswers: ['West', 'North', 'South'] }, a);
  check('fill in the blank created', r.s === 201 && r.j.data.type === 'FILL_BLANK', r.s);
  r = await call('POST', '/questions', { type: 'TRUE_FALSE', text: 'The sun is a star.', chapter: ch, correctAnswer: 'true' }, a);
  const tf = r.j.data;
  check('true/false created with 2 options', r.s === 201 && tf.options.length === 2 && tf.correctAnswer === 'True' && tf.wrongAnswers[0] === 'False', JSON.stringify(r.j));
  r = await call('POST', '/questions', { type: 'TRUE_FALSE', text: 'Moon is bigger than Sun.', chapter: ch, correctAnswer: 'False', wrongAnswers: ['junk'] }, a);
  check('true/false False + stray wrongAnswers ignored', r.s === 201 && r.j.data.options.length === 2 && r.j.data.correctAnswer === 'False', JSON.stringify(r.j));
  r = await call('POST', '/questions', { type: 'TRUE_FALSE', text: 'Invalid tf answer?', chapter: ch, correctAnswer: 'Maybe' }, a);
  check('true/false invalid correctAnswer rejected', r.s === 400, r.s);

  // --- list / filters / search ---
  r = await call('GET', `/questions?chapter=${ch}`, null, t1);
  check('list by chapter', r.s === 200 && r.j.data.total === 5, r.j.data && r.j.data.total);
  r = await call('GET', '/questions?type=TRUE_FALSE', null, t1);
  check('filter by type', r.j.data.total === 2, r.j.data.total);
  r = await call('GET', '/questions?search=gujarat', null, t1);
  check('search text', r.j.data.total === 2, r.j.data.total);
  r = await call('GET', '/questions?mine=true', null, t1);
  check('mine=true only own', r.j.data.total === 1, r.j.data.total);
  r = await call('GET', '/questions?limit=2&page=2', null, a);
  check('pagination', r.j.data.items.length === 2 && r.j.data.total === 7, JSON.stringify([r.j.data.items.length, r.j.data.total]));

  // --- permissions: edit ---
  const upd = { ...mcq, text: 'Capital of Gujarat state?', wrongAnswers: ['Surat', 'Rajkot', 'Vadodara'] };
  r = await call('PUT', `/questions/${q1._id}`, upd, t1);
  check('teacher WITHOUT edit permission cannot edit (even own)', r.s === 403, r.s);
  r = await call('PUT', `/questions/${q1._id}`, upd, t3);
  check('delete-only teacher cannot edit', r.s === 403, r.s);
  r = await call('PUT', `/questions/${q1._id}`, upd, t2);
  check('edit-permission teacher can edit ANY question', r.s === 200 && r.j.data.text === upd.text, r.s);
  check('editing preserves option ids for unchanged answers', r.j.data.options.map((o) => o._id).sort().join() === q1.options.map((o) => o._id).sort().join());
  check('createdBy unchanged after edit', r.j.data.createdBy.name === 'Teacher NoPerm');
  r = await call('PUT', `/questions/${q1._id}`, { ...upd, correctAnswer: 'Ahmedabad' }, a);
  check('admin edits correct answer', r.s === 200 && r.j.data.correctAnswer === 'Ahmedabad' && r.j.data.wrongAnswers.length === 3, r.s);
  r = await call('PUT', `/questions/${q1._id}`, { type: 'TRUE_FALSE', text: upd.text, chapter: ch, correctAnswer: 'True' }, a);
  check('edit can change type to TRUE_FALSE', r.s === 200 && r.j.data.options.length === 2, r.s);
  r = await call('PUT', `/questions/${q1._id}`, { ...upd, text: 'Moon is bigger than Sun.', correctAnswer: 'X1', wrongAnswers: ['X2', 'X3', 'X4'] }, a);
  check('edit into duplicate text -> 409', r.s === 409, r.s);
  r = await call('PUT', `/questions/${'b'.repeat(24)}`, upd, a);
  check('edit missing question -> 404', r.s === 404, r.s);

  // --- permissions: delete ---
  r = await call('DELETE', `/questions/${q1._id}`, null, t1);
  check('teacher WITHOUT delete permission cannot delete', r.s === 403, r.s);
  r = await call('DELETE', `/questions/${q1._id}`, null, t2);
  check('edit-only teacher cannot delete', r.s === 403, r.s);
  r = await call('DELETE', `/questions/${q1._id}`, null, t3);
  check('delete-permission teacher can delete', r.s === 200, r.s);
  r = await call('GET', `/questions/${q1._id}`, null, a);
  check('deleted question gone (404)', r.s === 404, r.s);

  // --- permission revoke takes effect immediately ---
  await call('PUT', `/teachers/${t2id}`, { permissions: ['questions.create'] }, a);
  const some = (await call('GET', '/questions?limit=1', null, a)).j.data.items[0];
  r = await call('PUT', `/questions/${some._id}`, { type: some.type, text: some.text, chapter: some.chapter._id, correctAnswer: some.correctAnswer, wrongAnswers: some.wrongAnswers.length === 3 ? some.wrongAnswers : undefined }, t2);
  check('revoked edit permission applies immediately (same token)', r.s === 403, r.s);

  // --- chapter delete blocked while questions exist ---
  r = await call('DELETE', `/selection/chapters/${ch}`, null, a);
  check('chapter with questions cannot be deleted', r.s === 409, r.s);

  // --- dashboard ---
  r = await call('GET', '/dashboard', null, a);
  check('dashboard counts', r.s === 200 && r.j.data.questions === 6 && r.j.data.teachers === 3 && r.j.data.byType.TRUE_FALSE >= 1, JSON.stringify(r.j));
  r = await call('GET', '/dashboard', null, t1);
  check('teacher dashboard hides teacher count', r.s === 200 && r.j.data.teachers === null, JSON.stringify(r.j));

  // --- auth required ---
  r = await call('GET', '/questions');
  check('questions require auth', r.s === 401, r.s);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
