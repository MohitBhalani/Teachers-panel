const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { protect, requirePermission } = require('../../middlewares/auth');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const crudFactory = require('./crud.factory');

const Board = require('../../models/Board');
const Medium = require('../../models/Medium');
const Standard = require('../../models/Standard');
const Subject = require('../../models/Subject');
const Chapter = require('../../models/Chapter');
const Question = require('../../models/Question');

const objectId = Joi.string().hex().length(24);
const name = Joi.string().trim().min(1).max(100);
const idSchema = Joi.object({ id: objectId.required() });

const listSchema = (parentField, extra = []) =>
  Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(500).default(100),
    search: Joi.string().allow('').max(100),
    isActive: Joi.boolean(),
    ...(parentField ? { [parentField]: objectId } : {}),
    ...Object.fromEntries(extra.map((k) => [k, objectId])),
  });

// ---------- Board ----------
const boardCtrl = crudFactory({
  Model: Board,
  label: 'Board',
  children: [{ Model: Standard, field: 'board', label: 'standards' }],
  sort: { isDefault: -1, name: 1 },
  beforeSave: async (body, existing) => {
    if (body.isDefault === false && existing?.isDefault) throw new ApiError(400, 'The default board cannot be unset; make another board the default instead');
    if (body.isDefault) await Board.updateMany({ _id: { $ne: existing?._id } }, { isDefault: false });
  },
  beforeDelete: async (doc) => {
    if (doc.isDefault) throw new ApiError(400, 'The default board cannot be deleted');
  },
});

// ---------- Medium ----------
const mediumCtrl = crudFactory({
  Model: Medium,
  label: 'Medium',
  children: [{ Model: Subject, field: 'medium', label: 'subjects' }],
  sort: { order: 1, name: 1 },
});

// ---------- Standard ----------
const standardCtrl = crudFactory({
  Model: Standard,
  label: 'Standard',
  parentField: 'board',
  ParentModel: Board,
  children: [{ Model: Subject, field: 'standard', label: 'subjects' }],
  sort: { name: 1 },
  populate: { path: 'board', select: 'name' },
});

// ---------- Subject ----------
const subjectCtrl = crudFactory({
  Model: Subject,
  label: 'Subject',
  parentField: 'standard',
  ParentModel: Standard,
  extraRefs: [{ field: 'medium', Model: Medium, label: 'Medium' }],
  filterFields: ['medium'],
  children: [{ Model: Chapter, field: 'subject', label: 'chapters' }],
  sort: { name: 1 },
  populate: [{ path: 'standard', select: 'name board' }, { path: 'medium', select: 'name' }],
});

// ---------- Chapter ----------
const chapterCtrl = crudFactory({
  Model: Chapter,
  label: 'Chapter',
  parentField: 'subject',
  ParentModel: Subject,
  children: [{ Model: Question, field: 'chapter', label: 'questions' }],
  sort: { order: 1, createdAt: 1 },
  populate: { path: 'subject', select: 'name standard medium' },
});

const marks = Joi.array().items(Joi.number().integer().min(1).max(1000)).unique();

const defs = [
  {
    path: 'boards',
    ctrl: boardCtrl,
    parent: null,
    create: Joi.object({ name: name.required(), isDefault: Joi.boolean(), isActive: Joi.boolean() }),
    update: Joi.object({ name, isDefault: Joi.boolean(), isActive: Joi.boolean() }).min(1),
  },
  {
    path: 'mediums',
    ctrl: mediumCtrl,
    parent: null,
    create: Joi.object({ name: name.required(), order: Joi.number().integer().min(0), isActive: Joi.boolean() }),
    update: Joi.object({ name, order: Joi.number().integer().min(0), isActive: Joi.boolean() }).min(1),
  },
  {
    path: 'standards',
    ctrl: standardCtrl,
    parent: 'board',
    create: Joi.object({ name: name.required(), board: objectId.required(), isActive: Joi.boolean() }),
    update: Joi.object({ name, isActive: Joi.boolean() }).min(1),
  },
  {
    path: 'subjects',
    ctrl: subjectCtrl,
    parent: 'standard',
    extraFilters: ['medium'],
    create: Joi.object({ name: name.required(), standard: objectId.required(), medium: objectId.required(), marksOptions: marks, isActive: Joi.boolean() }),
    update: Joi.object({ name, marksOptions: marks, isActive: Joi.boolean() }).min(1), // medium cannot be changed later
  },
  {
    path: 'chapters',
    ctrl: chapterCtrl,
    parent: 'subject',
    create: Joi.object({ name: name.required(), subject: objectId.required(), order: Joi.number().integer().min(0), isActive: Joi.boolean() }),
    update: Joi.object({ name, order: Joi.number().integer().min(0), isActive: Joi.boolean() }).min(1),
  },
];

// Read = every logged-in panel user (teachers need the dropdowns to add questions); write = 'selection.manage' permission
router.use(protect);

// ---------- Bulk create (declared before '/:id' routes) ----------
// One Standard for several boards at once, e.g. "Standard 10" for GSEB + CBSE
const bulkStandardSchema = Joi.object({
  name: name.required(),
  boards: Joi.array().items(objectId).min(1).max(50).unique().required(),
  isActive: Joi.boolean(),
});
router.post('/standards/bulk', requirePermission('selection.manage'), validate(bulkStandardSchema), asyncHandler(async (req, res) => {
  const { name: stdName, boards, isActive } = req.body;
  const found = await Board.find({ _id: { $in: boards } });
  if (found.length !== boards.length) throw new ApiError(400, 'One or more boards were not found');

  const created = [];
  const skipped = [];
  for (const b of found) {
    if (await Standard.exists({ board: b._id, name: stdName })) { skipped.push({ board: b.name, reason: 'already exists' }); continue; }
    created.push(await Standard.create({ name: stdName, board: b._id, isActive: isActive ?? true }));
  }
  if (!created.length) throw new ApiError(409, 'This standard already exists in all the selected boards');
  return ok(res, { created, skipped }, `Standard created in ${created.length} board(s)`, 201);
}));

// One Subject for several mediums at once, e.g. "Maths" in Gujarati + Hindi + English
const bulkSubjectSchema = Joi.object({
  name: name.required(),
  standard: objectId.required(),
  mediums: Joi.array().items(objectId).min(1).max(20).unique().required(),
  marksOptions: marks,
  isActive: Joi.boolean(),
});
router.post('/subjects/bulk', requirePermission('selection.manage'), validate(bulkSubjectSchema), asyncHandler(async (req, res) => {
  const { name: subName, standard, mediums, marksOptions, isActive } = req.body;
  if (!(await Standard.exists({ _id: standard }))) throw new ApiError(400, 'Parent not found');
  const found = await Medium.find({ _id: { $in: mediums } });
  if (found.length !== mediums.length) throw new ApiError(400, 'One or more mediums were not found');

  const created = [];
  const skipped = [];
  for (const m of found) {
    if (await Subject.exists({ standard, medium: m._id, name: subName })) { skipped.push({ medium: m.name, reason: 'already exists' }); continue; }
    created.push(await Subject.create({ name: subName, standard, medium: m._id, marksOptions: marksOptions || [], isActive: isActive ?? true }));
  }
  if (!created.length) throw new ApiError(409, 'This subject already exists in all the selected mediums');
  return ok(res, { created, skipped }, `Subject created in ${created.length} medium(s)`, 201);
}));

defs.forEach(({ path, ctrl, parent, extraFilters, create, update }) => {
  router.get(`/${path}`, validate(listSchema(parent, extraFilters), 'query'), ctrl.list);
  router.get(`/${path}/:id`, validate(idSchema, 'params'), ctrl.get);
  router.post(`/${path}`, requirePermission('selection.manage'), validate(create), ctrl.create);
  router.put(`/${path}/:id`, requirePermission('selection.manage'), validate(idSchema, 'params'), validate(update), ctrl.update);
  router.delete(`/${path}/:id`, requirePermission('selection.manage'), validate(idSchema, 'params'), ctrl.remove);
});

module.exports = router;
