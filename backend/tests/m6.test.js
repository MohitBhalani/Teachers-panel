const mongoose = require('mongoose');
const B = 'http://localhost:5073/api';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 400)}`); };
const call = async (method, path, body, token) => {
  const r = await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const J = (x) => JSON.stringify(x);
const oid = (s) => new mongoose.Types.ObjectId(s);
const appLogin = async (mobile, role, name) => {
  const s = await call('POST', '/app/auth/send-otp', { mobile, role });
  const v = (await call('POST', '/app/auth/verify-otp', { mobile, otp: s.j.data.devOtp })).j.data;
  if (name) await call('PUT', '/app/me', { name }, v.token);
  return v.token;
};
const snap = async (id) => mongoose.connection.collection('testattempts').findOne({ _id: oid(id) });

(async () => {
  await mongoose.connect(process.env.MONGO_URI);

  // ================= panel data =================
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  const P = (m, p, b) => call(m, '/panel' + p, b, admin);
  const bid = (await P('GET', '/selection/boards')).j.data.items[0]._id;
  const std = (await P('POST', '/selection/standards', { name: 'Std 10', board: bid })).j.data._id;
  const stdOff = (await P('POST', '/selection/standards', { name: 'Std 11', board: bid, isActive: false })).j.data._id;
  const MED = (await P('GET', '/selection/mediums')).j.data.items[0]._id;
  const maths = (await P('POST', '/selection/subjects', { name: 'Maths', standard: std, medium: MED, marksOptions: [10, 25, 60] })).j.data._id;
  await P('POST', '/selection/subjects', { name: 'Hidden Subj', standard: std, medium: MED, marksOptions: [10], isActive: false });
  const sci = (await P('POST', '/selection/subjects', { name: 'Science', standard: std, medium: MED, marksOptions: [100] })).j.data._id;
  const odd = (await P('POST', '/selection/subjects', { name: 'Odd', standard: std, medium: MED, marksOptions: [3] })).j.data._id;
  const c1 = (await P('POST', '/selection/chapters', { name: 'C1', subject: maths, order: 1 })).j.data._id;
  const c2 = (await P('POST', '/selection/chapters', { name: 'C2', subject: maths, order: 2 })).j.data._id;
  const c3 = (await P('POST', '/selection/chapters', { name: 'C3 inactive', subject: maths, order: 3, isActive: false })).j.data._id;
  const sc1 = (await P('POST', '/selection/chapters', { name: 'S1', subject: sci })).j.data._id;
  const oc1 = (await P('POST', '/selection/chapters', { name: 'O1', subject: odd })).j.data._id;

  const mkQ = async (chapter, text, marks, type = 'MCQ', extra = {}) => {
    const body = type === 'TRUE_FALSE'
      ? { type, text, chapter, marks, correctAnswer: 'True', ...extra }
      : { type, text, chapter, marks, correctAnswer: `${text} RIGHT`, wrongAnswers: [`${text} w1`, `${text} w2`, `${text} w3`], ...extra };
    const r = await P('POST', '/questions', body);
    if (r.s !== 201) throw new Error('question create failed ' + J(r));
    // the API always stores marks = 1; to test exact-marks papers we raise some marks directly in the DB
    if (marks !== 1) await mongoose.connection.collection('questions').updateOne({ _id: oid(r.j.data._id) }, { $set: { marks } });
    return r.j.data;
  };
  const qs = {};
  for (let i = 1; i <= 12; i++) qs[`c1m${i}`] = await mkQ(c1, `C1 mcq ${i}`, 1);
  for (let i = 1; i <= 3; i++) qs[`c1f${i}`] = await mkQ(c1, `C1 fill ${i} ____`, 2, 'FILL_BLANK');
  await mkQ(c1, 'C1 inactive question', 1, 'MCQ', { isActive: false });
  for (let i = 1; i <= 10; i++) qs[`c2m${i}`] = await mkQ(c2, `C2 mcq ${i}`, 1);
  for (let i = 1; i <= 2; i++) qs[`c2t${i}`] = await mkQ(c2, `C2 tf ${i}`, 5, 'TRUE_FALSE');
  await mkQ(c3, 'C3 hidden chapter q', 1);
  for (let i = 1; i <= 3; i++) await mkQ(sc1, `S1 q${i}`, 1);
  await mkQ(oc1, 'O1 q1', 2); await mkQ(oc1, 'O1 q2', 2);

  // ================= app users =================
  const tA = await appLogin('9811000001', 'PARENT', 'Parent A');
  const aarav = (await call('POST', '/app/profiles', { name: 'Aarav' }, tA)).j.data.id;
  const diya = (await call('POST', '/app/profiles', { name: 'Diya' }, tA)).j.data.id;
  const tB = await appLogin('9811000002', 'PARENT', 'Parent B');
  const zoya = (await call('POST', '/app/profiles', { name: 'Zoya' }, tB)).j.data.id;
  const tC = await appLogin('9811000003', 'CHILD', 'Kabir');
  const kabirProfile = (await call('GET', '/app/profiles', null, tC)).j.data[0].id;

  // ================= auth required =================
  for (const [m, p] of [['GET', '/app/boards'], ['GET', '/app/mediums'], ['GET', '/app/standards'], ['GET', `/app/subjects?standard=${std}`], ['GET', `/app/chapters?subject=${maths}`],
    ['POST', '/app/tests/start'], ['GET', '/app/results'], ['GET', `/app/tests/${bid}`]]) {
    const r = await call(m, p, m === 'POST' ? {} : null);
    check(`${m} ${p.split('?')[0]} requires app token`, r.s === 401, r.s);
  }
  let r = await call('GET', '/app/boards', null, admin);
  check('panel token rejected on app content API', r.s === 401, r.s);

  // ================= selection =================
  r = await call('GET', '/app/boards', null, tA);
  check('boards: GSEB default', r.s === 200 && r.j.data[0].name === 'GSEB' && r.j.data[0].isDefault === true, J(r));
  r = await call('GET', '/app/mediums', null, tA);
  check('mediums: Gujarati, Hindi, English with subject counts for the default board', r.s === 200 && r.j.data.map((m) => m.name).join() === 'Gujarati,Hindi,English' && r.j.data[0].subjectCount === 3 && r.j.data[1].subjectCount === 0, J(r));
  r = await call('GET', '/app/standards', null, tA);
  check('standards default board, inactive hidden', r.s === 200 && r.j.data.length === 1 && r.j.data[0].name === 'Std 10', J(r));
  r = await call('GET', `/app/standards?board=${bid}`, null, tA);
  check('standards by board id', r.j.data.length === 1);
  r = await call('GET', `/app/subjects?standard=${std}`, null, tA);
  const subs = Object.fromEntries(r.j.data.map((s) => [s.name, s]));
  check('subjects: inactive hidden', !subs['Hidden Subj'] && !!subs.Maths && !!subs.Science, J(r.j.data.map((s) => s.name)));
  check('Maths questionCount = 27 (active questions in active chapters)', subs.Maths.questionCount === 27, J(subs.Maths));
  check('Maths availableMarks = 38 (active only)', subs.Maths.availableMarks === 18 + 20, J(subs.Maths));
  check('Maths marksOptions availability [10 ok,25 ok,60 no]', J(subs.Maths.marksOptions) === J([{ marks: 10, available: true }, { marks: 25, available: true }, { marks: 60, available: false }]), J(subs.Maths.marksOptions));
  check('Science 100 marks unavailable', subs.Science.marksOptions[0].available === false);
  r = await call('GET', `/app/chapters?subject=${maths}`, null, tA);
  check('chapters: inactive hidden, ordered, counts', r.j.data.length === 2 && r.j.data[0].name === 'C1' && r.j.data[0].questionCount === 15 && r.j.data[0].availableMarks === 18 && r.j.data[1].questionCount === 12 && r.j.data[1].availableMarks === 20, J(r.j.data));
  r = await call('GET', '/app/subjects', null, tA);
  check('subjects needs standard param', r.s === 400, r.s);

  // ================= start: validations =================
  const start = (token, body) => call('POST', '/app/tests/start', body, token);
  const base = { profileId: aarav, subjectId: maths, chapterIds: [c1, c2], totalMarks: 10 };
  r = await start(tA, { ...base, totalMarks: 15 });
  check('marks not in subject options -> 400', r.s === 400 && /15/.test(r.j.message), J(r));
  r = await start(tA, { ...base, chapterIds: [] });
  check('empty chapterIds -> 400', r.s === 400, r.s);
  r = await start(tA, { ...base, chapterIds: [c1, sc1] });
  check('chapter of another subject -> 400', r.s === 400, J(r));
  r = await start(tA, { ...base, chapterIds: [c3] });
  check('inactive chapter -> 400', r.s === 400, J(r));
  r = await start(tA, { ...base, profileId: zoya });
  check("someone else's profile -> 404", r.s === 404, J(r));
  r = await start(tA, { ...base, subjectId: bid });
  check('unknown subject -> 404', r.s === 404, r.s);
  r = await start(tA, { ...base, chapterIds: [c1], totalMarks: 25 });
  check('not enough marks in chapter (18<25) -> 400 mentions 18', r.s === 400 && /18/.test(r.j.message) && r.j.availableMarks === 18, J(r));
  r = await start(tA, { ...base, totalMarks: 60 });
  check('60 marks but only 38 available -> 400', r.s === 400 && r.j.availableMarks === 38, J(r));
  r = await start(tA, { ...base, subjectId: sci, chapterIds: [sc1], totalMarks: 100 });
  check('Science 100 marks -> 400', r.s === 400, J(r));
  r = await start(tA, { ...base, subjectId: odd, chapterIds: [oc1], totalMarks: 3 });
  check('unreachable exact marks (2+2 for 3) -> 400', r.s === 400 && /match/.test(r.j.message), J(r));
  r = await start(tA, { ...base, totalMarks: 10.5 });
  check('non-integer marks -> 400', r.s === 400, r.s);

  // ================= start: paper properties =================
  const sets = new Set(), orders = new Set(), idxSeen = new Set();
  const tfOrders = new Set();
  let sumsOk = true, noLeak = true, distinctOk = true, tfOk = true, optCountOk = true;
  const attempts10 = [];
  for (let i = 0; i < 25; i++) {
    r = await start(tA, base);
    if (r.s !== 201) { check('start OK', false, J(r)); break; }
    const d = r.j.data; attempts10.push(d.attemptId);
    const sum = d.questions.reduce((s, q) => s + q.marks, 0);
    if (sum !== 10) sumsOk = false;
    if (new Set(d.questions.map((q) => q.questionId)).size !== d.questions.length) distinctOk = false;
    if (/correctOptionId|isCorrect|isSelected/.test(J(d))) noLeak = false;
    sets.add(d.questions.map((q) => q.questionId).sort().join());
    orders.add(d.questions.map((q) => q.questionId).join());
    for (const q of d.questions) {
      if (q.type === 'MCQ' && q.options.length !== 4) optCountOk = false;
      if (q.type === 'TRUE_FALSE') {
        if (J(q.options.map((o) => o.text).sort()) !== J(['False', 'True'])) tfOk = false;
        tfOrders.add(q.options.map((o) => o.text).join());
      }
    }
    const s = await snap(d.attemptId);
    for (const q of s.questions) if (q.type === 'MCQ') idxSeen.add(q.options.findIndex((o) => String(o._id) === String(q.correctOptionId)));
  }
  check('25 papers: every one sums to EXACTLY 10 marks', sumsOk);
  check('no duplicate question inside a paper', distinctOk);
  check('start response never leaks correct answer', noLeak);
  check('papers are random (>=5 distinct question sets)', sets.size >= 5, sets.size);
  check('question order shuffled (>=5 distinct orders)', orders.size >= 5, orders.size);
  check('correct answer lands in ALL 4 positions across papers (shuffle)', idxSeen.size === 4, [...idxSeen].join());
  check('MCQ has 4 options', optCountOk);
  check('TRUE_FALSE has exactly True + False', tfOk);
  check('TRUE_FALSE options are SHUFFLED too (both orders appear)', tfOrders.size === 2, [...tfOrders].join(' | '));

  r = await start(tA, { ...base, totalMarks: 25 });
  check('25 marks paper from 2 chapters sums to 25', r.s === 201 && r.j.data.questions.reduce((s, q) => s + q.marks, 0) === 25, J(r).slice(0, 200));
  const only = await start(tA, { ...base, chapterIds: [c1] });
  const c1ids = new Set(Object.values(qs).filter((q) => q.chapter._id === c1).map((q) => q._id));
  check('single chapter paper only has that chapter questions', only.s === 201 && only.j.data.questions.every((q) => c1ids.has(q.questionId)));
  check('meta: names stored', only.j.data.meta.subjectName === 'Maths' && only.j.data.meta.chapterNames.join() === 'C1' && only.j.data.meta.boardName === 'GSEB', J(only.j.data.meta));

  // ================= answer / submit / result =================
  const baseX = { ...base, totalMarks: 25 };
  const X = (await start(tA, baseX)).j.data;
  const xs = await snap(X.attemptId);
  const correctOf = Object.fromEntries(xs.questions.map((q) => [String(q.question), String(q.correctOptionId)]));
  const wrongOf = (q) => q.options.find((o) => o.id !== correctOf[q.questionId]).id;
  const Q = X.questions;
  const ans = (token, id, body) => call('PUT', `/app/tests/${id}/answer`, body, token);

  r = await ans(tA, X.attemptId, { questionId: Q[0].questionId, optionId: Q[1].options[0].id });
  check('option from a different question -> 400', r.s === 400, J(r));
  r = await ans(tA, X.attemptId, { questionId: bid, optionId: Q[0].options[0].id });
  check('question not in test -> 400', r.s === 400, J(r));
  r = await ans(tA, X.attemptId, { questionId: Q[0].questionId });
  check('optionId key required -> 400', r.s === 400, r.s);
  r = await ans(tB, X.attemptId, { questionId: Q[0].questionId, optionId: Q[0].options[0].id });
  check("other user cannot answer my test (404)", r.s === 404, r.s);
  r = await call('GET', `/app/tests/${X.attemptId}`, null, tB);
  check("other user cannot read my test (404)", r.s === 404, r.s);

  // q0 wrong->correct, q1 correct, q2 correct, q3 wrong, q4 wrong, q5 correct via submit(bulk), q6 answered then cleared, rest untouched
  await ans(tA, X.attemptId, { questionId: Q[0].questionId, optionId: wrongOf(Q[0]) });
  r = await ans(tA, X.attemptId, { questionId: Q[0].questionId, optionId: correctOf[Q[0].questionId] });
  check('answer saved/changed', r.s === 200 && r.j.data.selectedOptionId === correctOf[Q[0].questionId], J(r));
  await ans(tA, X.attemptId, { questionId: Q[1].questionId, optionId: correctOf[Q[1].questionId] });
  await ans(tA, X.attemptId, { questionId: Q[2].questionId, optionId: correctOf[Q[2].questionId] });
  await ans(tA, X.attemptId, { questionId: Q[3].questionId, optionId: wrongOf(Q[3]) });
  await ans(tA, X.attemptId, { questionId: Q[4].questionId, optionId: wrongOf(Q[4]) });
  await ans(tA, X.attemptId, { questionId: Q[6].questionId, optionId: Q[6].options[0].id });
  r = await ans(tA, X.attemptId, { questionId: Q[6].questionId, optionId: null });
  check('answer can be cleared with null', r.s === 200 && r.j.data.selectedOptionId === null, J(r));

  r = await call('GET', `/app/tests/${X.attemptId}`, null, tA);
  check('resume: GET test shows saved selections, same order, no leak', r.s === 200
    && r.j.data.questions.map((q) => q.questionId).join() === Q.map((q) => q.questionId).join()
    && r.j.data.questions[0].selectedOptionId === correctOf[Q[0].questionId]
    && r.j.data.questions[6].selectedOptionId === null
    && !/correctOptionId|isCorrect/.test(J(r.j.data)), J(r).slice(0, 200));
  r = await call('GET', `/app/tests/${X.attemptId}/result`, null, tA);
  check('result before submit -> 409', r.s === 409, r.s);

  // bulk-invalid submit must not submit
  r = await call('POST', `/app/tests/${X.attemptId}/submit`, { answers: [{ questionId: Q[5].questionId, optionId: Q[0].options[0].id }] }, tA);
  check('submit with invalid bulk answer -> 400', r.s === 400, J(r));
  r = await call('GET', `/app/tests/${X.attemptId}`, null, tA);
  check('failed submit leaves test IN_PROGRESS', r.s === 200 && r.j.data.status === 'IN_PROGRESS', J(r).slice(0, 150));
  r = await call('POST', `/app/tests/${X.attemptId}/submit`, { answers: [{ questionId: Q[5].questionId, optionId: correctOf[Q[5].questionId] }] }, tB);
  check('other user cannot submit my test (404)', r.s === 404, r.s);

  r = await call('POST', `/app/tests/${X.attemptId}/submit`, { answers: [{ questionId: Q[5].questionId, optionId: correctOf[Q[5].questionId] }] }, tA);
  check('submit OK', r.s === 200 && r.j.data.questions.length === Q.length, J(r).slice(0, 200));
  const res = r.j.data;
  const correctIdx = [0, 1, 2, 5];
  const expScore = correctIdx.reduce((s, i) => s + Q[i].marks, 0);
  const expUn = Q.length - 6; // q0,1,2,5 correct + q3,q4 wrong => 6 answered
  check('score = marks of correct answers', res.score === expScore, `${res.score} vs ${expScore}`);
  check('counts correct/wrong/unanswered', res.correctCount === 4 && res.wrongCount === 2 && res.unansweredCount === expUn, J([res.correctCount, res.wrongCount, res.unansweredCount, expUn]));
  check('percentage = score/total*100', res.percentage === Math.round((expScore / 25) * 10000) / 100, res.percentage);
  check('totalMarks + status + submittedAt', res.totalMarks === 25 && !!res.submittedAt);
  check('result question order == served order', res.questions.map((q) => q.questionId).join() === Q.map((q) => q.questionId).join());
  check('RESULT OPTION ORDER == TEST OPTION ORDER (no re-shuffle) for every question', res.questions.every((q, i) => q.options.map((o) => o.id).join() === Q[i].options.map((o) => o.id).join()));
  check('student selection preserved (selected flags) + correct flag', res.questions[3].options.find((o) => o.isSelected).id === wrongOf(Q[3])
    && res.questions[3].options.find((o) => o.isCorrect).id === correctOf[Q[3].questionId]
    && res.questions[0].options.find((o) => o.isSelected).isCorrect === true);
  check('per-question result labels', res.questions[0].result === 'CORRECT' && res.questions[3].result === 'WRONG' && res.questions[6].result === 'UNANSWERED' && res.questions[6].marksAwarded === 0 && res.questions[0].marksAwarded === Q[0].marks);
  check('selectedOptionId/correctOptionId present in result', res.questions[4].selectedOptionId === wrongOf(Q[4]) && res.questions[4].correctOptionId === correctOf[Q[4].questionId]);

  r = await call('GET', `/app/tests/${X.attemptId}/result`, null, tA);
  check('GET result identical to submit response', r.s === 200 && J(r.j.data) === J(res));
  r = await call('POST', `/app/tests/${X.attemptId}/submit`, {}, tA);
  check('second submit -> 409', r.s === 409, r.s);
  r = await ans(tA, X.attemptId, { questionId: Q[6].questionId, optionId: Q[6].options[0].id });
  check('answer after submit -> 409', r.s === 409, r.s);
  r = await call('GET', `/app/tests/${X.attemptId}`, null, tA);
  check('GET test after submit -> 409', r.s === 409, r.s);
  r = await call('GET', `/app/tests/${X.attemptId}/result`, null, tB);
  check("other user cannot read my result (404)", r.s === 404, r.s);

  // ================= snapshot stability =================
  const editTarget = Q[0].questionId; const delTarget = Q[1].questionId;
  const full = (await P('GET', `/questions/${editTarget}`)).j.data;
  await P('PUT', `/questions/${editTarget}`, { type: full.type, text: 'EDITED TEXT AFTER TEST', chapter: full.chapter._id, marks: full.marks, correctAnswer: 'new right', wrongAnswers: ['n1', 'n2', 'n3'] });
  await P('DELETE', `/questions/${delTarget}`);
  r = await call('GET', `/app/tests/${X.attemptId}/result`, null, tA);
  check('result unchanged after question edited + deleted in panel', J(r.j.data) === J(res) && r.j.data.questions[0].text !== 'EDITED TEXT AFTER TEST');

  // ================= parallel submit =================
  const Y = (await start(tA, { ...base, profileId: diya })).j.data;
  const both = await Promise.all([call('POST', `/app/tests/${Y.attemptId}/submit`, {}, tA), call('POST', `/app/tests/${Y.attemptId}/submit`, {}, tA)]);
  check('parallel double submit: exactly one 200 + one 409', both.map((x) => x.s).sort().join() === '200,409', both.map((x) => x.s).join());
  check('all-unanswered submit: score 0, unanswered = N', (() => { const ok = both.find((x) => x.s === 200).j.data; return ok.score === 0 && ok.unansweredCount === ok.questions.length && ok.percentage === 0; })());

  // ================= perfect score via CHILD account =================
  const K = (await start(tC, { profileId: kabirProfile, subjectId: maths, chapterIds: [c1, c2], totalMarks: 10 })).j.data;
  const ks = await snap(K.attemptId);
  const kcorrect = Object.fromEntries(ks.questions.map((q) => [String(q.question), String(q.correctOptionId)]));
  r = await call('POST', `/app/tests/${K.attemptId}/submit`, { answers: K.questions.map((q) => ({ questionId: q.questionId, optionId: kcorrect[q.questionId] })) }, tC);
  check('child account: all correct via bulk submit -> 100%', r.s === 200 && r.j.data.score === 10 && r.j.data.percentage === 100 && r.j.data.wrongCount === 0, J(r).slice(0, 200));
  r = await start(tC, { profileId: aarav, subjectId: maths, chapterIds: [c1], totalMarks: 10 });
  check("child cannot use parent's children profile (404)", r.s === 404, r.s);

  // ================= history =================
  const Z = (await start(tA, { ...base, profileId: aarav })).j.data; // stays IN_PROGRESS
  r = await call('GET', '/app/results', null, tA);
  check('history: only SUBMITTED (X Aarav, Y Diya), newest first, no questions', r.s === 200 && r.j.data.total === 2 && r.j.data.items[0].attemptId === Y.attemptId && r.j.data.items[1].attemptId === X.attemptId && !('questions' in r.j.data.items[0]), J(r.j.data.items.map((i) => i.attemptId)));
  check('history item has profileName + meta + score', r.j.data.items[1].profileName === 'Aarav' && r.j.data.items[1].meta.subjectName === 'Maths' && r.j.data.items[1].score === expScore, J(r.j.data.items[1]));
  r = await call('GET', `/app/results?profileId=${aarav}`, null, tA);
  check('history filtered by profile (Aarav -> 1)', r.j.data.total === 1 && r.j.data.items[0].attemptId === X.attemptId, J(r.j));
  r = await call('GET', `/app/results?profileId=${diya}`, null, tA);
  check('history filtered by profile (Diya -> 1)', r.j.data.total === 1 && r.j.data.items[0].attemptId === Y.attemptId);
  r = await call('GET', `/app/results?profileId=${zoya}`, null, tA);
  check("history of someone else's profile -> 404", r.s === 404, r.s);
  r = await call('GET', '/app/results?limit=1&page=2', null, tA);
  check('history pagination', r.j.data.items.length === 1 && r.j.data.items[0].attemptId === X.attemptId && r.j.data.total === 2, J(r.j.data));
  r = await call('GET', '/app/results', null, tB);
  check('other parent sees none of my history', r.j.data.total === 0, J(r.j));
  r = await call('GET', '/app/results', null, tC);
  check('child sees own history (1, 100%)', r.j.data.total === 1 && r.j.data.items[0].percentage === 100, J(r.j.data));
  r = await call('GET', '/app/results?limit=500', null, tA);
  check('history limit capped (400 on >50)', r.s === 400, r.s);

  // delete profile (soft): cannot start, history kept
  await call('DELETE', `/app/profiles/${diya}`, null, tA);
  r = await start(tA, { ...base, profileId: diya });
  check('deleted profile cannot start a test (404)', r.s === 404, r.s);
  r = await call('GET', `/app/results?profileId=${diya}`, null, tA);
  check('history of deleted profile still available', r.s === 200 && r.j.data.total === 1, J(r.j));

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
