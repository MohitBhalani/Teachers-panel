const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { protect, authorize } = require('../../middlewares/auth');
const { KEYS } = require('../permissions/catalog');
const ctrl = require('./teachers.controller');

const objectId = Joi.string().hex().length(24);
// The wanted permission list (what the teacher should be able to do). Stored as the difference from the role.
const permissions = Joi.array().items(Joi.string().valid(...KEYS)).unique();

const createSchema = Joi.object({
  name: Joi.string().trim().min(2).max(100).required(),
  email: Joi.string().email().required(),
  password: Joi.string().min(6).max(64).required(),
  roleId: objectId, // default: the "Teacher" role
  permissions,
  isActive: Joi.boolean(),
});

const updateSchema = Joi.object({
  name: Joi.string().trim().min(2).max(100),
  email: Joi.string().email(),
  roleId: objectId,
  permissions,
  isActive: Joi.boolean(),
}).min(1);

const passwordSchema = Joi.object({ password: Joi.string().min(6).max(64).required() });

const listSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
  search: Joi.string().allow('').max(100),
  isActive: Joi.boolean(),
  roleId: objectId,
});

const idSchema = Joi.object({ id: objectId.required() });

// Teacher management = Super Admin only (can never be delegated)
router.use(protect, authorize('SUPER_ADMIN'));

router.post('/', validate(createSchema), ctrl.create);
router.get('/', validate(listSchema, 'query'), ctrl.list);
router.get('/:id', validate(idSchema, 'params'), ctrl.get);
router.put('/:id', validate(idSchema, 'params'), validate(updateSchema), ctrl.update);
router.patch('/:id/password', validate(idSchema, 'params'), validate(passwordSchema), ctrl.resetPassword);
router.delete('/:id', validate(idSchema, 'params'), ctrl.remove);

module.exports = router;
