const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { appProtect, appRole } = require('../../middlewares/appAuth');
const ctrl = require('./profile.controller');

const name = Joi.string().trim().min(2).max(50).required();
const idSchema = Joi.object({ id: Joi.string().hex().length(24).required() });

// Mobile number update allowed nathi - clear error aapva forbidden rakhyu che
const updateMeSchema = Joi.object({
  name,
  mobile: Joi.any().forbidden().messages({ 'any.unknown': 'Mobile number cannot be updated' }),
});
const nameSchema = Joi.object({ name });

// protect per-route (biji public /api/app routes ne block na kare)
router.get('/me', appProtect, ctrl.me);
router.put('/me', appProtect, validate(updateMeSchema), ctrl.updateMe);
// confirm: true is required so the account can not be deleted by accident
router.delete('/me', appProtect, validate(Joi.object({ confirm: Joi.boolean().valid(true).required() }).required()), ctrl.deleteMe);

router.get('/profiles', appProtect, ctrl.list);
router.post('/profiles', appProtect, appRole('PARENT'), validate(nameSchema), ctrl.create);
router.put('/profiles/:id', appProtect, validate(idSchema, 'params'), validate(nameSchema), ctrl.update);
router.delete('/profiles/:id', appProtect, appRole('PARENT'), validate(idSchema, 'params'), ctrl.remove);

module.exports = router;
