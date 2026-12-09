const Question = require('../../models/Question');
const ChapterMapping = require('../../models/ChapterMapping');
const { chapterIdsFor } = require('../selection/selection.service');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const svc = require('./questions.service');
const imp = require('./import.service');
const storage = require('../uploads/storage.service');
const { releaseImage } = require('../uploads/image.release');

// body.image -> model fields. Fakt amari storage ni image allowed (bahar ni URL nahi)
function imageToFields(image) {
  if (!image) return { imageUrl: null, imagePublicId: null };
  if (!storage.isOwnImage(image.url, image.publicId)) throw new ApiError(400, 'The image must be uploaded to our storage first');
  return { imageUrl: image.url, imagePublicId: image.publicId };
}

const POPULATE = [
  { path: 'subject', select: 'name' },
  { path: 'chapter', select: 'name' },
  { path: 'createdBy', select: 'name email' },
];

/**
 * Adds the Board / Standard / Medium / subject combination a question is shown under (from its chapter's links).
 * A shared chapter has several combinations: the one being filtered on is preferred, else the first one.
 *   subject      -> the subject COMBINATION { _id, name } (what the panel dropdowns use)
 *   subjectMaster -> the master subject
 *   combinations -> how many combinations show this question
 */
async function withContext(docs, preferSubjectMapping) {
  const list = docs.map((d) => svc.format(d));
  const chapterIds = [...new Set(list.map((q) => String(q.chapter?._id || q.chapter)))];
  const links = await ChapterMapping.find({ chapter: { $in: chapterIds } })
    .populate({ path: 'subjectMapping', select: 'name board medium standard', populate: [{ path: 'board', select: 'name' }, { path: 'medium', select: 'name' }, { path: 'standard', select: 'name' }] })
    .sort({ createdAt: 1 });
  const byChapter = new Map();
  for (const l of links) {
    if (!l.subjectMapping) continue;
    const k = String(l.chapter);
    if (!byChapter.has(k)) byChapter.set(k, []);
    byChapter.get(k).push(l.subjectMapping);
  }
  return list.map((q) => {
    const sms = byChapter.get(String(q.chapter?._id || q.chapter)) || [];
    const sm = sms.find((x) => preferSubjectMapping && String(x._id) === String(preferSubjectMapping)) || sms[0];
    return {
      ...q,
      subjectMaster: q.subject,
      board: sm?.board || null,
      standard: sm?.standard || null,
      medium: sm?.medium || null,
      subject: sm ? { _id: sm._id, name: sm.name } : q.subject,
      combinations: sms.length,
    };
  });
}

const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

exports.list = asyncHandler(async (req, res) => {
  const { page, limit, search, type, board, standard, medium, subject, chapter, mine, isActive } = req.query;
  const filter = {};
  if (type) filter.type = type;
  // Board / Medium / Standard / subject combination -> the chapters linked under them
  const chapterIds = await chapterIdsFor({ board, medium, standard, subject });
  if (chapter) {
    if (chapterIds && !chapterIds.some((c) => String(c) === chapter)) filter.chapter = { $in: [] };
    else filter.chapter = chapter;
  } else if (chapterIds) filter.chapter = { $in: chapterIds };
  if (isActive !== undefined) filter.isActive = isActive;
  if (mine) filter.createdBy = req.user._id;
  if (search) filter.text = new RegExp(escapeRx(search), 'i');

  const [docs, total] = await Promise.all([
    Question.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate(POPULATE),
    Question.countDocuments(filter),
  ]);
  return ok(res, { items: await withContext(docs, subject), total, page, limit });
});

exports.get = asyncHandler(async (req, res) => {
  const doc = await Question.findById(req.params.id).populate(POPULATE);
  if (!doc) throw new ApiError(404, 'Question not found');
  return ok(res, (await withContext([doc]))[0]);
});

exports.create = asyncHandler(async (req, res) => {
  const chain = await svc.resolveChain(req.body.chapter);
  const fields = svc.buildQuestionFields(req.body);
  await svc.assertNotDuplicate(chain.chapter, fields.textKey);

  const imageFields = imageToFields(req.body.image);

  const doc = await Question.create({
    ...fields,
    ...chain,
    ...imageFields,
    isActive: req.body.isActive ?? true,
    source: 'MANUAL',
    createdBy: req.user._id,
  });
  const full = await Question.findById(doc._id).populate(POPULATE);
  return ok(res, (await withContext([full], req.body.subject))[0], 'Question created', 201);
});

// ---------- Excel import ----------
exports.template = asyncHandler(async (req, res) => {
  const buf = await imp.buildTemplate();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="questions-template.xlsx"');
  res.send(Buffer.from(buf));
});

// dryRun=true: only validate (nothing is saved).
// dryRun=false: ALL-OR-NOTHING - if even one row has an error nothing is imported (422 + the list of errors).
exports.importExcel = asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'Please select an Excel file');
  const { chapter, dryRun } = req.body;

  const chain = await svc.resolveChain(chapter);
  const rows = await imp.readRows(req.file.buffer);
  const existing = new Set((await Question.find({ chapter: chain.chapter }).select('textKey').lean()).map((q) => q.textKey));
  const { valid, errors } = imp.validateRows(rows, existing);

  const summary = {
    dryRun: !!dryRun,
    totalRows: rows.length,
    validCount: valid.length,
    importedCount: 0,
    errorCount: errors.length,
    errors,
  };

  if (errors.length && !dryRun) {
    throw new ApiError(
      422,
      `The file has ${errors.length} error${errors.length > 1 ? 's' : ''}. No questions were imported - fix every error and upload the file again.`,
      { data: summary },
    );
  }

  if (!dryRun) {
    const docs = valid.map(({ fields }) => ({ ...fields, ...chain, source: 'EXCEL', isActive: true, createdBy: req.user._id }));
    summary.importedCount = await imp.insertAllOrNothing(docs);
  }

  return ok(res, summary, dryRun ? (errors.length ? 'The file has errors' : 'The file is valid') : `${summary.importedCount} question(s) imported`);
});

// Edit a single question (needs the questions.edit permission - checked in the route)
exports.update = asyncHandler(async (req, res) => {
  const doc = await Question.findById(req.params.id);
  if (!doc) throw new ApiError(404, 'Question not found');

  const chain = await svc.resolveChain(req.body.chapter);
  const fields = svc.buildQuestionFields(req.body, doc.options, doc.items);
  await svc.assertNotDuplicate(chain.chapter, fields.textKey, doc._id);

  const oldImage = { url: doc.imageUrl, publicId: doc.imagePublicId };
  doc.set({ ...fields, ...chain });
  // image: omit = jem chhe tem; null = kadhi nakho; {url, publicId} = navi image
  if (req.body.image !== undefined) doc.set(imageToFields(req.body.image));
  if (req.body.isActive !== undefined) doc.isActive = req.body.isActive;
  await doc.save();

  // Junu image replace/remove thayu hoy to storage mathi saaf karo (jo bija koi ma vaparatu na hoy)
  if (oldImage.url && oldImage.url !== doc.imageUrl) await releaseImage(oldImage.url, oldImage.publicId);

  const full = await Question.findById(doc._id).populate(POPULATE);
  return ok(res, (await withContext([full], req.body.subject))[0], 'Question updated');
});

// Needs the questions.delete permission - checked in the route
exports.remove = asyncHandler(async (req, res) => {
  const doc = await Question.findById(req.params.id);
  if (!doc) throw new ApiError(404, 'Question not found');
  await doc.deleteOne();
  await releaseImage(doc.imageUrl, doc.imagePublicId);
  return ok(res, null, 'Question deleted');
});
