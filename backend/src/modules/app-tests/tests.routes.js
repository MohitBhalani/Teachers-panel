const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { appProtect } = require('../../middlewares/appAuth');
const ctrl = require('./tests.controller');

const objectId = Joi.string().hex().length(24);
const idSchema = Joi.object({ id: objectId.required() });
// optionId: option id | null (answer clear karva) - key hamesha moklvi
// Normal question: optionId (or null to clear it). MATCH question: matches [{ itemId, optionId | null }]. Exactly one of the two.
const answerItem = Joi.object({
  questionId: objectId.required(),
  optionId: objectId.allow(null),
  matches: Joi.array().items(Joi.object({ itemId: objectId.required(), optionId: objectId.allow(null).required() })).max(20),
}).xor('optionId', 'matches');

const startSchema = Joi.object({
  profileId: objectId.required(),
  subjectId: objectId.required(),
  chapterIds: Joi.array().items(objectId).min(1).max(100).required(),
  totalMarks: Joi.number().integer().min(1).max(1000).required(),
});
const answerSchema = answerItem; // { questionId, optionId | null (answer clear karva)}
const submitSchema = Joi.object({ answers: Joi.array().items(answerItem).max(1000) });
const historySchema = Joi.object({
  profileId: objectId,
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(50).default(10),
});

// ---- Tests ----
router.post('/tests/start', appProtect, validate(startSchema), ctrl.start);
router.get('/tests/:id', appProtect, validate(idSchema, 'params'), ctrl.get);
router.put('/tests/:id/answer', appProtect, validate(idSchema, 'params'), validate(answerSchema), ctrl.answer);
router.post('/tests/:id/submit', appProtect, validate(idSchema, 'params'), validate(submitSchema), ctrl.submit);
router.get('/tests/:id/result', appProtect, validate(idSchema, 'params'), ctrl.result);

// ---- History (profile-wise) ----
router.get('/results', appProtect, validate(historySchema, 'query'), ctrl.history);

module.exports = router;
