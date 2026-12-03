const path = require('path');
const ExcelJS = require('exceljs');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const B = 'http://localhost:5071/api/panel';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 500)}`); };
const hdr = (t) => (t ? { Authorization: `Bearer ${t}` } : {});
const json = async (method, p, body, t) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...hdr(t) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const upload = async (buf, name, fields, t) => {
  const fd = new FormData();
  if (buf) fd.append('file', new Blob([buf]), name);
  Object.entries(fields).forEach(([k, v]) => v !== undefined && fd.append(k, String(v)));
  const r = await fetch(B + '/questions/import', { method: 'POST', headers: hdr(t), body: fd });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const J = (x) => JSON.stringify(x);

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const a = (await json('POST', '/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  const bid = (await json('GET', '/selection/boards', null, a)).j.data.items[0]._id;
  const MED = (await json('GET', '/selection/mediums', null, a)).j.data.items[0]._id;
  const std = (await json('POST', '/selection/standards', { name: 'Std 9', board: bid }, a)).j.data._id;
  const sub = (await json('POST', '/selection/subjects', { name: 'Science', standard: std, medium: MED }, a)).j.data._id;
  const ch = (await json('POST', '/selection/chapters', { name: 'Ch A', subject: sub }, a)).j.data._id;
  const ch2 = (await json('POST', '/selection/chapters', { name: 'Ch B', subject: sub }, a)).j.data._id;
  await json('POST', '/teachers', { name: 'Teacher Imp', email: 'imp@t.com', password: 'pass1234' }, a);
  const t = (await json('POST', '/auth/login', { email: 'imp@t.com', password: 'pass1234' })).j.data.token;
  const count = (chapter = ch) => mongoose.connection.collection('questions').countDocuments({ chapter: new mongoose.Types.ObjectId(chapter) });

  // ================= template =================
  let r = await fetch(B + '/questions/import/template', { headers: hdr(t) });
  check('template download 200 + xlsx content-type', r.status === 200 && /spreadsheetml/.test(r.headers.get('content-type')), r.status);
  check('template has attachment filename', /questions-template\.xlsx/.test(r.headers.get('content-disposition') || ''));
  const tplBuf = Buffer.from(await r.arrayBuffer());
  const tpl = new ExcelJS.Workbook(); await tpl.xlsx.load(tplBuf);
  const qs = tpl.getWorksheet('Questions');
  const heads = [1, 2, 3, 4, 5, 6, 7].map((i) => qs.getRow(1).getCell(i).value);
  const allHeads = Array.from({ length: 8 }, (_, i) => qs.getRow(1).getCell(i + 1).value);
  check('template header: exactly the 6 columns (Question Type, Question, Correct Answer, 3 Wrong Answers) - nothing else', allHeads.slice(0, 6).join('|') === 'Question Type|Question|Correct Answer|Wrong Answer 1|Wrong Answer 2|Wrong Answer 3' && !allHeads[6] && !allHeads[7], allHeads.join('|'));
  check('template type dropdown offers MATCH too', /MATCH/.test(JSON.stringify(qs.getCell('A2').dataValidation.formulae)) && /MCQ/.test(JSON.stringify(qs.getCell('A2').dataValidation.formulae)), JSON.stringify(qs.getCell('A2').dataValidation));
  check('template type dropdown on column A', qs.getCell('A2').dataValidation && qs.getCell('A2').dataValidation.type === 'list');
  check('no extra column / validation after column F', !qs.getCell('G2').dataValidation);
  let instr = '';
  tpl.getWorksheet('Instructions').eachRow((row) => { instr += String(row.getCell(1).value || '') + '\n'; });
  check('Instructions: every field required, all-or-nothing, 1 mark each, images one by one', /EVERY field is required/.test(instr) && /NO question is imported/.test(instr) && /worth 1 mark/.test(instr) && /Questions with images/.test(instr) && /Match the following/.test(instr) && /MATCH \(match the following\)/.test(instr) && /exactly 2 items and 3 options/.test(instr) && /Alt\+Enter/.test(instr) && /added manually in the panel/.test(instr), instr.slice(0, 300));
  r = await fetch(B + '/questions/import/template');
  check('template requires auth', r.status === 401, r.status);

  // ---- helpers to build files from the template ----
  const fill = async (rowsData) => {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(tplBuf);
    const ws = wb.getWorksheet('Questions');
    rowsData.forEach((vals, i) => { if (vals) vals.forEach((v, c) => { if (v !== '' && v !== undefined) ws.getRow(i + 2).getCell(c + 1).value = v; }); });
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  const ok = (n) => ['MCQ', `Valid question number ${n}`, 'right', 'w1', 'w2', 'w3'];
  const dry = (file, chapter = ch) => upload(file, 'q.xlsx', { chapter, dryRun: true }, t);
  const imp = (file, chapter = ch) => upload(file, 'q.xlsx', { chapter }, t);

  // ================= a fully valid file =================
  const goodRows = [
    ['MCQ', 'Imp Q1', 'Right', 'W1', 'W2', 'W3'],
    ['Fill in the blanks', 'Sun rises in the ____.', 'East', 'West', 'North', 'South'],
    ['tf', 'The sun is a star.', 'true'],
    null, // empty row is skipped
    ['MCQ', 'Numeric answers q', 12, 11, 13, 14],
    ['TRUE_FALSE', 'Water boils at 100C', 'True', 'ignored1', 'ignored2', 'ignored3'], // wrong columns are ignored for true/false
  ];
  const goodFile = await fill(goodRows);
  r = await dry(goodFile);
  let d = r.j.data;
  check('valid file: dry-run says 5 rows valid, 0 errors', r.s === 200 && d.totalRows === 5 && d.validCount === 5 && d.errorCount === 0 && d.importedCount === 0 && d.dryRun === true, J(r));
  check('dry-run saves nothing', (await count()) === 0);
  r = await imp(goodFile);
  d = r.j.data;
  check('valid file: imported all 5', r.s === 200 && d.importedCount === 5 && d.errorCount === 0, J(r));
  const list = (await json('GET', `/questions?chapter=${ch}&limit=50`, null, a)).j.data;
  const byText = Object.fromEntries(list.items.map((q) => [q.text, q]));
  check('5 questions saved, source EXCEL, createdBy teacher, every one is 1 mark', list.total === 5 && list.items.every((q) => q.source === 'EXCEL' && q.createdBy.name === 'Teacher Imp' && q.marks === 1), J(list.items.map((q) => [q.source, q.marks])));
  check('MCQ imported correctly (4 options, correct = Right)', byText['Imp Q1'].options.length === 4 && byText['Imp Q1'].correctAnswer === 'Right' && byText['Imp Q1'].wrongAnswers.join() === 'W1,W2,W3');
  check('alias types: "Fill in the blanks" and "tf"', byText['Sun rises in the ____.'].type === 'FILL_BLANK' && byText['The sun is a star.'].type === 'TRUE_FALSE' && byText['The sun is a star.'].correctAnswer === 'True');
  check('numeric cells become text answers', byText['Numeric answers q'].correctAnswer === '12' && byText['Numeric answers q'].wrongAnswers.join() === '11,13,14');
  check('true/false ignores wrong-answer columns (2 options)', byText['Water boils at 100C'].options.length === 2);
  check('derives board/standard/medium/subject from the chapter', list.items.every((q) => q.board._id === bid && q.standard._id === std && q.medium._id === MED && q.subject._id === sub));
  r = await imp(goodFile);
  check('importing the same file again is rejected (all rows are duplicates) - nothing added', r.s === 422 && r.j.data.errorCount === 5 && (await count()) === 5, J(r).slice(0, 200));

  // ================= ONE bad row rejects the WHOLE file =================
  const twenty = Array.from({ length: 20 }, (_, i) => ok(i + 1));
  const bad = twenty.map((x) => [...x]);
  bad[9] = ['MCQ', 'Valid question number 10', 'right', 'w1', '', 'w3']; // row 11: Wrong Answer 2 missing
  const badFile = await fill(bad);
  const before = await count(ch2);
  r = await dry(badFile, ch2);
  check('dry-run reports exactly the bad row (row 11, names the empty column)', r.s === 200 && r.j.data.errorCount === 1 && r.j.data.errors[0].row === 11 && /Wrong Answer 2 is empty/.test(r.j.data.errors[0].message) && r.j.data.validCount === 19, J(r));
  r = await imp(badFile, ch2);
  check('real import of a file with 1 bad row -> 422, error list returned', r.s === 422 && r.j.success === false && /No questions were imported/.test(r.j.message) && r.j.data.errors.length === 1 && r.j.data.errors[0].row === 11 && r.j.data.importedCount === 0, J(r));
  check('NOTHING was saved (19 good rows were not imported)', (await count(ch2)) === before);
  const fixed = await fill(twenty);
  r = await imp(fixed, ch2);
  check('after fixing the row the same file imports all 20', r.s === 200 && r.j.data.importedCount === 20 && (await count(ch2)) === before + 20, J(r));

  // ================= every kind of problem rejects the file =================
  const single = async (label, rowsData, re, chapterId = ch) => {
    const file = await fill(rowsData);
    const c0 = await count(chapterId);
    const rr = await imp(file, chapterId);
    const msg = rr.j.data && rr.j.data.errors && rr.j.data.errors.map((e) => `row ${e.row}: ${e.message}`).join(' | ');
    check(`reject: ${label}`, rr.s === 422 && re.test(msg || '') && (await count(chapterId)) === c0, `${rr.s} ${msg}`);
  };
  await single('missing Question Type', [[ '', 'No type question', 'a', 'b', 'c', 'd']], /Question Type is empty/);
  await single('invalid Question Type', [['ESSAY', 'Bad type question', 'a', 'b', 'c', 'd']], /not valid/);

  // ================= MATCH ("match the following"): 1 row = 2 items + 2 answers + 1 extra option, all in the 6 columns =================
  const ch3 = (await json('POST', '/selection/chapters', { name: 'Ch Match', subject: sub }, a)).j.data._id;
  const ch4 = (await json('POST', '/selection/chapters', { name: 'Ch Match 2', subject: sub }, a)).j.data._id;
  const mrow = (items, answers, extra = '', w2 = '', w3 = '', type = 'MATCH') => [type, items.join('\n'), answers.join('\n'), extra, w2, w3];
  await single('MATCH with 1 item only', [mrow(['India'], ['Delhi', 'Paris'], 'Rome')], /exactly 2 items/, ch3);
  await single('MATCH with 3 items', [mrow(['India', 'France', 'Italy'], ['Delhi', 'Paris'], 'Rome')], /exactly 2 items/, ch3);
  await single('MATCH with 1 answer only', [mrow(['India', 'France'], ['Delhi'], 'Rome')], /exactly 2 answers/, ch3);
  await single('MATCH with 3 answers', [mrow(['India', 'France'], ['Delhi', 'Paris', 'Rome'], 'Berlin')], /exactly 2 answers/, ch3);
  await single('MATCH without the extra option', [mrow(['India', 'France'], ['Delhi', 'Paris'], '')], /Wrong Answer 1 \(the extra option\) is empty/, ch3);
  await single('MATCH with 2 extra options in Wrong Answer 1', [mrow(['India', 'France'], ['Delhi', 'Paris'], 'Rome\nBerlin')], /exactly 1 extra option/, ch3);
  await single('MATCH with Wrong Answer 2 filled', [mrow(['India', 'France'], ['Delhi', 'Paris'], 'Rome', 'Berlin')], /leave Wrong Answer 2 and Wrong Answer 3 empty/, ch3);
  await single('MATCH with Wrong Answer 3 filled', [mrow(['India', 'France'], ['Delhi', 'Paris'], 'Rome', '', 'Berlin')], /leave Wrong Answer 2 and Wrong Answer 3 empty/, ch3);
  await single('MATCH with duplicate items', [mrow(['India', 'india'], ['Delhi', 'Paris'], 'Rome')], /items must be different/, ch3);
  await single('MATCH with duplicate options (extra = an answer)', [mrow(['India', 'France'], ['Delhi', 'Paris'], 'delhi')], /options .* must be different/, ch3);
  await single('MATCH with an empty Question', [['MATCH', '', 'a\nb', 'c', '', '']], /Question is empty/, ch3);
  await single('MATCH with an empty Correct Answer', [['MATCH', 'India\nFrance', '', 'c', '', '']], /exactly 2 answers/, ch3);
  await single('unknown type name MATCHING', [['MATCHING', 'Bad match type', '', '', '', '']], /not valid/, ch3);

  // a file with good rows + one bad MATCH row -> nothing imported
  let mf = await fill([ok(1), mrow(['India', 'France'], ['Delhi', 'Paris'], 'Rome'), mrow(['India'], ['Delhi'], 'Rome')]);
  r = await imp(mf, ch3);
  check('mixed file with 1 bad MATCH row -> 422, nothing imported', r.s === 422 && r.j.data.errorCount === 1 && r.j.data.errors[0].row === 4 && (await count(ch3)) === 0, J(r).slice(0, 300));

  // valid: MCQ + 2 MATCH rows (one with "|" instead of new lines)
  mf = await fill([
    ok(31),
    mrow(['India', 'France'], ['Delhi', 'Paris'], 'Rome'),
    ['MATCH', 'Cow | Cat', 'Moo | Meow', 'Bark', '', ''],
  ]);
  r = await dry(mf, ch3);
  check('dry-run: 3 rows valid (MCQ + 2 MATCH), nothing saved', r.s === 200 && r.j.data.validCount === 3 && r.j.data.errorCount === 0 && (await count(ch3)) === 0, J(r).slice(0, 300));
  r = await imp(mf, ch3);
  check('import: 3 imported', r.s === 200 && r.j.data.importedCount === 3 && (await count(ch3)) === 3, J(r).slice(0, 300));
  const mq = await mongoose.connection.collection('questions').find({ chapter: new mongoose.Types.ObjectId(ch3), type: 'MATCH' }).toArray();
  const cap = mq.find((q) => q.items.some((i) => i.text === 'India'));
  const ani = mq.find((q) => q.items.some((i) => i.text === 'Cow'));
  const optText = (q, id) => q.options.find((o) => String(o._id) === String(id)).text;
  check('MATCH stored: text "Match the following", 2 items, 3 options, each item points to its own answer, 1 mark, source EXCEL', mq.length === 2 && cap.text === 'Match the following' && cap.items.length === 2 && cap.options.length === 3 && cap.marks === 1 && cap.source === 'EXCEL' && optText(cap, cap.items[0].correctOptionId) === 'Delhi' && optText(cap, cap.items[1].correctOptionId) === 'Paris' && !cap.correctOptionId && cap.options.some((o) => o.text === 'Rome'), J(cap).slice(0, 400));
  check('MATCH with "|" separators: items Cow/Cat, answers Moo/Meow, extra Bark', ani.items.map((i) => i.text).join() === 'Cow,Cat' && optText(ani, ani.items[0].correctOptionId) === 'Moo' && optText(ani, ani.items[1].correctOptionId) === 'Meow' && ani.options.some((o) => o.text === 'Bark'), J(ani).slice(0, 300));
  const lst = await json('GET', '/questions?chapter=' + ch3 + '&type=MATCH', null, a);
  check('panel list shows the imported MATCH question as pairs + 1 extra option', lst.s === 200 && lst.j.data.items.some((q) => q.type === 'MATCH' && q.pairs.length === 2 && q.extraOptions.length === 1 && q.pairs[0].item === 'India' && q.pairs[0].answer === 'Delhi' && q.extraOptions[0] === 'Rome'), J(lst.j).slice(0, 400));
  r = await imp(mf, ch3);
  check('importing the same file again -> rejected (duplicates incl. MATCH), nothing added', r.s === 422 && r.j.data.errorCount === 3 && (await count(ch3)) === 3, J(r).slice(0, 300));
  r = await imp(await fill([mrow(['Japan', 'Italy'], ['Tokyo', 'Rome'], 'Oslo')]), ch3);
  check('same instruction ("Match the following") with different items is a different question', r.s === 200 && r.j.data.importedCount === 1 && (await count(ch3)) === 4, J(r).slice(0, 300));
  r = await imp(await fill([mrow(['A', 'B'], ['x', 'y'], 'z'), mrow(['B', 'A'], ['y2', 'x2'], 'z2')]), ch4);
  check('same two items twice in a file -> second row rejected', r.s === 422 && r.j.data.errorCount === 1 && /Same question as row 2/.test(r.j.data.errors[0].message) && (await count(ch4)) === 0, J(r).slice(0, 300));
  r = await imp(await fill([mrow(['a', 'b'], ['c', 'd'], 'e', '', '', 'match_the_following')].map((x) => ['match_the_following', ...x.slice(1)])), ch4);
  check('type name variants work (match_the_following)', r.s === 200 && r.j.data.importedCount === 1, J(r).slice(0, 300));

  // files from the earlier (wider) templates are rejected with a clear message
  const wide = new ExcelJS.Workbook(); const wsw = wide.addWorksheet('Questions');
  wsw.addRow(['Question Type', 'Question', 'Correct Answer', 'Wrong Answer 1', 'Wrong Answer 2', 'Wrong Answer 3', 'Match Item 1', 'Match Answer 1']);
  r = await upload(Buffer.from(await wide.xlsx.writeBuffer()), 'wide.xlsx', { chapter: ch4 }, t);
  check('file with extra (Match) columns from an older template -> 400 "download the latest template"', r.s === 400 && /old template/.test(r.j.message) && /latest template/.test(r.j.message), J(r));

  // ---- end to end: a MATCH question imported from Excel can be played and graded in the student app ----
  const subE = (await json('POST', '/selection/subjects', { name: 'E2E Subject', standard: std, medium: MED, marksOptions: [2] }, a)).j.data._id;
  const chE = (await json('POST', '/selection/chapters', { name: 'E2E Ch', subject: subE }, a)).j.data._id;
  r = await imp(await fill([mrow(['India', 'France'], ['Delhi', 'Paris'], 'Rome'), mrow(['Cow', 'Cat'], ['Moo', 'Meow'], 'Bark')]), chE);
  check('e2e: 2 MATCH rows imported', r.s === 200 && r.j.data.importedCount === 2, J(r).slice(0, 200));
  const AB = 'http://localhost:5071/api/app';
  const acall = async (m, p, b, tok) => { const x = await fetch(AB + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); let j = {}; try { j = await x.json(); } catch {} return { s: x.status, j }; };
  const so = await acall('POST', '/auth/send-otp', { mobile: '9855000001', role: 'PARENT' });
  const vo = (await acall('POST', '/auth/verify-otp', { mobile: '9855000001', otp: so.j.data.devOtp })).j.data;
  await acall('PUT', '/me', { name: 'E2E Parent' }, vo.token);
  const kid = (await acall('POST', '/profiles', { name: 'E2E Kid' }, vo.token)).j.data.id;
  r = await acall('POST', '/tests/start', { profileId: kid, subjectId: subE, chapterIds: [chE], totalMarks: 2 }, vo.token);
  check('e2e: app test starts with the 2 imported MATCH questions (2 items + 3 options each, no answers leaked)', r.s === 201 && r.j.data.questions.length === 2 && r.j.data.questions.every((q) => q.type === 'MATCH' && q.items.length === 2 && q.options.length === 3 && q.items.every((i) => i.correctOptionId === undefined)), J(r).slice(0, 400));
  const paper = r.j.data;
  const solution = { India: 'Delhi', France: 'Paris', Cow: 'Moo', Cat: 'Meow' };
  const answers = paper.questions.map((q) => ({ questionId: q.questionId, matches: q.items.map((i) => ({ itemId: i.id, optionId: q.options.find((o) => o.text === solution[i.text]).id })) }));
  r = await acall('POST', '/tests/' + paper.attemptId + '/submit', { answers }, vo.token);
  check('e2e: all pairs right -> score 2 of 2 (100%)', r.s === 200 && r.j.data.score === 2 && r.j.data.correctCount === 2 && r.j.data.percentage === 100, J(r).slice(0, 300));

  await single('empty question text', [['MCQ', '', 'a', 'b', 'c', 'd']], /Question is empty/);
  await single('question too short', [['MCQ', 'Hi', 'a', 'b', 'c', 'd']], /at least 3 characters/);
  await single('empty Correct Answer', [['MCQ', 'Missing correct answer q', '', 'b', 'c', 'd']], /Correct Answer is empty/);
  await single('empty Wrong Answer 1', [['MCQ', 'Missing wrong 1 q', 'a', '', 'c', 'd']], /Wrong Answer 1 is empty/);
  await single('empty Wrong Answer 3', [['FILL_BLANK', 'Missing wrong 3 ____', 'a', 'b', 'c', '']], /Wrong Answer 3 is empty/);
  await single('two empty wrong answers (both named)', [['MCQ', 'Missing two wrongs q', 'a', '', 'c', '']], /Wrong Answer 1, Wrong Answer 3 are empty/);
  await single('all three wrong answers empty for an MCQ', [['MCQ', 'No wrongs at all q', 'a']], /Wrong Answer 1, Wrong Answer 2, Wrong Answer 3 are empty/);
  await single('duplicate answers in a row', [['MCQ', 'Dup answers question', 'same', 'Same', 'c', 'd']], /must be different/);
  await single('wrong answer equals the correct answer', [['MCQ', 'Wrong equals right q', 'a', 'A', 'c', 'd']], /must be different/);
  await single('true/false with an invalid correct answer', [['TRUE_FALSE', 'Maybe question', 'maybe']], /True or False/);
  await single('answer longer than 500 characters', [['MCQ', 'Long answer question', 'x'.repeat(501), 'b', 'c', 'd']], /longer than 500/);
  await single('question longer than 2000 characters', [['MCQ', 'x'.repeat(2001), 'a', 'b', 'c', 'd']], /longer than 2000/);
  await single('same question twice in the file', [['MCQ', 'Twin question text', 'a', 'b', 'c', 'd'], ['MCQ', '  twin   QUESTION text ', 'e', 'f', 'g', 'h']], /row 3: Same question as row 2/);
  await single('question that already exists in the chapter', [['MCQ', 'imp q1', 'a', 'b', 'c', 'd']], /already exists in this chapter/);
  r = await dry(await fill([['', '', ''], ['ESSAY', 'x', 'a', 'b', 'c', 'd'], ['MCQ', 'Hi', 'a', 'b', 'c', 'd']]));
  check('several problems: every bad row is listed (not just the first)', r.s === 200 && r.j.data.errorCount === 2 && r.j.data.errors.map((e) => e.row).join() === '3,4', J(r.j.data.errors));

  // ================= all-or-nothing at scale =================
  const c3 = (await json('POST', '/selection/chapters', { name: 'Ch C', subject: sub }, a)).j.data._id;
  const hundred = Array.from({ length: 100 }, (_, i) => ok(i + 1));
  const hundredBad = hundred.map((x) => [...x]);
  hundredBad[49] = ['MCQ', 'Valid question number 50', 'right', 'w1', 'w2', 'w1']; // duplicate wrong answers in the middle
  r = await imp(await fill(hundredBad), c3);
  check('100 rows with 1 bad row in the middle -> rejected, 0 imported', r.s === 422 && r.j.data.errorCount === 1 && r.j.data.errors[0].row === 51 && (await count(c3)) === 0, J(r).slice(0, 250));
  r = await imp(await fill(hundred), c3);
  check('the 100 valid rows import fully', r.s === 200 && r.j.data.importedCount === 100 && (await count(c3)) === 100, J(r).slice(0, 200));
  const c4 = (await json('POST', '/selection/chapters', { name: 'Ch D', subject: sub }, a)).j.data._id;
  r = await imp(await fill(Array.from({ length: 500 }, (_, i) => ok(i + 1))), c4);
  check('exactly 500 rows imports', r.s === 200 && r.j.data.importedCount === 500 && (await count(c4)) === 500, J(r).slice(0, 200));
  r = await imp(await fill(Array.from({ length: 501 }, (_, i) => ok(i + 1))), c4);
  check('501 rows -> 400 (max 500)', r.s === 400 && /500/.test(r.j.message), J(r));

  // ================= rollback if the database fails half-way =================
  const { buildQuestionFields, resolveChain } = require(path.join(ROOT, 'src/modules/questions/questions.service'));
  const { insertAllOrNothing } = require(path.join(ROOT, 'src/modules/questions/import.service'));
  const Question = require(path.join(ROOT, 'src/models/Question'));
  ['Board', 'Medium', 'Standard', 'Subject', 'Chapter'].forEach((m) => require(path.join(ROOT, 'src/models', m))); // register models for populate
  const chain = await resolveChain(c3);
  const mkDoc = (n) => ({ ...buildQuestionFields({ type: 'MCQ', text: `rollback q ${n}`, correctAnswer: 'a', wrongAnswers: ['b', 'c', 'd'] }), ...chain, source: 'EXCEL', isActive: true });
  const docs = [mkDoc(1), mkDoc(2), mkDoc(3), mkDoc(4)];
  docs[2]._id = docs[0]._id = new mongoose.Types.ObjectId(); // 3rd insert collides with the 1st -> MongoDB error AFTER two inserts
  const c0 = await count(c3);
  let thrown = null;
  try { await insertAllOrNothing(docs); } catch (e) { thrown = e; }
  check('DB failure mid-way: error is raised (503, nothing saved message)', thrown && thrown.status === 503 && /nothing was saved/.test(thrown.message), thrown && thrown.message);
  check('DB failure mid-way: every already-inserted question is rolled back', (await count(c3)) === c0 && (await Question.countDocuments({ text: /^rollback q/ })) === 0);
  check('a clean batch still inserts through the same helper', (await insertAllOrNothing([mkDoc(10), mkDoc(11)])) === 2 && (await count(c3)) === c0 + 2);

  // ================= bad uploads =================
  r = await upload(null, null, { chapter: ch }, t);
  check('no file -> 400', r.s === 400, r.s);
  r = await upload(goodFile, 'q.xlsx', {}, t);
  check('no chapter -> 400', r.s === 400, r.s);
  r = await upload(goodFile, 'q.xlsx', { chapter: 'c'.repeat(24) }, t);
  check('unknown chapter -> 400', r.s === 400, r.s);
  r = await upload(Buffer.from('hello,world'), 'q.csv', { chapter: ch }, t);
  check('non-xlsx extension -> 400', r.s === 400 && /xlsx/i.test(r.j.message), J(r));
  r = await upload(Buffer.from('not really excel'), 'fake.xlsx', { chapter: ch }, t);
  check('corrupt .xlsx -> 400', r.s === 400, r.s);
  const wrong = new ExcelJS.Workbook(); const wsx = wrong.addWorksheet('Questions'); wsx.addRow(['Q', 'A', 'B']); wsx.addRow(['x', 'y', 'z']);
  r = await upload(Buffer.from(await wrong.xlsx.writeBuffer()), 'wrong.xlsx', { chapter: ch }, t);
  check('wrong header format -> 400 with template hint', r.s === 400 && /template/i.test(r.j.message), J(r));
  const old = new ExcelJS.Workbook(); const wso = old.addWorksheet('Questions');
  wso.addRow(['Question Type', 'Question', 'Correct Answer', 'Wrong Answer 1', 'Wrong Answer 2', 'Wrong Answer 3', 'Marks']);
  wso.addRow(['MCQ', 'Old template question', 'a', 'b', 'c', 'd', 1]);
  r = await upload(Buffer.from(await old.xlsx.writeBuffer()), 'old.xlsx', { chapter: ch }, t);
  check('OLD template with a Marks column -> 400 "download the latest template"', r.s === 400 && /old template/.test(r.j.message) && /latest template/.test(r.j.message), J(r));
  r = await upload(tplBuf, 'empty.xlsx', { chapter: ch }, t);
  check('template with no questions -> 400', r.s === 400, J(r));
  r = await upload(Buffer.alloc(6 * 1024 * 1024, 1), 'huge.xlsx', { chapter: ch }, t);
  check('file > 5MB -> 400', r.s === 400 && /5MB/.test(r.j.message), J(r));
  r = await upload(goodFile, 'q.xlsx', { chapter: ch }, null);
  check('import requires auth', r.s === 401, r.s);
  check('GET /questions/:id still works (route order)', (await json('GET', `/questions/${list.items[0]._id}`, null, a)).s === 200);

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
