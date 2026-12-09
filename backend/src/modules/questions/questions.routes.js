const router = require('express').Router();
const Joi = require('joi');
const multer = require('multer');
const { ApiError } = require('../../utils/response');
const validate = require('../../middlewares/validate');
const { protect, requirePermission } = require('../../middlewares/auth');
const { QUESTION_TYPES } = require('../../models/Question');
const ctrl = require('./questions.controller');

const objectId = Joi.string().hex().length(24);
const idSchema = Joi.object({ id: objectId.required() });

const answer = Joi.string().trim().min(1).max(500);

const bodySchema = Joi.object({
  type: Joi.string().valid(...QUESTION_TYPES).required(),
  text: Joi.string().trim().min(3).max(2000).required(),
  chapter: objectId.required(),
  subject: objectId, // optional: the subject combination the panel is working in (only used to show the context)
  // (no marks field: every question is worth 1 mark)
  correctAnswer: Joi.when('type', { is: 'MATCH', then: Joi.any().strip(), otherwise: answer.required() }),
  // MCQ / FILL_BLANK: exactly 3 wrong answers; TRUE_FALSE / MATCH: not used
  wrongAnswers: Joi.when('type', {
    is: Joi.valid('TRUE_FALSE', 'MATCH'),
    then: Joi.any().strip(),
    otherwise: Joi.array().items(answer.required()).length(3).required(),
  }),
  // MATCH: 2-10 pairs (item + its correct answer) and 0-10 extra (wrong) options
  pairs: Joi.when('type', {
    is: 'MATCH',
    then: Joi.array().items(Joi.object({ item: answer.required(), answer: answer.required() })).min(2).max(10).required(),
    otherwise: Joi.any().strip(),
  }),
  extraOptions: Joi.when('type', {
    is: 'MATCH',
    then: Joi.array().items(answer).max(10).default([]),
    otherwise: Joi.any().strip(),
  }),
  // Optional image (pehla /panel/uploads/question-image thi upload karo). Create: null/omit = image nahi.
  // Update: omit = jem chhe tem, null = image kadhi nakho.
  image: Joi.object({
    url: Joi.string().uri({ scheme: ['http', 'https'] }).max(600).required(),
    publicId: Joi.string().max(300).required(),
  }).allow(null),
  isActive: Joi.boolean(),
});

const listSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
  search: Joi.string().allow('').max(200),
  type: Joi.string().valid(...QUESTION_TYPES),
  board: objectId,
  standard: objectId,
  medium: objectId,
  subject: objectId,
  chapter: objectId,
  mine: Joi.boolean(),
  isActive: Joi.boolean(),
});

// ---- Excel import (multipart) ----
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) =>
    /\.xlsx$/i.test(file.originalname) ? cb(null, true) : cb(new ApiError(400, 'Only .xlsx files are allowed')),
});
const importBody = Joi.object({ chapter: objectId.required(), dryRun: Joi.boolean().default(false) });

router.use(protect);

// Static routes '/:id' pehla hova joiye
router.get('/import/template', requirePermission('questions.import'), ctrl.template);
router.post('/import', requirePermission('questions.import'), upload.single('file'), validate(importBody), ctrl.importExcel);

// View: every logged-in panel user. Create / import / edit / delete need the matching permission.
router.get('/', validate(listSchema, 'query'), ctrl.list);
router.get('/:id', validate(idSchema, 'params'), ctrl.get);
router.post('/', requirePermission('questions.create'), validate(bodySchema), ctrl.create);

router.put('/:id', requirePermission('questions.edit'), validate(idSchema, 'params'), validate(bodySchema), ctrl.update);
router.delete('/:id', requirePermission('questions.delete'), validate(idSchema, 'params'), ctrl.remove);

module.exports = router;
