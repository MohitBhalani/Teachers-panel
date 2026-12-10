// M10: Selection = master records + mappings (Board -> Medium -> Standard -> Subject -> Chapter), app selection, data upgrade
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
const names = (items) => items.map((x) => x.name).join();

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  const A = (m, p, b) => call(m, '/panel' + p, b, admin);
  const S = (m, p, b) => A(m, '/selection' + p, b);
  await A('POST', '/teachers', { name: 'Teacher Sel', email: 'tsel@t.com', password: 'pass1234' });
  const teacher = (await call('POST', '/panel/auth/login', { email: 'tsel@t.com', password: 'pass1234' })).j.data.token;

  // ================= masters: board / medium =================
  let r = await S('GET', '/mediums');
  const mediums = r.j.data.items;
  check('3 default mediums: Gujarati, Hindi, English', r.s === 200 && names(mediums) === 'Gujarati,Hindi,English', names(mediums));
  const [GUJ, HIN, ENG] = mediums.map((m) => m._id);
  const gseb = (await S('GET', '/boards')).j.data.items[0]._id;
  r = await S('GET', `/options/mediums?board=${gseb}`);
  check('seed links the default mediums to GSEB', names(r.j.data.items) === 'Gujarati,Hindi,English', J(r.j.data));

  r = await call('GET', '/panel/selection/mediums', null, teacher);
  check('teacher can read', r.s === 200);
  r = await call('POST', '/panel/selection/standards', { name: 'X' }, teacher);
  check('teacher cannot create (403)', r.s === 403, J(r));
  r = await call('GET', '/panel/selection/mediums');
  check('login required (401)', r.s === 401);

  r = await S('POST', '/mediums', { name: 'gujarati' });
  check('duplicate master (case-insensitive) -> 409 with the existing record', r.s === 409 && r.j.duplicate && r.j.existing[0]._id === GUJ, J(r));
  const cbse = (await S('POST', '/boards', { name: 'CBSE' })).j.data._id;
  r = await S('POST', '/boards', { name: ' cbse ' });
  check('duplicate board -> 409', r.s === 409, J(r));

  // ================= Board -> Medium =================
  r = await S('POST', '/board-mediums', { board: cbse, mediums: [ENG, GUJ] });
  check('link 2 mediums to CBSE', r.s === 201 && r.j.data.created.length === 2, J(r));
  r = await S('POST', '/board-mediums', { board: cbse, mediums: [ENG] });
  check('same medium linked twice -> 409 (no duplicate mapping)', r.s === 409, J(r));
  r = await S('POST', '/board-mediums', { board: cbse, mediums: [ENG, HIN] });
  check('partly linked -> only the new one is created', r.s === 201 && r.j.data.created.length === 1 && r.j.data.skipped.length === 1, J(r));
  const hinLink = r.j.data.created[0]._id;
  check('one medium master is shared (still 3 medium records)', (await col('media').countDocuments()) === 3);

  // ================= Board + Medium -> Standard =================
  const std1 = (await S('POST', '/standards', { name: '1st' })).j.data._id;
  r = await S('POST', '/standards', { name: '1ST' });
  check('standard master exists once (409 on "1ST")', r.s === 409 && r.j.existing[0]._id === std1, J(r));
  const std2 = (await S('POST', '/standards', { name: '2nd', order: 2 })).j.data._id;
  r = await S('POST', '/standard-mappings', { board: gseb, medium: GUJ, standards: [std1, std2] });
  check('link standards to GSEB + Gujarati', r.s === 201 && r.j.data.created.length === 2, J(r));
  r = await S('POST', '/standard-mappings', { board: cbse, medium: ENG, standards: [std1] });
  check('same standard linked to CBSE + English (reused, not re-created)', r.s === 201 && (await col('standards').countDocuments()) === 2, J(r));
  const icse = (await S('POST', '/boards', { name: 'ICSE' })).j.data._id;
  r = await S('POST', '/standard-mappings', { board: icse, medium: ENG, standards: [std1] });
  check('strict order: standard link without Board -> Medium link -> 400', r.s === 400 && /medium to the board first/i.test(r.j.message), J(r));
  r = await S('POST', '/standard-mappings', { board: gseb, medium: GUJ, standards: [std1] });
  check('duplicate standard link -> 409', r.s === 409);
  r = await S('GET', `/standard-mappings?standard=${std1}`);
  check('list links of one standard (2 combinations)', r.j.data.total === 2 && r.j.data.items.every((x) => x.board.name && x.medium.name), J(r.j.data));

  // ================= Board + Medium + Standard -> Subject =================
  const maths = (await S('POST', '/subjects', { name: 'Mathematics' })).j.data._id;
  const sci = (await S('POST', '/subjects', { name: 'Science' })).j.data._id;
  r = await S('POST', '/subject-mappings', { board: gseb, medium: GUJ, standard: std1, subjects: [maths, sci], marksOptions: [2, 50] });
  check('link 2 subjects to GSEB + Gujarati + 1st', r.s === 201 && r.j.data.created.length === 2 && J(r.j.data.created[0].marksOptions) === '[2,50]', J(r));
  const gMaths = r.j.data.created.find((x) => x.subject === maths)._id;
  r = await S('POST', '/subject-mappings', { board: cbse, medium: ENG, standard: std1, subjects: [maths], marksOptions: [1] });
  check('the same Mathematics master linked to CBSE (no new subject record)', r.s === 201 && (await col('subjects').countDocuments()) === 2, J(r));
  const cMaths = r.j.data.created[0]._id;
  r = await S('POST', '/subject-mappings', { board: cbse, medium: ENG, standard: std2, subjects: [maths] });
  check('strict order: subject link without standard link -> 400', r.s === 400 && /standard to the board/i.test(r.j.message), J(r));
  r = await S('POST', '/subject-mappings', { board: gseb, medium: GUJ, standard: std1, subjects: [maths] });
  check('duplicate subject link -> 409', r.s === 409);
  r = await S('PUT', `/subject-mappings/${cMaths}`, { marksOptions: [1, 3] });
  check('marks options are per combination', r.s === 200 && J(r.j.data.marksOptions) === '[1,3]', J(r));

  // ================= Subject combination -> Chapter (board-specific chapters) =================
  const mk = (name, extra = {}) => S('POST', '/chapters', { name, subject: maths, ...extra });
  const g1 = (await mk('Chapter 1')).j.data._id;
  const g2 = (await mk('Chapter 2')).j.data._id;
  const cA = (await mk('Chapter A')).j.data._id;
  const common = (await mk('Common Chapter')).j.data._id;
  r = await mk('chapter 1');
  check('same chapter name in the subject -> 409 asking to link or confirm', r.s === 409 && r.j.duplicate, J(r));
  r = await mk('Chapter 1', { allowDuplicate: true });
  check('different content -> separate chapter record after confirmation', r.s === 201, J(r));
  const g1b = r.j.data._id;
  r = await S('POST', '/chapter-mappings', { subjectMapping: gMaths, chapters: [g1, g2, common] });
  check('GSEB Maths gets Chapter 1, 2, Common (auto order)', r.s === 201 && r.j.data.created.map((x) => x.order).join() === '1,2,3', J(r));
  r = await S('POST', '/chapter-mappings', { subjectMapping: cMaths, chapters: [cA, common] });
  check('CBSE Maths gets Chapter A + the same Common chapter', r.s === 201, J(r));
  r = await S('POST', '/chapter-mappings', { subjectMapping: gMaths, chapters: [g1b] });
  check('two chapters with the same name in one combination -> 409', r.s === 409, J(r));
  const sciCh = (await S('POST', '/chapters', { name: 'Light', subject: sci })).j.data._id;
  r = await S('POST', '/chapter-mappings', { subjectMapping: gMaths, chapters: [sciCh] });
  check('chapter of another subject cannot be linked -> 400', r.s === 400, J(r));
  r = await S('GET', `/options/chapters?subject=${gMaths}`);
  check('GSEB Maths chapters in order', names(r.j.data.items) === 'Chapter 1,Chapter 2,Common Chapter', J(r.j.data));
  r = await S('GET', `/options/chapters?subject=${cMaths}`);
  check('CBSE Maths has its own chapters', names(r.j.data.items) === 'Chapter A,Common Chapter', J(r.j.data));
  r = await S('GET', `/chapters?subject=${maths}&search=common`);
  check('chapter master search + linkCount', r.j.data.total === 1 && r.j.data.items[0].linkCount === 2, J(r.j.data));

  // ================= dropdown options =================
  r = await S('GET', `/options/mediums?board=${cbse}`);
  check('options: CBSE mediums = linked ones', names(r.j.data.items) === 'Hindi,English,Gujarati' || names(r.j.data.items).split(',').sort().join() === 'English,Gujarati,Hindi', J(r.j.data));
  r = await S('GET', `/options/standards?board=${cbse}&medium=${ENG}`);
  check('options: standards of CBSE + English', names(r.j.data.items) === '1st', J(r.j.data));
  r = await S('GET', `/options/standards?board=${gseb}&medium=${GUJ}`);
  check('options: standards in order (1st, 2nd)', names(r.j.data.items) === '1st,2nd', J(r.j.data));
  r = await S('GET', `/options/subjects?board=${gseb}&medium=${GUJ}&standard=${std1}`);
  check('options: subject id = combination id', r.j.data.items.length === 2 && r.j.data.items.some((x) => x._id === gMaths && x.subject === maths), J(r.j.data));

  // ================= questions on shared chapters =================
  const q = (chapter, text, subject) => A('POST', '/questions', { type: 'MCQ', text, chapter, subject, correctAnswer: 'a', wrongAnswers: ['b', 'c', 'd'] });
  r = await q(common, 'Shared question', cMaths);
  check('question: master subject from the chapter, context = combination', r.s === 201 && r.j.data.subjectMaster.name === 'Mathematics' && r.j.data.subject._id === cMaths && r.j.data.board.name === 'CBSE' && r.j.data.combinations === 2, J(r.j.data));
  await q(g1, 'GSEB only question');
  r = await A('GET', `/questions?subject=${gMaths}`);
  check('GSEB filter: its own + shared questions', r.j.data.total === 2, J(r.j.data));
  r = await A('GET', `/questions?subject=${cMaths}`);
  check('CBSE filter: only the shared question', r.j.data.total === 1 && r.j.data.items[0].text === 'Shared question', J(r.j.data));
  r = await A('GET', `/questions?board=${cbse}`);
  check('board filter works through links', r.j.data.total === 1);
  r = await A('GET', `/questions?subject=${cMaths}&chapter=${g1}`);
  check('chapter outside the combination -> nothing', r.j.data.total === 0);

  // ================= delete / unlink rules =================
  r = await S('DELETE', `/standards/${std1}`);
  check('linked standard master cannot be deleted (409)', r.s === 409, J(r));
  r = await S('DELETE', `/subjects/${maths}`);
  check('subject master in use cannot be deleted (409)', r.s === 409, J(r));
  r = await S('DELETE', `/chapters/${common}`);
  check('chapter master in use cannot be deleted (409)', r.s === 409, J(r));
  const stdLink = (await S('GET', `/standard-mappings?board=${gseb}&medium=${GUJ}&standard=${std1}`)).j.data.items[0]._id;
  r = await S('DELETE', `/standard-mappings/${stdLink}`);
  check('standard link with subjects under it cannot be removed (409)', r.s === 409, J(r));
  r = await S('DELETE', `/subject-mappings/${gMaths}`);
  check('subject link with chapters cannot be removed (409)', r.s === 409, J(r));
  const g2Link = (await S('GET', `/chapter-mappings?subjectMapping=${gMaths}&chapter=${g2}`)).j.data.items[0]._id;
  r = await S('DELETE', `/chapter-mappings/${g2Link}`);
  check('remove chapter link: master chapter is kept', r.s === 200 && !!(await col('chapters').findOne({ _id: oid(g2) })), J(r));
  r = await S('DELETE', `/chapters/${g2}`);
  check('unlinked, unused chapter master can be deleted', r.s === 200, J(r));
  r = await S('DELETE', `/board-mediums/${hinLink}`);
  check('unused board-medium link can be removed', r.s === 200, J(r));
  const engLink = (await S('GET', `/board-mediums?board=${cbse}&medium=${ENG}`)).j.data.items[0]._id;
  r = await S('DELETE', `/board-mediums/${engLink}`);
  check('board-medium link with standards cannot be removed (409)', r.s === 409, J(r));
  r = await S('DELETE', `/mediums/${HIN}`);
  check('medium linked to GSEB cannot be deleted (409)', r.s === 409, J(r));

  // ================= app selection =================
  const s = await call('POST', '/app/auth/send-otp', { mobile: '9855000001', role: 'PARENT' });
  const app = (await call('POST', '/app/auth/verify-otp', { mobile: '9855000001', otp: s.j.data.devOtp })).j.data.token;
  r = await call('GET', `/app/mediums?board=${cbse}`, null, app);
  const am = Object.fromEntries(r.j.data.map((m) => [m.name, m.subjectCount]));
  check('app mediums: only linked ones, with subject counts', r.s === 200 && am.English === 1 && am.Gujarati === 0 && am.Hindi === undefined, J(r.j.data));
  r = await call('GET', '/app/mediums', null, app);
  check('app mediums: default board (GSEB)', r.j.data.find((m) => m.name === 'Gujarati').subjectCount === 2, J(r.j.data));
  r = await call('GET', `/app/standards?medium=${GUJ}`, null, app);
  check('app standards with medium = only standards having subjects', r.j.data.length === 1 && r.j.data[0].id === std1, J(r.j.data));
  r = await call('GET', `/app/standards?board=${gseb}`, null, app);
  check('app standards without medium = every linked standard', r.j.data.length === 2, J(r.j.data));
  r = await call('GET', `/app/subjects?standard=${std1}&medium=${GUJ}`, null, app);
  const am2 = r.j.data.find((x) => x.id === gMaths);
  check('app subjects: combination id + master id + availability', r.s === 200 && r.j.data.length === 2 && am2 && am2.subjectMasterId === maths && am2.medium.name === 'Gujarati' && am2.availableMarks === 2 && am2.marksOptions[0].available === true, J(r.j.data));
  r = await call('GET', `/app/subjects?board=${cbse}&standard=${std1}`, null, app);
  check('app subjects for CBSE', r.j.data.length === 1 && r.j.data[0].id === cMaths, J(r.j.data));
  r = await call('GET', `/app/chapters?subject=${cMaths}`, null, app);
  check('app chapters: board-specific list', r.j.data.map((c) => c.name).join() === 'Chapter A,Common Chapter' && r.j.data[1].questionCount === 1, J(r.j.data));

  // deactivation hides without breaking references
  await S('PUT', `/subjects/${maths}`, { isActive: false });
  r = await call('GET', `/app/subjects?standard=${std1}&medium=${GUJ}`, null, app);
  check('inactive master subject hidden in every combination', r.j.data.length === 1 && r.j.data[0].name === 'Science', J(r.j.data));
  await S('PUT', `/subjects/${maths}`, { isActive: true });
  await S('PUT', `/standard-mappings/${stdLink}`, { isActive: false });
  r = await call('GET', `/app/subjects?standard=${std1}&medium=${GUJ}`, null, app);
  check('inactive standard link hides its subjects', r.j.data.length === 0, J(r.j.data));
  await S('PUT', `/standard-mappings/${stdLink}`, { isActive: true });
  const cALink = (await S('GET', `/chapter-mappings?subjectMapping=${cMaths}&chapter=${cA}`)).j.data.items[0]._id;
  await S('PUT', `/chapter-mappings/${cALink}`, { isActive: false });
  r = await call('GET', `/app/chapters?subject=${cMaths}`, null, app);
  check('inactive chapter link hidden only in that combination', r.j.data.map((c) => c.name).join() === 'Common Chapter', J(r.j.data));
  await S('PUT', `/chapter-mappings/${cALink}`, { isActive: true });

  // rename master -> every combination
  await S('PUT', `/subjects/${maths}`, { name: 'Maths' });
  r = await call('GET', `/app/subjects?board=${cbse}&standard=${std1}`, null, app);
  check('renaming the master subject renames every combination', r.j.data[0].name === 'Maths', J(r.j.data));

  // test uses the combination
  const kid = (await (async () => { await call('PUT', '/app/me', { name: 'Parent' }, app); return call('POST', '/app/profiles', { name: 'Kid' }, app); })()).j.data.id;
  r = await call('POST', '/app/tests/start', { profileId: kid, subjectId: cMaths, chapterIds: [common], totalMarks: 1 }, app);
  check('test on CBSE combination: meta from the combination', r.s === 201 && r.j.data.meta.boardName === 'CBSE' && r.j.data.meta.mediumName === 'English' && r.j.data.meta.subjectName === 'Maths', J(r));
  r = await call('POST', '/app/tests/start', { profileId: kid, subjectId: cMaths, chapterIds: [g1], totalMarks: 1 }, app);
  check('chapter of another combination rejected', r.s === 400, J(r));
  r = await S('DELETE', `/subject-mappings/${cMaths}`);
  check('combination with tests cannot be removed (409)', r.s === 409, J(r));

  // ================= fixing a wrong selection =================
  const wrongSub = (await S('POST', '/subjects', { name: 'Wrong Place' })).j.data._id;
  const wsm = (await S('POST', '/subject-mappings', { board: gseb, medium: GUJ, standard: std1, subjects: [wrongSub] })).j.data.created[0]._id;
  const wch = (await S('POST', '/chapters', { name: 'WP 1', subject: wrongSub })).j.data._id;
  await S('POST', '/chapter-mappings', { subjectMapping: wsm, chapters: [wch] });
  r = await S('PUT', `/subject-mappings/${wsm}/move`, { standard: std2 });
  check('subject link moved to the right standard (same id, chapters follow)', r.s === 200 && r.j.data._id === wsm && r.j.data.standard._id === std2 && (await col('chaptermappings').countDocuments({ subjectMapping: oid(wsm) })) === 1, J(r));
  r = await S('PUT', `/subject-mappings/${wsm}/move`, { board: cbse, medium: ENG, standard: std2 });
  check('move needs the parent link (strict order) -> 400', r.s === 400, J(r));
  r = await S('PUT', `/subject-mappings/${wsm}/move`, { standard: std2 });
  check('move to the same place -> 400', r.s === 400, J(r));
  r = await S('PUT', `/subject-mappings/${cMaths}/move`, { standard: std2 });
  check('subject combination with tests cannot be moved (409)', r.s === 409, J(r));
  const std2Link = (await S('GET', `/standard-mappings?board=${gseb}&medium=${GUJ}&standard=${std2}`)).j.data.items[0]._id;
  r = await S('PUT', `/standard-mappings/${std2Link}/move`, { board: cbse, medium: ENG });
  const movedSm = await col('subjectmappings').findOne({ _id: oid(wsm) });
  check('standard link moved with the subjects under it', r.s === 200 && String(movedSm.board) === cbse && String(movedSm.medium) === ENG, J(r));
  const cStd1Link = (await S('GET', `/standard-mappings?board=${cbse}&medium=${ENG}&standard=${std1}`)).j.data.items[0]._id;
  r = await S('PUT', `/standard-mappings/${cStd1Link}/move`, { medium: GUJ });
  check('standard link whose subject has tests cannot be moved (409)', r.s === 409, J(r));
  // chapter linked to the wrong combination
  const mv = (await S('POST', '/chapters', { name: 'Moving', subject: maths })).j.data._id;
  const mvLink = (await S('POST', '/chapter-mappings', { subjectMapping: gMaths, chapters: [mv] })).j.data.created[0]._id;
  r = await S('PUT', `/chapter-mappings/${mvLink}/move`, { subjectMapping: cMaths });
  check('chapter link moved to another combination of the same subject', r.s === 200 && r.j.data.subjectMapping._id === cMaths, J(r));
  r = await S('PUT', `/chapter-mappings/${mvLink}/move`, { subjectMapping: wsm });
  check('chapter cannot be moved to another subject\'s combination (400)', r.s === 400, J(r));
  // chapter created under the wrong subject
  const lone = (await S('POST', '/chapters', { name: 'Lone', subject: sci })).j.data._id;
  await A('POST', '/questions', { type: 'MCQ', text: 'Lone question', chapter: lone, correctAnswer: 'a', wrongAnswers: ['b', 'c', 'd'] });
  r = await S('PUT', `/chapters/${lone}`, { subject: maths });
  const loneQ = await col('questions').findOne({ text: 'Lone question' });
  check('unlinked chapter: subject corrected, its questions follow', r.s === 200 && String(r.j.data.subject) === maths && String(loneQ.subject) === maths, J(r));
  r = await S('PUT', `/chapters/${g1}`, { subject: sci });
  check('linked chapter: subject change blocked (409)', r.s === 409, J(r));

  // ================= create once, add to many places =================
  const MH = (await S('POST', '/mediums', { name: 'Multi Hindi', links: [{ board: gseb }, { board: cbse }] })).j.data;
  check('medium created and added to 2 boards in one step', MH.linked === 2 && (await col('boardmediums').countDocuments({ medium: oid(MH._id) })) === 2, J(MH));
  await S('POST', '/board-mediums', { board: gseb, mediums: [ENG] }).catch(() => {});
  r = await S('POST', '/standards', { name: 'Multi 11th', links: [{ board: gseb, medium: GUJ }, { board: gseb, medium: MH._id }, { board: cbse, medium: MH._id }] });
  const std11 = r.j.data._id;
  check('standard created and added to 3 Board + Medium places', r.s === 201 && r.j.data.linked === 3 && (await col('standardmappings').countDocuments({ standard: oid(std11) })) === 3, J(r));
  const emptyBoard = (await S('POST', '/boards', { name: 'Multi Empty Board' })).j.data._id;
  const nStd = await col('standards').countDocuments();
  r = await S('POST', '/standards', { name: 'Multi 12th', links: [{ board: gseb, medium: GUJ }, { board: emptyBoard, medium: GUJ }] });
  check('one invalid place (medium not on that board) -> 400, nothing created', r.s === 400 && (await col('standards').countDocuments()) === nStd, J(r));
  r = await S('POST', '/standards', { name: 'multi 11TH', links: [{ board: gseb, medium: GUJ }] });
  check('same name again -> 409 duplicate (pick the existing one)', r.s === 409 && r.j.duplicate === true && r.j.existing[0]._id === std11, J(r));
  r = await S('POST', '/standard-mappings', { targets: [{ board: gseb, medium: GUJ }, { board: gseb, medium: ENG }], standards: [std11] });
  check('existing standard added to more places (already added one skipped)', r.s === 201 && r.j.data.created.length === 1 && r.j.data.skipped.length === 1, J(r));
  r = await S('POST', '/subjects', { name: 'Multi Sci', marksOptions: [25, 50], links: [{ board: gseb, medium: GUJ, standard: std11 }, { board: gseb, medium: MH._id, standard: std11 }] });
  const multiSub = r.j.data._id;
  const msms = await col('subjectmappings').find({ subject: oid(multiSub) }).toArray();
  check('subject created in 2 Board + Medium + Standard places with marks', r.s === 201 && msms.length === 2 && msms.every((x) => x.marksOptions.length === 2 && x.name === 'Multi Sci'), J(r));
  r = await S('POST', '/chapters', { name: 'Multi Ch 1', subject: multiSub, links: msms.map((x) => ({ subjectMapping: String(x._id) })) });
  check('chapter created and added to both subject combinations', r.s === 201 && r.j.data.linked === 2, J(r));
  r = await S('POST', '/chapters', { name: 'Multi Ch 2', subject: multiSub, links: [{ subjectMapping: gMaths }] });
  check('chapter cannot be added to another subject\'s combination (400)', r.s === 400 && !(await col('chapters').findOne({ name: 'Multi Ch 2' })), J(r));
  r = await S('POST', '/chapters', { name: 'multi ch 1', subject: multiSub, allowDuplicate: true, links: [{ subjectMapping: String(msms[0]._id) }] });
  check('separate same-name chapter in a combination that already has it -> 409', r.s === 409, J(r));
  r = await S('POST', '/standard-mappings', { board: gseb, targets: [{ board: gseb, medium: GUJ }], standards: [std11] });
  check('one place and targets together -> 400', r.s === 400, J(r));

  // ================= upgrade of old data =================
  const { ensureDefaults } = require(path.join(ROOT, 'src/modules/selection/defaults'));
  const now = new Date();
  // an old database has no unique name index yet
  for (const c of ['standards', 'subjects']) await col(c).dropIndex('name_1');
  const oStd = await col('standards').insertOne({ name: '1st', board: oid(icse), isActive: true, createdAt: now, updatedAt: now }); // same name as an existing master
  const oStd9 = await col('standards').insertOne({ name: 'Std 9', board: oid(icse), isActive: true, createdAt: now, updatedAt: now });
  const oSub = await col('subjects').insertOne({ name: 'Maths', standard: oStd.insertedId, medium: oid(HIN), marksOptions: [5], isActive: true, createdAt: now, updatedAt: now });
  const oSub2 = await col('subjects').insertOne({ name: 'Old History', standard: oStd9.insertedId, marksOptions: [], isActive: true, createdAt: now, updatedAt: now }); // no medium
  const oCh = await col('chapters').insertOne({ name: 'Chapter 1', subject: oSub.insertedId, order: 4, isActive: true, createdAt: now, updatedAt: now });
  const oCh2 = await col('chapters').insertOne({ name: 'H1', subject: oSub2.insertedId, order: 1, isActive: false, createdAt: now, updatedAt: now });
  const oQ = await col('questions').insertOne({ type: 'MCQ', text: 'legacy', textKey: 'legacy', options: [{ _id: oid('a'.repeat(24)), text: 'x' }, { _id: oid('b'.repeat(24)), text: 'y' }], correctOptionId: oid('a'.repeat(24)), marks: 1, board: oid(icse), standard: oStd.insertedId, medium: oid(HIN), subject: oSub.insertedId, chapter: oCh.insertedId, source: 'MANUAL', isActive: true });
  await col('plans').insertOne({ subject: oSub.insertedId, yearlyPricePaise: 10000, isActive: true, createdAt: now, updatedAt: now });
  await ensureDefaults();
  await ensureDefaults(); // idempotent

  check('old standard merged into the existing "1st" master', !(await col('standards').findOne({ _id: oStd.insertedId })) && (await col('standards').countDocuments({ name: '1st' })) === 1);
  check('old standard with a new name becomes a master (board removed)', !('board' in (await col('standards').findOne({ _id: oStd9.insertedId }))));
  const sm1 = await col('subjectmappings').findOne({ _id: oSub.insertedId });
  check('old subject id kept as the combination id (ICSE + Hindi + 1st + Maths master)', sm1 && String(sm1.board) === icse && String(sm1.medium) === HIN && String(sm1.standard) === std1 && String(sm1.subject) === maths && J(sm1.marksOptions) === '[5]', J(sm1));
  const sm2 = await col('subjectmappings').findOne({ _id: oSub2.insertedId });
  const hist = await col('subjects').findOne({ name: 'Old History' });
  check('subject without medium -> Gujarati; master subject created', sm2 && String(sm2.medium) === GUJ && hist && String(sm2.subject) === String(hist._id), J(sm2));
  const bmL = await col('boardmediums').findOne({ board: oid(icse), medium: oid(HIN) });
  const stL = await col('standardmappings').findOne({ board: oid(icse), medium: oid(HIN), standard: oid(std1) });
  check('board -> medium and standard links created for old data', !!bmL && !!stL, J({ bmL, stL, all: await col('boardmediums').find({ board: oid(icse) }).toArray() }));
  const c1 = await col('chapters').findOne({ _id: oCh.insertedId });
  const cl1 = await col('chaptermappings').findOne({ chapter: oCh.insertedId });
  check('old chapter keeps its id, points to the master subject, linked with its order', String(c1.subject) === maths && cl1 && String(cl1.subjectMapping) === String(oSub.insertedId) && cl1.order === 4, J({ c1, cl1 }));
  const cl2 = await col('chaptermappings').findOne({ chapter: oCh2.insertedId });
  check('inactive old chapter -> inactive link', cl2 && cl2.isActive === false, J(cl2));
  const lq = await col('questions').findOne({ _id: oQ.insertedId });
  check('old question: subject -> master, board/standard/medium removed', String(lq.subject) === maths && !('board' in lq) && !('medium' in lq) && !('standard' in lq), J(lq));
  check('no legacy subject left; 1 master per name', (await col('subjects').countDocuments({ standard: { $exists: true } })) === 0 && (await col('subjects').countDocuments({ name: 'Maths' })) === 1);
  const sIdx = (await col('subjects').indexes()).map((i) => i.name);
  check('subjects: old indexes dropped, unique name index present', sIdx.includes('name_1') && !sIdx.includes('standard_1_medium_1_name_1'), J(sIdx));
  r = await A('GET', '/plans');
  const lp = r.j.data.items.find((p) => p.subject?._id === String(oSub.insertedId));
  check('old plan still resolves (board / standard / medium)', lp && lp.board.name === 'ICSE' && lp.medium.name === 'Hindi' && lp.standard.name === '1st', J(r.j.data.items));
  r = await A('GET', `/questions?subject=${oSub.insertedId}`);
  check('old question found under its old combination', r.j.data.total === 1 && r.j.data.items[0].board.name === 'ICSE', J(r.j.data));

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
