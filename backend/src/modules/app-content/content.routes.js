const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { appProtect } = require('../../middlewares/appAuth');
const ctrl = require('./content.controller');

const objectId = Joi.string().hex().length(24);

router.get('/boards', appProtect, ctrl.boards);
router.get('/mediums', appProtect, validate(Joi.object({ board: objectId }), 'query'), ctrl.mediums);
router.get('/standards', appProtect, validate(Joi.object({ board: objectId, medium: objectId }), 'query'), ctrl.standards);
router.get('/subjects', appProtect, validate(Joi.object({ board: objectId, standard: objectId.required(), medium: objectId }), 'query'), ctrl.subjects);
router.get('/chapters', appProtect, validate(Joi.object({ subject: objectId.required() }), 'query'), ctrl.chapters);

module.exports = router;
