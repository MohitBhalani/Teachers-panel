const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ExcelJS = require('exceljs');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'http://localhost:5076';
const B = `${BASE}/api`;
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { (cond ? pass++ : fail++); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + String(extra).slice(0, 500)}`); };
const J = (x) => JSON.stringify(x);
const call = async (method, p, body, token) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const upload = async (buf, name = 'photo.png', { field = 'file', token } = {}) => {
  const fd = new FormData();
  if (buf) fd.append(field, new Blob([buf]), name);
  const r = await fetch(B + '/panel/uploads/question-image', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};

// ---- tiny valid-signature images ----
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082', 'hex');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'binary'), Buffer.from([0xff, 0xd9])]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(20)]);
const uploadsDir = path.join(ROOT, 'uploads', 'question-images');
const fileOf = (publicId) => path.join(uploadsDir, path.basename(publicId));
const exists = (publicId) => fs.existsSync(fileOf(publicId));

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const admin = (await call('POST', '/panel/auth/login', { email: 'admin@example.com', password: 'Admin@12345' })).j.data.token;
  await call('POST', '/panel/teachers', { name: 'Teacher Img', email: 'timg@t.com', password: 'pass1234', permissions: ['questions.create'] }, admin);
  await call('POST', '/panel/teachers', { name: 'Teacher Img2', email: 'timg2@t.com', password: 'pass1234', permissions: ['questions.create', 'questions.edit', 'questions.delete'] }, admin);
  const teacher = (await call('POST', '/panel/auth/login', { email: 'timg@t.com', password: 'pass1234' })).j.data.token;
  const power = (await call('POST', '/panel/auth/login', { email: 'timg2@t.com', password: 'pass1234' })).j.data.token;

  // ================= upload: auth =================
  let r = await upload(PNG);
  check('upload needs login (401)', r.s === 401, r.s);
  const s = await call('POST', '/app/auth/send-otp', { mobile: '9844000001', role: 'PARENT' });
  const app = (await call('POST', '/app/auth/verify-otp', { mobile: '9844000001', otp: s.j.data.devOtp })).j.data.token;
  r = await upload(PNG, 'a.png', { token: app });
  check('app token rejected on panel upload (401)', r.s === 401, r.s);

  // ================= upload: valid =================
  r = await upload(PNG, 'a.png', { token: teacher });
  check('teacher (no extra perms) can upload PNG -> 201', r.s === 201 && r.j.success, J(r));
  const png = r.j.data;
  check('response: url under /uploads/question-images, publicId, provider local, bytes', png.url.startsWith(`${BASE}/uploads/question-images/`) && /^question-images\/[a-f0-9]{24}\.png$/.test(png.publicId) && png.url === `${BASE}/uploads/${png.publicId}` && png.provider === 'local' && png.bytes === PNG.length, J(png));
  check('file saved on disk', exists(png.publicId));
  const get = await fetch(png.url);
  const gotBytes = Buffer.from(await get.arrayBuffer());
  check('image is served: 200, image/png, bytes identical', get.status === 200 && /image\/png/.test(get.headers.get('content-type')) && gotBytes.equals(PNG), get.status);
  check('served with nosniff + cross-origin resource policy (panel/app can show it)', get.headers.get('x-content-type-options') === 'nosniff' && get.headers.get('cross-origin-resource-policy') === 'cross-origin', J([...get.headers.entries()].filter(([k]) => /cross|nosniff|content-type/.test(k))));
  const types = [[JPG, 'x.jpg', 'jpg'], [GIF, 'x.gif', 'gif'], [WEBP, 'x.webp', 'webp']];
  for (const [buf, name, ext] of types) {
    const u = await upload(buf, name, { token: admin });
    check(`${ext.toUpperCase()} accepted (extension from content)`, u.s === 201 && u.j.data.url.endsWith(`.${ext}`), J(u));
    if (u.s === 201) await fs.promises.unlink(fileOf(u.j.data.publicId)).catch(() => {});
  }
  const renamed = await upload(JPG, 'actually-jpeg.png', { token: admin });
  check('extension comes from content, not filename (JPEG named .png -> .jpg)', renamed.s === 201 && renamed.j.data.url.endsWith('.jpg'), J(renamed));
  const near = Buffer.concat([PNG, Buffer.alloc(4.9 * 1024 * 1024)]);
  r = await upload(near, 'big-ok.png', { token: admin });
  check('~4.9MB image accepted (under 5MB)', r.s === 201, J(r));
  const big = Buffer.concat([PNG, Buffer.alloc(5.2 * 1024 * 1024)]);
  r = await upload(big, 'big.png', { token: admin });
  check('> 5MB rejected (400, mentions 5MB)', r.s === 400 && /5MB/.test(r.j.message), J(r));

  // ================= upload: rejected =================
  r = await upload(null, null, { token: admin });
  check('no file -> 400', r.s === 400, J(r));
  r = await upload(PNG, 'a.png', { token: admin, field: 'image' });
  check('wrong field name -> 400', r.s === 400, J(r));
  r = await upload(Buffer.from('just some text, not an image at all'), 'photo.png', { token: admin });
  check('text renamed .png rejected (magic bytes)', r.s === 400 && /JPG|PNG/i.test(r.j.message), J(r));
  r = await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>'), 'x.svg', { token: admin });
  check('SVG rejected (script risk)', r.s === 400, J(r));
  r = await upload(Buffer.from('<html><script>alert(1)</script></html>'), 'x.png', { token: admin });
  check('HTML disguised as .png rejected', r.s === 400, J(r));
  r = await upload(Buffer.alloc(0), 'empty.png', { token: admin });
  check('empty file rejected', r.s === 400, J(r));
  r = await upload(Buffer.from('MZ\x90\x00 exe-like'), 'virus.png', { token: admin });
  check('executable-like content rejected', r.s === 400, J(r));

  // ================= serving safety =================
  let x = await fetch(`${BASE}/uploads/%2e%2e/.env`);
  check('path traversal via /uploads/%2e%2e/.env blocked', x.status !== 200, x.status);
  x = await fetch(`${BASE}/uploads/..%2f..%2f.env`);
  check('path traversal (encoded slash) blocked', x.status !== 200, x.status);
  x = await fetch(`${BASE}/uploads/question-images/`);
  check('no directory listing', x.status !== 200, x.status);
  x = await fetch(`${BASE}/uploads/question-images/${'f'.repeat(24)}.png`);
  check('missing image -> 404', x.status === 404, x.status);

  // ================= questions with image =================
  const bid = (await call('GET', '/panel/selection/boards', null, admin)).j.data.items[0]._id;
  const std = (await call('POST', '/panel/selection/standards', { name: 'Std 7', board: bid }, admin)).j.data._id;
  const MED = (await call('GET', '/panel/selection/mediums', null, admin)).j.data.items[0]._id;
  const sub = (await call('POST', '/panel/selection/subjects', { name: 'Geography', standard: std, medium: MED, marksOptions: [2] }, admin)).j.data._id;
  const ch = (await call('POST', '/panel/selection/chapters', { name: 'Maps', subject: sub }, admin)).j.data._id;
  const ch2 = (await call('POST', '/panel/selection/chapters', { name: 'Other', subject: sub }, admin)).j.data._id;
  const mk = (text, image, chapter = ch2, token = admin) => call('POST', '/panel/questions', { type: 'MCQ', text, chapter, marks: 1, correctAnswer: 'right', wrongAnswers: ['w1', 'w2', 'w3'], ...(image !== undefined ? { image } : {}) }, token);
  const up = async (buf = PNG) => (await upload(buf, 'q.png', { token: admin })).j.data;

  const i1 = await up();
  r = await mk('Which country is shown in this map?', { url: i1.url, publicId: i1.publicId });
  check('create question WITH image -> imageUrl + imagePublicId saved', r.s === 201 && r.j.data.imageUrl === i1.url && r.j.data.imagePublicId === i1.publicId, J(r));
  const q1 = r.j.data;
  r = await call('GET', `/panel/questions/${q1._id}`, null, admin);
  check('GET question returns the image', r.j.data.imageUrl === i1.url);
  r = await call('GET', `/panel/questions?search=country`, null, teacher);
  check('list returns imageUrl too', r.j.data.items[0].imageUrl === i1.url);
  r = await mk('No image question', undefined);
  check('question without image -> imageUrl null', r.s === 201 && r.j.data.imageUrl === null && r.j.data.imagePublicId === null, J(r));
  r = await mk('Explicit null image', null);
  check('image: null on create ok', r.s === 201 && r.j.data.imageUrl === null);

  const bad = async (label, image) => { const rr = await mk(`bad ${label}`, image); check(`reject ${label} (400)`, rr.s === 400, J(rr)); };
  await bad('foreign URL', { url: 'https://evil.com/pic.png', publicId: i1.publicId });
  await bad('own URL + wrong publicId', { url: i1.url, publicId: `question-images/${'a'.repeat(24)}.png` });
  await bad('URL traversal', { url: `${BASE}/uploads/question-images/../../.env`, publicId: 'question-images/../../.env' });
  await bad('missing publicId', { url: i1.url });
  await bad('image as plain string', i1.url);
  await bad('javascript: URL', { url: 'javascript:alert(1)', publicId: i1.publicId });
  await bad('other host on same path', { url: i1.url.replace('localhost', 'attacker.example'), publicId: i1.publicId });

  // ================= update semantics =================
  const full = (q, over = {}) => ({ type: 'MCQ', text: q.text, chapter: q.chapter._id, marks: 1, correctAnswer: 'right', wrongAnswers: ['w1', 'w2', 'w3'], ...over });
  r = await call('PUT', `/panel/questions/${q1._id}`, full(q1, { text: 'Which country is shown (edited)?' }), power);
  check('update WITHOUT image key keeps the image', r.s === 200 && r.j.data.imageUrl === i1.url && exists(i1.publicId), J(r));
  r = await call('PUT', `/panel/questions/${q1._id}`, full(q1, { text: 'Which country is shown (edited)?', image: { url: i1.url, publicId: i1.publicId } }), teacher);
  check('teacher without edit permission still blocked (403) - image unchanged', r.s === 403);

  const i2 = await up();
  r = await call('PUT', `/panel/questions/${q1._id}`, full(q1, { text: 'Which country is shown (edited)?', image: { url: i2.url, publicId: i2.publicId } }), power);
  check('replace image -> new image saved', r.s === 200 && r.j.data.imageUrl === i2.url, J(r));
  check('OLD image file deleted from storage (unused), new one kept', !exists(i1.publicId) && exists(i2.publicId));
  r = await call('PUT', `/panel/questions/${q1._id}`, full(q1, { text: 'Which country is shown (edited)?', image: null }), power);
  check('image: null removes image from question', r.s === 200 && r.j.data.imageUrl === null && r.j.data.imagePublicId === null, J(r));
  check('removed image file deleted from storage', !exists(i2.publicId));

  // shared image between two questions
  const i3 = await up();
  const qa = (await mk('Shared image A', { url: i3.url, publicId: i3.publicId })).j.data;
  const qb = (await mk('Shared image B', { url: i3.url, publicId: i3.publicId })).j.data;
  r = await call('DELETE', `/panel/questions/${qa._id}`, null, power);
  check('delete question A: shared image KEPT (question B still uses it)', r.s === 200 && exists(i3.publicId));
  r = await call('DELETE', `/panel/questions/${qb._id}`, null, power);
  check('delete last question using image -> file deleted', r.s === 200 && !exists(i3.publicId));

  // ================= image safe for tests/results =================
  const i4 = await up(), i5 = await up();
  const t1 = (await mk('Map question one', { url: i4.url, publicId: i4.publicId }, ch)).j.data;
  const t2 = (await mk('Map question two', { url: i5.url, publicId: i5.publicId }, ch)).j.data;
  const prof = (await call('PUT', '/app/me', { name: 'Parent Img' }, app)).j.data;
  const kid = (await call('POST', '/app/profiles', { name: 'Kid' }, app)).j.data.id;
  r = await call('POST', '/app/tests/start', { profileId: kid, subjectId: sub, chapterIds: [ch], totalMarks: 2 }, app);
  check('app test paper includes imageUrl for image questions', r.s === 201 && r.j.data.questions.length === 2 && r.j.data.questions.every((q) => q.imageUrl === i4.url || q.imageUrl === i5.url), J(r).slice(0, 300));
  const attempt = r.j.data;
  check('image is reachable by the app (200)', (await fetch(attempt.questions[0].imageUrl)).status === 200);
  r = await call('PUT', `/panel/questions/${t1._id}`, full(t1, { image: null }), power);
  check('admin removes image from question used in an unsubmitted test', r.s === 200 && r.j.data.imageUrl === null);
  check('image KEPT in storage (test snapshot still uses it)', exists(i4.publicId) && (await fetch(i4.url)).status === 200);
  await call('DELETE', `/panel/questions/${t2._id}`, null, power);
  check('question deleted: its image KEPT too (snapshot uses it)', exists(i5.publicId));
  const ans = attempt.questions.map((q) => ({ questionId: q.questionId, optionId: q.options[0].id }));
  r = await call('POST', `/app/tests/${attempt.attemptId}/submit`, { answers: ans }, app);
  check('submit works; result still carries both images', r.s === 200 && r.j.data.questions.every((q) => q.imageUrl === i4.url || q.imageUrl === i5.url), J(r).slice(0, 300));
  r = await call('GET', `/app/tests/${attempt.attemptId}/result`, null, app);
  check('result later: images still load', r.s === 200 && (await fetch(i4.url)).status === 200 && (await fetch(i5.url)).status === 200);

  // ================= excel template mentions images =================
  const tplRes = await fetch(`${B}/panel/questions/import/template`, { headers: { Authorization: `Bearer ${admin}` } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await tplRes.arrayBuffer()));
  let mentions = false;
  wb.getWorksheet('Instructions').eachRow((row) => { if (/Questions with images/.test(String(row.getCell(1).value || ''))) mentions = true; });
  check('Excel template Instructions: image questions are added one-by-one (not via Excel)', mentions);
  const headerOk = ['Question Type', 'Question', 'Correct Answer', 'Wrong Answer 1', 'Wrong Answer 2', 'Wrong Answer 3'].every((h, i) => wb.getWorksheet('Questions').getRow(1).getCell(i + 1).value === h) && !wb.getWorksheet('Questions').getRow(1).getCell(7).value;
  check('Excel template has exactly the 6 columns (no Marks, no extra columns)', headerOk);

  // ================= Cloudinary provider (stubbed - no live account) =================
  process.env.STORAGE_MODE = 'cloudinary';
  process.env.CLOUDINARY_CLOUD_NAME = 'democloud';
  process.env.CLOUDINARY_API_KEY = '123456789012345';
  process.env.CLOUDINARY_API_SECRET = 'fake_secret_for_test';
  process.env.CLOUDINARY_FOLDER = 'teachers-app';
  delete require.cache[require.resolve(path.join(ROOT, 'src/config'))];
  const { v2 } = require('cloudinary');
  let uploadOpts = null, uploadCalls = 0, destroyed = [];
  v2.uploader.upload_stream = (opts, cb) => {
    uploadCalls += 1; uploadOpts = opts;
    return { end: (buf) => cb(null, { secure_url: 'https://res.cloudinary.com/democloud/image/upload/v1700000000/teachers-app/question-images/abc123.png', public_id: 'teachers-app/question-images/abc123', width: 800, height: 600, bytes: buf.length }) };
  };
  v2.uploader.destroy = async (id, o) => { destroyed.push([id, o]); return { result: 'ok' }; };
  const cs = require(path.join(ROOT, 'src/modules/uploads/storage.service.js'));
  check('stub: provider = cloudinary', cs.providerName === 'cloudinary', cs.providerName);
  const cu = await cs.uploadImage(PNG);
  check('cloudinary upload returns secure_url + publicId + size info', cu.url.startsWith('https://res.cloudinary.com/democloud/') && cu.publicId === 'teachers-app/question-images/abc123' && cu.width === 800 && cu.provider === 'cloudinary', J(cu));
  check('upload options: folder, image, allowed formats, resized (max 1600), unique, no overwrite', uploadOpts.folder === 'teachers-app/question-images' && uploadOpts.resource_type === 'image' && J(uploadOpts.allowed_formats) === J(['jpg', 'png', 'webp', 'gif']) && uploadOpts.transformation[0].width === 1600 && uploadOpts.transformation[0].crop === 'limit' && uploadOpts.unique_filename === true && uploadOpts.overwrite === false, J(uploadOpts));
  let err;
  try { await cs.uploadImage(Buffer.from('not an image at all, plain text')); } catch (e) { err = e; }
  check('non-image never reaches Cloudinary (400)', err && err.status === 400 && uploadCalls === 1, J([err && err.status, uploadCalls]));
  v2.uploader.upload_stream = (opts, cb) => ({ end: () => cb(new Error('boom')) });
  err = null;
  try { await cs.uploadImage(PNG); } catch (e) { err = e; }
  check('Cloudinary failure -> clean 502 (no internals leaked)', err && err.status === 502 && !/boom/.test(err.message), J(err && [err.status, err.message]));
  const goodUrl = 'https://res.cloudinary.com/democloud/image/upload/v1700000000/teachers-app/question-images/abc123.png';
  const goodId = 'teachers-app/question-images/abc123';
  check('isOwnImage: valid Cloudinary url+publicId', cs.isOwnImage(goodUrl, goodId) === true);
  check('isOwnImage: other cloud name rejected', cs.isOwnImage(goodUrl.replace('democloud', 'othercloud'), goodId) === false);
  check('isOwnImage: http (not https) rejected', cs.isOwnImage(goodUrl.replace('https', 'http'), goodId) === false);
  check('isOwnImage: publicId outside our folder rejected', cs.isOwnImage('https://res.cloudinary.com/democloud/image/upload/v1/other/pic.png', 'other/pic') === false);
  check('isOwnImage: url/publicId mismatch rejected', cs.isOwnImage(goodUrl, 'teachers-app/question-images/zzz') === false);
  check('isOwnImage: traversal rejected', cs.isOwnImage(goodUrl.replace('abc123', '../abc123'), 'teachers-app/question-images/../abc123') === false);
  check('isOwnImage: local-style url rejected in cloudinary mode', cs.isOwnImage(`${BASE}/uploads/${'a'.repeat(24)}.png`, `question-images/${'a'.repeat(24)}.png`) === false);
  let okRemove = await cs.removeImage(goodId);
  check('removeImage calls Cloudinary destroy(publicId, image)', okRemove === true && destroyed.length === 1 && destroyed[0][0] === goodId && destroyed[0][1].resource_type === 'image', J(destroyed));
  okRemove = await cs.removeImage('some-other-folder/secret');
  check('removeImage refuses publicId outside our folder (no destroy call)', okRemove === false && destroyed.length === 1);
  v2.uploader.destroy = async () => { throw new Error('network down'); };
  okRemove = await cs.removeImage(goodId);
  check('removeImage swallows Cloudinary errors (returns false)', okRemove === false);

  // ================= config guards =================
  const cfgRun = (env) => {
    try {
      execFileSync(process.execPath, ['-e', "require('./src/config')"], { cwd: ROOT, env: { PATH: process.env.PATH, ...env }, stdio: 'pipe' });
      return { ok: true, msg: '' };
    } catch (e) { return { ok: false, msg: String(e.stderr || e.message) }; }
  };
  const safe = { JWT_SECRET: 'x', MONGO_URI: 'mongodb://127.0.0.1:27017/x', OTP_DEV_MODE: 'false', PAYMENT_MODE: 'razorpay', RAZORPAY_KEY_ID: 'k', RAZORPAY_KEY_SECRET: 's' };
  let g = cfgRun({ ...safe, STORAGE_MODE: 'cloudinary', CLOUDINARY_CLOUD_NAME: '', CLOUDINARY_API_KEY: '', CLOUDINARY_API_SECRET: '' });
  check('STORAGE_MODE=cloudinary without keys -> refuses to start', !g.ok && /CLOUDINARY_CLOUD_NAME/.test(g.msg), g.msg.slice(0, 200));
  g = cfgRun({ ...safe, STORAGE_MODE: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' });
  check('cloudinary with all 3 keys -> config OK', g.ok, g.msg.slice(0, 200));
  g = cfgRun({ ...safe, NODE_ENV: 'production', STORAGE_MODE: 'local', CLOUDINARY_CLOUD_NAME: '', CLOUDINARY_API_KEY: '', CLOUDINARY_API_SECRET: '' });
  check('production + local storage -> refuses to start', !g.ok && /STORAGE_MODE must be cloudinary/.test(g.msg), g.msg.slice(0, 200));
  g = cfgRun({ ...safe, NODE_ENV: 'production', STORAGE_MODE: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' });
  check('production + cloudinary + razorpay + dev OTP off -> config OK', g.ok, g.msg.slice(0, 200));

  // ---- cleanup of files this test created (uploads dir is gitignored; keep it tidy) ----
  const all = await mongoose.connection.collection('questions').find({ imagePublicId: { $ne: null } }).toArray();
  for (const q of all) await fs.promises.unlink(fileOf(q.imagePublicId)).catch(() => {});
  for (const id of [png.publicId, i4.publicId, i5.publicId]) await fs.promises.unlink(fileOf(id)).catch(() => {});
  for (const f of fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : []) await fs.promises.unlink(path.join(uploadsDir, f)).catch(() => {});

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
