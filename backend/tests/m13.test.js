const path = require('path');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const B = 'http://localhost:5079/api/panel';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 500)}`); };
const J = (x) => JSON.stringify(x);
const call = async (method, p, body, token) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const col = (n) => mongoose.connection.collection(n);
const sameSet = (a, b) => J([...a].sort()) === J([...b].sort());

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const admin = (await call('POST', '/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data;
  const A = (m, p, b) => call(m, p, b, admin.token);
  const SEL = require('./helpers/selection')((m, p, b) => A(m, '/selection' + p, b));
  const { KEYS } = require(path.join(ROOT, 'src/modules/permissions/catalog'));

  // ================= catalog + default roles =================
  let r = await A('GET', '/permissions');
  check('permission catalog is grouped and lists every key', r.s === 200 && sameSet(r.j.data.groups.flatMap((g) => g.items.map((i) => i.key)), KEYS) && r.j.data.groups.map((g) => g.group).join() === 'Question Bank,Selection,Subscription plans,Payments', J(r.j.data.groups.map((g) => g.group)));
  check('catalog says which permission includes which', r.j.data.implies['selection.manage'][0] === 'selection.view' && r.j.data.implies['plans.manage'][0] === 'plans.view' && r.j.data.implies['orders.refund'][0] === 'orders.view');
  r = await A('GET', '/roles');
  const roles = Object.fromEntries(r.j.data.map((x) => [x.name, x]));
  check('3 default roles exist and are system roles', r.s === 200 && ['Teacher', 'Senior Teacher', 'Manager'].every((n) => roles[n] && roles[n].isSystem), J(r.j.data.map((x) => x.name)));
  check('"Teacher" role: add + import + EDIT, but NOT delete', sameSet(roles.Teacher.permissions, ['questions.create', 'questions.import', 'questions.edit']), J(roles.Teacher.permissions));
  check('"Senior Teacher" = Teacher + delete', sameSet(roles['Senior Teacher'].permissions, ['questions.create', 'questions.import', 'questions.edit', 'questions.delete']));
  check('"Manager" can also manage selection and see plans / orders / transactions', ['selection.manage', 'plans.view', 'orders.view', 'transactions.view'].every((k) => roles.Manager.permissions.includes(k)));
  check('Super Admin /auth/me: every permission + roleName', sameSet(admin.user.permissions, KEYS) && admin.user.roleName === 'Super Admin' && admin.user.role === 'SUPER_ADMIN', J(admin.user));

  // ================= data for question tests =================
  const bid = (await A('POST', '/selection/boards', { name: 'GSEB' })).j.data._id;
  const MED = (await A('GET', '/selection/mediums')).j.data.items[0]._id;
  const std = await SEL.standard({ board: bid, name: 'Std 5' });
  const sub = await SEL.subject({ board: bid, medium: MED, standard: std, name: 'Maths' });
  const ch = await SEL.chapter(sub, 'Ch 1');
  const qBody = (text) => ({ type: 'MCQ', text, chapter: ch, correctAnswer: 'a', wrongAnswers: ['b', 'c', 'd'] });

  // ================= default teacher: edit yes, delete no =================
  r = await A('POST', '/teachers', { name: 'Default Teacher', email: 'dt@t.com', password: 'pass1234', role: 'SUPER_ADMIN' });
  check('teacher created with the default "Teacher" role (a role field in the body cannot make a Super Admin)', r.s === 201 && r.j.data.roleName === 'Teacher' && r.j.data.role === 'TEACHER' && sameSet(r.j.data.permissions, roles.Teacher.permissions) && r.j.data.customized === false, J(r.j.data));
  const dt = r.j.data;
  const dtLogin = (await call('POST', '/auth/login', { email: 'dt@t.com', password: 'pass1234' })).j.data;
  const T = dtLogin.token;
  check('login returns roleName + effective permission list', dtLogin.user.roleName === 'Teacher' && sameSet(dtLogin.user.permissions, roles.Teacher.permissions), J(dtLogin.user));
  r = await call('POST', '/questions', qBody('Teacher made this'), T);
  check('default teacher can ADD a question', r.s === 201, J(r));
  const q1 = r.j.data;
  r = await call('PUT', `/questions/${q1._id}`, qBody('Teacher edited this'), T);
  check('default teacher can EDIT questions', r.s === 200 && r.j.data.text === 'Teacher edited this', J(r));
  r = await call('DELETE', `/questions/${q1._id}`, null, T);
  check('default teacher can NOT delete (403)', r.s === 403, J(r));
  r = await call('GET', '/questions/import/template', null, T);
  check('default teacher can use Excel import (template 200)', r.s === 200, r.s);
  r = await call('GET', `/questions?chapter=${ch}`, null, T);
  check('default teacher can view the question bank', r.s === 200 && r.j.data.total === 1);
  r = await call('GET', '/selection/boards', null, T);
  check('selection lists are readable (needed for the question form)', r.s === 200);

  const denied = async (label, method, p, body) => { const x = await call(method, p, body, T); check(`default teacher denied: ${label} (403)`, x.s === 403, `${x.s} ${J(x.j)}`); };
  await denied('create board', 'POST', '/selection/boards', { name: 'Hack' });
  await denied('edit board', 'PUT', `/selection/boards/${bid}`, { name: 'Hack' });
  await denied('delete chapter', 'DELETE', `/selection/chapters/${ch}`);
  await denied('link standard', 'POST', '/selection/standard-mappings', { board: bid, medium: MED, standards: [std] });
  await denied('see plans', 'GET', '/plans');
  await denied('create plan', 'POST', '/plans', {});
  await denied('see orders', 'GET', '/orders');
  await denied('orders summary', 'GET', '/payments/summary');
  await denied('orders export', 'GET', '/orders/export');
  await denied('mark refunded', 'PATCH', `/orders/${'a'.repeat(24)}/mark-refunded`, {});
  await denied('see transactions', 'GET', '/transactions');
  await denied('transactions export', 'GET', '/transactions/export');
  await denied('list teachers', 'GET', '/teachers');
  await denied('create teacher', 'POST', '/teachers', { name: 'x y', email: 'x@y.com', password: 'abcdef' });
  await denied('edit teacher (own account)', 'PUT', `/teachers/${dt._id}`, { permissions: KEYS });
  await denied('list roles', 'GET', '/roles');
  await denied('create role', 'POST', '/roles', { name: 'Evil', permissions: KEYS });
  await denied('permission catalog', 'GET', '/permissions');
  r = await call('GET', '/dashboard', null, T);
  check('dashboard works; teachers count + refundPending are hidden (null)', r.s === 200 && r.j.data.teachers === null && r.j.data.refundPending === null, J(r.j.data));

  // ================= Super Admin toggles single permissions (same token, immediate) =================
  r = await A('PUT', `/teachers/${dt._id}`, { permissions: [...roles.Teacher.permissions, 'questions.delete'] });
  check('toggle ON "delete" for one teacher: stored as an override, role unchanged', r.s === 200 && r.j.data.roleName === 'Teacher' && r.j.data.permissions.includes('questions.delete') && J(r.j.data.overrides) === J({ 'questions.delete': true }) && r.j.data.customized === true, J(r.j.data));
  r = await call('DELETE', `/questions/${q1._id}`, null, T);
  check('...and it works IMMEDIATELY with the same login token', r.s === 200, J(r));
  r = await A('PUT', `/teachers/${dt._id}`, { permissions: ['questions.create', 'questions.import'] });
  check('toggle OFF "edit" (and keep delete off)', r.s === 200 && J(r.j.data.overrides) === J({ 'questions.edit': false }), J(r.j.data));
  const q2 = (await call('POST', '/questions', qBody('Second question'), T)).j.data;
  r = await call('PUT', `/questions/${q2._id}`, qBody('Edited?'), T);
  check('edit is now blocked immediately (403)', r.s === 403, J(r));
  r = await call('GET', '/auth/me', null, T);
  check('/auth/me shows the live permission list', sameSet(r.j.data.permissions, ['questions.create', 'questions.import']), J(r.j.data));
  r = await A('PUT', `/teachers/${dt._id}`, { permissions: [] });
  check('all toggles off -> no permissions at all', r.s === 200 && r.j.data.permissions.length === 0);
  r = await call('POST', '/questions', qBody('No create right'), T);
  check('without "add questions" a teacher cannot add (403)', r.s === 403);
  r = await call('GET', '/questions/import/template', null, T);
  check('without "import" the Excel template is blocked (403)', r.s === 403);
  r = await call('GET', `/questions?chapter=${ch}`, null, T);
  check('viewing the question bank is always allowed', r.s === 200);
  const fd = new FormData(); fd.append('file', new Blob([Buffer.from('x')]), 'a.png');
  const up = await fetch(`${B}/uploads/question-image`, { method: 'POST', headers: { Authorization: `Bearer ${T}` }, body: fd });
  check('image upload needs add/edit permission (403 here)', up.status === 403, up.status);

  // ================= extra sidebar modules =================
  const give = async (perms) => (await A('PUT', `/teachers/${dt._id}`, { permissions: perms })).j.data;
  let g = await give(['orders.view']);
  check('orders.view: sees orders + summary', (await call('GET', '/orders', null, T)).s === 200 && (await call('GET', '/payments/summary', null, T)).s === 200 && (await call('GET', '/orders/export', null, T)).s === 200);
  check('orders.view: still no transactions, no refund, no plans', (await call('GET', '/transactions', null, T)).s === 403 && (await call('PATCH', `/orders/${'a'.repeat(24)}/mark-refunded`, {}, T)).s === 403 && (await call('GET', '/plans', null, T)).s === 403);
  check('dashboard shows refundPending (a number) for orders.view', (await call('GET', '/dashboard', null, T)).j.data.refundPending === 0);
  g = await give(['orders.refund']);
  check('orders.refund automatically includes orders.view', sameSet(g.permissions, ['orders.view', 'orders.refund']), J(g.permissions));
  r = await call('PATCH', `/orders/${'a'.repeat(24)}/mark-refunded`, {}, T);
  check('orders.refund passes the guard (404 = guard passed, order unknown)', r.s === 404, r.s);
  g = await give(['transactions.view']);
  check('transactions.view: transactions + summary OK, orders blocked', (await call('GET', '/transactions', null, T)).s === 200 && (await call('GET', '/payments/summary', null, T)).s === 200 && (await call('GET', '/orders', null, T)).s === 403 && (await call('GET', '/transactions/export', null, T)).s === 200);
  g = await give(['plans.view']);
  check('plans.view: can read plans but not create (guard 403)', (await call('GET', '/plans', null, T)).s === 200 && (await call('POST', '/plans', {}, T)).s === 403 && (await call('DELETE', `/plans/${'b'.repeat(24)}`, null, T)).s === 403);
  g = await give(['plans.manage']);
  check('plans.manage includes plans.view; create passes the guard (400 = validation, not 403)', sameSet(g.permissions, ['plans.view', 'plans.manage']) && (await call('POST', '/plans', {}, T)).s === 400 && (await call('GET', '/plans', null, T)).s === 200);
  g = await give(['selection.view']);
  check('selection.view alone: no writes', (await call('POST', '/selection/boards', { name: 'ICSE' }, T)).s === 403);
  g = await give(['selection.manage']);
  check('selection.manage includes selection.view', sameSet(g.permissions, ['selection.view', 'selection.manage']), J(g.permissions));
  r = await call('POST', '/selection/boards', { name: 'ICSE' }, T);
  check('selection.manage can add a board', r.s === 201, J(r));
  const icse = r.j.data._id;
  check('selection.manage can edit and delete it', (await call('PUT', `/selection/boards/${icse}`, { name: 'ICSE 2' }, T)).s === 200 && (await call('DELETE', `/selection/boards/${icse}`, null, T)).s === 200);
  r = await call('POST', '/selection/standards', { name: 'Std 6' }, T);
  check('selection.manage can create a master standard', r.s === 201, J(r));
  r = await call('POST', '/selection/standard-mappings', { board: bid, medium: MED, standards: [r.j.data._id] }, T);
  check('selection.manage can link it (Board + Medium -> Standard)', r.s === 201, J(r));
  check('selection.manage did NOT open payments / teachers / roles', (await call('GET', '/orders', null, T)).s === 403 && (await call('GET', '/teachers', null, T)).s === 403 && (await call('GET', '/roles', null, T)).s === 403);

  // ================= roles =================
  r = await A('POST', '/roles', { name: 'Reviewer', description: 'Edits questions and sees orders', permissions: ['questions.edit', 'orders.view'] });
  check('create a custom role', r.s === 201 && r.j.data.isSystem === false && r.j.data.teacherCount === 0, J(r));
  const reviewer = r.j.data;
  r = await A('POST', '/roles', { name: 'Reviewer' });
  check('duplicate role name -> 409', r.s === 409);
  r = await A('POST', '/roles', { name: 'Bad', permissions: ['questions.fly'] });
  check('unknown permission key -> 400', r.s === 400);
  r = await A('POST', '/roles', { name: 'x' });
  check('role name too short -> 400', r.s === 400);
  r = await A('PUT', `/roles/${roles.Teacher._id}`, { name: 'Renamed' });
  check('default role cannot be renamed (400)', r.s === 400);
  r = await A('DELETE', `/roles/${roles.Teacher._id}`);
  check('default role cannot be deleted (400)', r.s === 400);
  r = await A('PUT', `/teachers/${dt._id}`, { roleId: reviewer._id });
  check('assign a role: permissions come from the role, overrides reset', r.s === 200 && r.j.data.roleName === 'Reviewer' && sameSet(r.j.data.permissions, ['questions.edit', 'orders.view']) && J(r.j.data.overrides) === '{}' && r.j.data.customized === false, J(r.j.data));
  r = await A('PUT', `/teachers/${dt._id}`, { roleId: 'f'.repeat(24) });
  check('unknown role id -> 400', r.s === 400);
  r = await A('PUT', `/teachers/${dt._id}`, { permissions: ['questions.edit', 'orders.view', 'questions.delete'] });
  check('then one extra toggle on top of the role (override: delete)', r.j.data.roleName === 'Reviewer' && J(r.j.data.overrides) === J({ 'questions.delete': true }));
  r = await A('PUT', `/roles/${reviewer._id}`, { permissions: ['orders.view'] });
  check('role edit: teacherCount is reported', r.s === 200 && r.j.data.teacherCount === 1);
  r = await call('GET', '/auth/me', null, T);
  check('changing a ROLE reaches its teachers at once; their own override stays (edit gone, delete kept)', sameSet(r.j.data.permissions, ['orders.view', 'questions.delete']), J(r.j.data.permissions));
  r = await A('DELETE', `/roles/${reviewer._id}`);
  check('role in use cannot be deleted (409, says how many teachers)', r.s === 409 && /1 teacher/.test(r.j.message), J(r));
  r = await A('GET', '/roles');
  check('role list shows teacherCount', r.j.data.find((x) => x.name === 'Reviewer').teacherCount === 1 && r.j.data.find((x) => x.name === 'Teacher').teacherCount >= 0);
  r = await A('GET', `/teachers?roleId=${reviewer._id}`);
  check('filter teachers by role', r.j.data.total === 1 && r.j.data.items[0]._id === dt._id);
  await A('PUT', `/teachers/${dt._id}`, { roleId: roles.Teacher._id });
  r = await A('DELETE', `/roles/${reviewer._id}`);
  check('unused custom role can be deleted', r.s === 200);

  // ================= listing / misc =================
  r = await A('GET', '/teachers');
  check('teacher list carries role + effective permissions (no password)', r.s === 200 && r.j.data.items.every((x) => x.roleName && Array.isArray(x.permissions) && !('password' in x)) && !r.j.data.items.some((x) => x.role === 'SUPER_ADMIN'), J(r.j.data.items[0]));
  r = await A('POST', '/teachers', { name: 'Odd Teacher', email: 'odd@t.com', password: 'pass1234', permissions: ['questions.fly'] });
  check('teacher with unknown permission key -> 400', r.s === 400);
  r = await A('POST', '/teachers', { name: 'Custom Teacher', email: 'ct@t.com', password: 'pass1234', roleId: roles['Senior Teacher']._id, permissions: ['questions.create', 'orders.view'] });
  check('create with role + custom list: overrides = difference from the role', r.s === 201 && sameSet(r.j.data.permissions, ['questions.create', 'orders.view']) && r.j.data.overrides['questions.delete'] === false && r.j.data.overrides['orders.view'] === true, J(r.j.data));
  await A('PUT', `/teachers/${dt._id}`, { isActive: false });
  r = await call('GET', '/auth/me', null, T);
  check('deactivated teacher is locked out at once (401)', r.s === 401);

  // ================= upgrade of teachers created with the old 2-flag system =================
  const { ensurePermissionData } = require(path.join(ROOT, 'src/modules/permissions/defaults'));
  const hash = await bcrypt.hash('pass1234', 10);
  const legacy = async (email, perms) => (await col('admins').insertOne({ name: `Legacy ${email}`, email, password: hash, role: 'TEACHER', permissions: perms, isActive: true, createdAt: new Date(), updatedAt: new Date() })).insertedId;
  const l1 = await legacy('l1@t.com', { canEditQuestions: false, canDeleteQuestions: false });
  const l2 = await legacy('l2@t.com', { canEditQuestions: true, canDeleteQuestions: true });
  const l3 = await legacy('l3@t.com', { canEditQuestions: true, canDeleteQuestions: false });
  await ensurePermissionData();
  const teacherRole = await col('roles').findOne({ name: 'Teacher' });
  const d1 = await col('admins').findOne({ _id: l1 }), d2 = await col('admins').findOne({ _id: l2 }), d3 = await col('admins').findOne({ _id: l3 });
  check('legacy teachers moved to the "Teacher" role, old flags removed', [d1, d2, d3].every((d) => String(d.roleRef) === String(teacherRole._id) && !('permissions' in d)), J(d1));
  check('legacy (no edit, no delete) keeps NO edit', J(d1.permissionOverrides) === J({ 'questions.edit': false }), J(d1.permissionOverrides));
  check('legacy (edit + delete) keeps delete', J(d2.permissionOverrides) === J({ 'questions.delete': true }), J(d2.permissionOverrides));
  check('legacy (edit only) = plain "Teacher" role', J(d3.permissionOverrides) === '{}', J(d3.permissionOverrides));
  const l1Login = (await call('POST', '/auth/login', { email: 'l1@t.com', password: 'pass1234' })).j.data;
  check('legacy teacher logs in with the same password and has the carried-over rights', sameSet(l1Login.user.permissions, ['questions.create', 'questions.import']), J(l1Login.user));
  await ensurePermissionData();
  check('upgrade is idempotent (running again changes nothing)', J((await col('admins').findOne({ _id: l2 })).permissionOverrides) === J({ 'questions.delete': true }));
  await col('roles').updateOne({ name: 'Teacher' }, { $set: { permissions: ['questions.create', 'questions.import', 'questions.edit', 'questions.delete'] } });
  await ensurePermissionData();
  check("an admin's edit of a default role is never overwritten at startup", sameSet((await col('roles').findOne({ name: 'Teacher' })).permissions, ['questions.create', 'questions.import', 'questions.edit', 'questions.delete']));
  check('default roles are not duplicated', (await col('roles').countDocuments({ name: 'Teacher' })) === 1);

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
