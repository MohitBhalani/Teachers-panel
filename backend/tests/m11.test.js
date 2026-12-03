const mongoose = require('mongoose');

const B = 'http://localhost:5078/api';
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
  const bid = (await A('GET', '/selection/boards')).j.data.items[0]._id;
  const MED = (await A('GET', '/selection/mediums')).j.data.items[0]._id;
  const std = (await A('POST', '/selection/standards', { name: 'Std 6', board: bid })).j.data._id;
  const sub = (await A('POST', '/selection/subjects', { name: 'English', standard: std, medium: MED, marksOptions: [5] })).j.data._id;
  const ch = (await A('POST', '/selection/chapters', { name: 'Grammar', subject: sub })).j.data._id;
  const ch2 = (await A('POST', '/selection/chapters', { name: 'Spare', subject: sub })).j.data._id;

  // ================= marks are always 1 =================
  const mcq = { type: 'MCQ', text: 'Marks test question?', chapter: ch2, correctAnswer: 'a', wrongAnswers: ['b', 'c', 'd'] };
  let r = await A('POST', '/questions', { ...mcq, marks: 7 });
  check('create ignores any marks value -> 1 mark', r.s === 201 && r.j.data.marks === 1, J(r));
  const mq = r.j.data;
  r = await A('PUT', `/questions/${mq._id}`, { ...mcq, marks: 9 });
  check('update ignores marks too', r.s === 200 && r.j.data.marks === 1);
  r = await A('POST', '/questions', { ...mcq, text: 'No marks sent at all?' });
  check('marks field is not required', r.s === 201 && r.j.data.marks === 1);

  // ================= MATCH: create =================
  const match = (over = {}) => ({
    type: 'MATCH', text: 'Match the following', chapter: ch2,
    pairs: [{ item: 'Dog', answer: 'Barks' }, { item: 'Cat', answer: 'Meows' }],
    extraOptions: ['Moos'], ...over,
  });
  r = await A('POST', '/questions', match());
  check('MATCH created: 2 pairs + 1 extra = 3 options, 2 items', r.s === 201 && r.j.data.type === 'MATCH' && r.j.data.options.length === 3 && r.j.data.items.length === 2, J(r));
  const m1 = r.j.data;
  const optId = (text) => m1.options.find((o) => o.text === text)._id;
  check('each item points at its own correct option', m1.items.find((i) => i.text === 'Dog').correctOptionId === optId('Barks') && m1.items.find((i) => i.text === 'Cat').correctOptionId === optId('Meows'));
  check('MATCH has no question-level correctOptionId', !m1.correctOptionId, J(m1.correctOptionId));
  check('panel view: pairs + extraOptions, correctAnswer null', J(m1.pairs.map((p) => [p.item, p.answer])) === J([['Dog', 'Barks'], ['Cat', 'Meows']]) && J(m1.extraOptions) === J(['Moos']) && m1.correctAnswer === null && m1.marks === 1, J(m1));
  r = await A('GET', `/questions/${m1._id}`);
  check('GET shows the same pairs', r.j.data.pairs.length === 2 && r.j.data.extraOptions[0] === 'Moos');
  r = await A('POST', '/questions', match({ text: 'Match 2 pairs without extra', pairs: [{ item: 'A', answer: '1' }, { item: 'B', answer: '2' }], extraOptions: [] }));
  check('MATCH with no extra options is fine (2 options)', r.s === 201 && r.j.data.options.length === 2, J(r));
  r = await A('POST', '/questions', match({ text: 'Match no extraOptions key', pairs: [{ item: 'X', answer: 'x1' }, { item: 'Y', answer: 'y1' }], extraOptions: undefined }));
  check('extraOptions can be omitted', r.s === 201 && r.j.data.options.length === 2);
  r = await A('POST', '/questions', match({ pairs: [{ item: 'Horse', answer: 'Neighs' }, { item: 'Cow', answer: 'Moos' }], extraOptions: ['Roars'] }));
  check('same instruction text ("Match the following") with different items is NOT a duplicate', r.s === 201, J(r));
  r = await A('POST', '/questions', match({ pairs: [{ item: ' dog ', answer: 'BARKS' }, { item: 'CAT', answer: 'meows' }], extraOptions: ['x'] }));
  check('same instruction + same items (case/space-insensitive) -> 409', r.s === 409, J(r));
  r = await A('POST', '/questions', { ...match(), text: 'Match with wrongAnswers + correctAnswer sent', pairs: [{ item: 'P', answer: 'p1' }, { item: 'Q', answer: 'q1' }], correctAnswer: 'junk', wrongAnswers: ['a', 'b', 'c'] });
  check('stray correctAnswer / wrongAnswers are ignored for MATCH', r.s === 201 && r.j.data.options.length === 3, J(r));

  const bad = async (label, body) => { const x = await A('POST', '/questions', body); check(`reject: ${label} (400)`, x.s === 400, J(x)); };
  await bad('1 pair only', match({ text: 'one pair', pairs: [{ item: 'a', answer: 'b' }] }));
  await bad('no pairs', match({ text: 'no pairs', pairs: [] }));
  await bad('pairs missing', match({ text: 'pairs missing', pairs: undefined }));
  await bad('11 pairs', match({ text: 'eleven', pairs: Array.from({ length: 11 }, (_, i) => ({ item: `i${i}`, answer: `a${i}` })) }));
  await bad('empty item text', match({ text: 'empty item', pairs: [{ item: '', answer: 'b' }, { item: 'c', answer: 'd' }] }));
  await bad('duplicate items', match({ text: 'dup items', pairs: [{ item: 'Same', answer: 'b' }, { item: 'same', answer: 'd' }] }));
  await bad('duplicate answers', match({ text: 'dup answers', pairs: [{ item: 'a', answer: 'Same' }, { item: 'b', answer: 'same' }] }));
  await bad('extra option equals an answer', match({ text: 'extra eq answer', pairs: [{ item: 'a', answer: 'One' }, { item: 'b', answer: 'Two' }], extraOptions: ['one'] }));
  await bad('duplicate extra options', match({ text: 'dup extras', extraOptions: ['x', 'X'] }));
  await bad('11 extra options', match({ text: 'many extras', extraOptions: Array.from({ length: 11 }, (_, i) => `e${i}`) }));
  await bad('over-long answer', match({ text: 'long answer', pairs: [{ item: 'a', answer: 'x'.repeat(501) }, { item: 'b', answer: 'y' }] }));
  await bad('unknown type', { ...match(), type: 'ESSAY' });

  r = await A('GET', '/questions?type=MATCH');
  check('filter by type=MATCH', r.s === 200 && r.j.data.total === 5 && r.j.data.items.every((q) => q.type === 'MATCH'), r.j.data && r.j.data.total);
  r = await A('GET', '/dashboard');
  check('dashboard counts MATCH', r.j.data.byType.MATCH === 5, J(r.j.data.byType));

  // ================= MATCH: update =================
  const upd = (q, over) => A('PUT', `/questions/${q._id}`, match({ chapter: ch2, text: q.text, ...over }));
  r = await upd(m1, { pairs: [{ item: 'Dog', answer: 'Barks' }, { item: 'Cat', answer: 'Meows' }, { item: 'Cow', answer: 'Moos' }], extraOptions: ['Roars'] });
  check('edit MATCH: add a third pair (extra option becomes an answer)', r.s === 200 && r.j.data.items.length === 3 && r.j.data.options.length === 4 && r.j.data.extraOptions[0] === 'Roars', J(r));
  const dogBefore = m1.items.find((i) => i.text === 'Dog')._id;
  check('unchanged items/options keep their ids', r.j.data.items.find((i) => i.text === 'Dog')._id === dogBefore && r.j.data.options.find((o) => o.text === 'Barks')._id === optId('Barks'));
  r = await A('PUT', `/questions/${m1._id}`, { type: 'MCQ', text: m1.text, chapter: ch2, correctAnswer: 'a1', wrongAnswers: ['b1', 'c1', 'd1'] });
  const asMcq = await col('questions').findOne({ _id: oid(m1._id) });
  check('MATCH -> MCQ: items cleared, correctOptionId set', r.s === 200 && r.j.data.type === 'MCQ' && asMcq.items.length === 0 && !!asMcq.correctOptionId && r.j.data.options.length === 4, J(asMcq));
  r = await upd(m1, { pairs: [{ item: 'Dog', answer: 'Barks' }, { item: 'Cat', answer: 'Meows' }], extraOptions: ['Moos'] });
  const asMatch = await col('questions').findOne({ _id: oid(m1._id) });
  check('MCQ -> MATCH: correctOptionId removed, items set', r.s === 200 && r.j.data.type === 'MATCH' && !asMatch.correctOptionId && asMatch.items.length === 2, J(asMatch));

  // ================= MATCH in a test =================
  // chapter `ch` gets exactly: 3 MATCH + 2 MCQ = 5 questions (all 1 mark)
  const mkM = async (text, pairs, extra) => (await A('POST', '/questions', match({ chapter: ch, text, pairs, extraOptions: extra }))).j.data;
  const T1 = await mkM('Match animals and sounds', [{ item: 'Dog', answer: 'Barks' }, { item: 'Cat', answer: 'Meows' }], ['Moos']);
  const T2 = await mkM('Match countries and capitals', [{ item: 'India', answer: 'Delhi' }, { item: 'Japan', answer: 'Tokyo' }, { item: 'France', answer: 'Paris' }], ['Rome', 'Berlin']);
  const T3 = await mkM('Match colours', [{ item: 'Sky', answer: 'Blue' }, { item: 'Grass', answer: 'Green' }], []);
  await A('POST', '/questions', { type: 'MCQ', text: 'Plain MCQ one', chapter: ch, correctAnswer: 'r', wrongAnswers: ['w1', 'w2', 'w3'] });
  await A('POST', '/questions', { type: 'TRUE_FALSE', text: 'Plain true/false', chapter: ch, correctAnswer: 'True' });

  const s = await call('POST', '/app/auth/send-otp', { mobile: '9866000001', role: 'PARENT' });
  const app = (await call('POST', '/app/auth/verify-otp', { mobile: '9866000001', otp: s.j.data.devOtp })).j.data.token;
  await call('PUT', '/app/me', { name: 'Parent M' }, app);
  const kid = (await call('POST', '/app/profiles', { name: 'Kid' }, app)).j.data.id;
  const start = () => call('POST', '/app/tests/start', { profileId: kid, subjectId: sub, chapterIds: [ch], totalMarks: 5 }, app);

  // shuffle + no leaks, over many attempts
  const orders = new Map(); let leak = false; let itemsOk = true;
  for (let i = 0; i < 12; i++) {
    r = await start();
    if (r.s !== 201) { check('start with MATCH questions', false, J(r)); break; }
    if (/correctOptionId|isCorrect|"correct/i.test(J(r.j.data))) leak = true;
    for (const q of r.j.data.questions.filter((x) => x.type === 'MATCH')) {
      if (!Array.isArray(q.items) || q.items.some((it) => it.selectedOptionId !== null) || 'selectedOptionId' in q) itemsOk = false;
      const k = q.items.map((it) => it.text).join('|');
      orders.set(k, [...(orders.get(k) || []), q.options.map((o) => o.text).join(',')]);
    }
  }
  check('start response never leaks correct options (also inside items)', !leak);
  check('MATCH question in test: items list (selectedOptionId null) and no top-level selectedOptionId', itemsOk);
  const countries = orders.get('India|Japan|France') || [];
  check('MATCH options are SHUFFLED across attempts', new Set(countries).size >= 3, J([...new Set(countries)]));
  check('MATCH items keep the teacher order', [...orders.keys()].every((k) => ['Dog|Cat', 'India|Japan|France', 'Sky|Grass'].includes(k)), J([...orders.keys()]));

  const X = (await start()).j.data;
  const snapDoc = await col('testattempts').findOne({ _id: oid(X.attemptId) });
  const Q = X.questions;
  const byText = (t) => Q.find((q) => q.text === t);
  const snapQ = (t) => snapDoc.questions.find((q) => q.text === t);
  const idOf = (q, itemText) => q.items.find((i) => i.text === itemText).id;
  const optOf = (q, text) => q.options.find((o) => o.text === text).id;
  const ans = (body) => call('PUT', `/app/tests/${X.attemptId}/answer`, body, app);

  const q1 = byText('Match animals and sounds'), q2 = byText('Match countries and capitals'), q3 = byText('Match colours');
  const mcqQ = byText('Plain MCQ one'), tfQ = byText('Plain true/false');
  check('test has all 5 questions incl. 3 MATCH', Q.length === 5 && Q.filter((q) => q.type === 'MATCH').length === 3);
  check('MATCH snapshot stores correct option per item', snapQ('Match countries and capitals').items.length === 3 && snapQ('Match countries and capitals').items.every((i) => i.correctOptionId));

  // ---- answer validation ----
  r = await ans({ questionId: q1.questionId, optionId: q1.options[0].id });
  check('optionId on a MATCH question -> 400 (asks for matches)', r.s === 400 && /matches/.test(r.j.message), J(r));
  r = await ans({ questionId: mcqQ.questionId, matches: [] });
  check('matches on a normal question -> 400', r.s === 400 && /optionId/.test(r.j.message), J(r));
  r = await ans({ questionId: q1.questionId, optionId: q1.options[0].id, matches: [] });
  check('both optionId and matches -> 400', r.s === 400, J(r));
  r = await ans({ questionId: q1.questionId });
  check('neither optionId nor matches -> 400', r.s === 400, J(r));
  r = await ans({ questionId: q1.questionId, matches: [{ itemId: q2.items[0].id, optionId: optOf(q1, 'Barks') }] });
  check("item of another question -> 400", r.s === 400, J(r));
  r = await ans({ questionId: q1.questionId, matches: [{ itemId: idOf(q1, 'Dog'), optionId: q2.options[0].id }] });
  check("option of another question -> 400", r.s === 400, J(r));
  r = await ans({ questionId: q1.questionId, matches: [{ itemId: idOf(q1, 'Dog'), optionId: optOf(q1, 'Barks') }, { itemId: idOf(q1, 'Cat'), optionId: optOf(q1, 'Barks') }] });
  check('same option for two items -> 400 (an option can be used only once)', r.s === 400 && /only once/.test(r.j.message), J(r));
  r = await ans({ questionId: q1.questionId, matches: [{ itemId: idOf(q1, 'Dog'), optionId: optOf(q1, 'Barks') }, { itemId: idOf(q1, 'Dog'), optionId: optOf(q1, 'Meows') }] });
  check('same item twice -> 400', r.s === 400, J(r));
  r = await ans({ questionId: q1.questionId, matches: [{ itemId: 'nothex', optionId: null }] });
  check('bad id format -> 400', r.s === 400);

  // ---- partial / replace / clear ----
  r = await ans({ questionId: q1.questionId, matches: [{ itemId: idOf(q1, 'Dog'), optionId: optOf(q1, 'Barks') }] });
  check('partial matching saved (1 of 2 items)', r.s === 200 && r.j.data.matches.find((m) => m.itemId === idOf(q1, 'Dog')).optionId === optOf(q1, 'Barks') && r.j.data.matches.find((m) => m.itemId === idOf(q1, 'Cat')).optionId === null, J(r));
  r = await call('GET', `/app/tests/${X.attemptId}`, null, app);
  const resumed = r.j.data.questions.find((q) => q.text === 'Match animals and sounds');
  check('resume shows saved match, other item empty, no leak', resumed.items.find((i) => i.text === 'Dog').selectedOptionId === optOf(q1, 'Barks') && resumed.items.find((i) => i.text === 'Cat').selectedOptionId === null && !/correctOptionId|isCorrect/.test(J(r.j.data)));
  r = await ans({ questionId: q1.questionId, matches: [{ itemId: idOf(q1, 'Cat'), optionId: optOf(q1, 'Moos') }] });
  r = await call('GET', `/app/tests/${X.attemptId}`, null, app);
  const replaced = r.j.data.questions.find((q) => q.text === 'Match animals and sounds');
  check('sending matches REPLACES the whole state (Dog cleared, Cat = Moos)', replaced.items.find((i) => i.text === 'Dog').selectedOptionId === null && replaced.items.find((i) => i.text === 'Cat').selectedOptionId === optOf(q1, 'Moos'));
  r = await ans({ questionId: q1.questionId, matches: [] });
  r = await call('GET', `/app/tests/${X.attemptId}`, null, app);
  check('empty matches clears every item', r.j.data.questions.find((q) => q.text === 'Match animals and sounds').items.every((i) => i.selectedOptionId === null));
  r = await call('PUT', `/app/tests/${X.attemptId}/answer`, { questionId: q1.questionId, matches: [{ itemId: idOf(q1, 'Dog'), optionId: optOf(q1, 'Barks') }] }, app);
  const other = await call('POST', '/app/auth/send-otp', { mobile: '9866000002', role: 'PARENT' });
  const app2 = (await call('POST', '/app/auth/verify-otp', { mobile: '9866000002', otp: other.j.data.devOtp })).j.data.token;
  r = await call('PUT', `/app/tests/${X.attemptId}/answer`, { questionId: q1.questionId, matches: [] }, app2);
  check("another user cannot answer my MATCH question (404)", r.s === 404);

  // ---- submit & grading ----
  // q1: both right (1) | q2: all swapped (wrong) | q3: one right + one empty (wrong - needs ALL) | MCQ right | TF unanswered
  const correctOf = (q) => Object.fromEntries(snapQ(q.text).items.map((i) => [String(i._id), String(i.correctOptionId)]));
  const c1 = correctOf(q1), c2 = correctOf(q2), c3 = correctOf(q3);
  const rightMcq = String(snapQ('Plain MCQ one').correctOptionId);
  const swapped = q2.items.map((it, i) => ({ itemId: it.id, optionId: c2[q2.items[(i + 1) % q2.items.length].id] }));
  const answers = [
    { questionId: q1.questionId, matches: q1.items.map((it) => ({ itemId: it.id, optionId: c1[it.id] })) },
    { questionId: q2.questionId, matches: swapped },
    { questionId: q3.questionId, matches: [{ itemId: q3.items[0].id, optionId: c3[q3.items[0].id] }] },
    { questionId: mcqQ.questionId, optionId: rightMcq },
  ];
  r = await call('POST', `/app/tests/${X.attemptId}/submit`, { answers: [{ questionId: q1.questionId, matches: [{ itemId: q1.items[0].id, optionId: 'zzz' }] }] }, app);
  check('submit with an invalid MATCH answer -> 400 and test stays open', r.s === 400 && (await call('GET', `/app/tests/${X.attemptId}`, null, app)).s === 200, J(r));
  r = await call('POST', `/app/tests/${X.attemptId}/submit`, { answers }, app);
  check('submit OK with MATCH answers', r.s === 200, J(r).slice(0, 300));
  const res = r.j.data;
  const rq = (t) => res.questions.find((q) => q.text === t);
  check('score: only q1 (all pairs right) + MCQ = 2 of 5', res.score === 2 && res.correctCount === 2 && res.wrongCount === 2 && res.unansweredCount === 1, J([res.score, res.correctCount, res.wrongCount, res.unansweredCount]));
  check('MATCH all right -> CORRECT, 1 mark', rq('Match animals and sounds').result === 'CORRECT' && rq('Match animals and sounds').marksAwarded === 1);
  check('MATCH all wrong -> WRONG, 0 marks', rq('Match countries and capitals').result === 'WRONG' && rq('Match countries and capitals').marksAwarded === 0);
  check('MATCH partly right (+ one empty) -> WRONG (all pairs are needed)', rq('Match colours').result === 'WRONG' && rq('Match colours').marksAwarded === 0);
  check('unanswered true/false -> UNANSWERED', rq('Plain true/false').result === 'UNANSWERED');
  const r1 = rq('Match animals and sounds'), r2 = rq('Match countries and capitals'), r3 = rq('Match colours');
  check('result items carry student option, correct option and per-item flag', r1.items.every((i) => i.isCorrect && i.selectedOptionId === c1[i.id] && i.correctOptionId === c1[i.id])
    && r2.items.every((i) => !i.isCorrect && i.selectedOptionId && i.selectedOptionId !== i.correctOptionId)
    && r3.items.filter((i) => i.isCorrect).length === 1 && r3.items.filter((i) => i.selectedOptionId === null).length === 1, J(r3.items));
  check('result options keep the SAME order as the test (no re-shuffle)', ['Match animals and sounds', 'Match countries and capitals', 'Match colours'].every((t) => J(rq(t).options.map((o) => o.id)) === J(byText(t).options.map((o) => o.id))));
  check('result has no top-level correct/selected option for MATCH', !('selectedOptionId' in r1) && !('correctOptionId' in r1));
  r = await call('GET', `/app/tests/${X.attemptId}/result`, null, app);
  check('GET result identical to the submit response', J(r.j.data) === J(res));
  r = await call('PUT', `/app/tests/${X.attemptId}/answer`, { questionId: q1.questionId, matches: [] }, app);
  check('answering after submit -> 409', r.s === 409);

  // ---- snapshot stays even if the teacher edits / deletes the question ----
  await A('PUT', `/questions/${T1._id}`, match({ chapter: ch, text: 'Match animals and sounds', pairs: [{ item: 'Dog', answer: 'Woofs' }, { item: 'Cat', answer: 'Purrs' }], extraOptions: [] }));
  await A('DELETE', `/questions/${T2._id}`);
  r = await call('GET', `/app/tests/${X.attemptId}/result`, null, app);
  check('result unchanged after the MATCH question was edited and another deleted', J(r.j.data) === J(res));

  // ---- all-correct perfect score with bulk matches ----
  r = await start();
  // (T2 was deleted, so chapter has only 4 questions now -> 5-mark paper impossible; use a fresh 4-mark option)
  check('after deleting a question a 5-mark paper is no longer possible (400)', r.s === 400 && /4 marks/.test(r.j.message), J(r));
  await A('PUT', `/selection/subjects/${sub}`, { marksOptions: [4] });
  const Y = (await call('POST', '/app/tests/start', { profileId: kid, subjectId: sub, chapterIds: [ch], totalMarks: 4 }, app)).j.data;
  const ysnap = await col('testattempts').findOne({ _id: oid(Y.attemptId) });
  const perfect = Y.questions.map((q) => {
    const sq = ysnap.questions.find((x) => String(x.question) === q.questionId);
    return q.type === 'MATCH'
      ? { questionId: q.questionId, matches: q.items.map((it) => ({ itemId: it.id, optionId: String(sq.items.find((i) => String(i._id) === it.id).correctOptionId) })) }
      : { questionId: q.questionId, optionId: String(sq.correctOptionId) };
  });
  r = await call('POST', `/app/tests/${Y.attemptId}/submit`, { answers: perfect }, app);
  check('every question (incl. MATCH) correct -> 4/4 = 100%', r.s === 200 && r.j.data.score === 4 && r.j.data.percentage === 100 && r.j.data.wrongCount === 0, J(r).slice(0, 300));

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
