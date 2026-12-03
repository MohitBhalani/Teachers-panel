// Super Admin: roles (named permission sets) + the permission catalog
const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { protect, authorize } = require('../../middlewares/auth');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const Role = require('../../models/Role');
const Admin = require('../../models/Admin');
const { PERMISSIONS, KEYS, IMPLIES } = require('./catalog');

const idSchema = Joi.object({ id: Joi.string().hex().length(24).required() });
const permissions = Joi.array().items(Joi.string().valid(...KEYS)).unique();
const createSchema = Joi.object({
  name: Joi.string().trim().min(2).max(60).required(),
  description: Joi.string().trim().allow('').max(300),
  permissions: permissions.default([]),
});
const updateSchema = Joi.object({
  name: Joi.string().trim().min(2).max(60),
  description: Joi.string().trim().allow('').max(300),
  permissions,
}).min(1);

router.use(['/permissions', '/roles'], protect, authorize('SUPER_ADMIN'));

// Catalog grouped for the panel (group -> items), plus which permission includes which
router.get('/permissions', asyncHandler(async (req, res) => {
  const groups = [];
  for (const p of PERMISSIONS) {
    let g = groups.find((x) => x.group === p.group);
    if (!g) { g = { group: p.group, items: [] }; groups.push(g); }
    g.items.push({ key: p.key, label: p.label, description: p.description });
  }
  return ok(res, { groups, implies: IMPLIES });
}));

const view = (r, teacherCount) => ({
  _id: r._id, name: r.name, description: r.description, permissions: r.permissions, isSystem: r.isSystem, createdAt: r.createdAt, teacherCount,
});

router.get('/roles', asyncHandler(async (req, res) => {
  const roles = await Role.find().sort({ isSystem: -1, name: 1 });
  const counts = await Admin.aggregate([{ $match: { role: 'TEACHER', roleRef: { $ne: null } } }, { $group: { _id: '$roleRef', n: { $sum: 1 } } }]);
  const byRole = new Map(counts.map((c) => [String(c._id), c.n]));
  return ok(res, roles.map((r) => view(r, byRole.get(String(r._id)) || 0)));
}));

router.post('/roles', validate(createSchema), asyncHandler(async (req, res) => {
  if (await Role.exists({ name: req.body.name })) throw new ApiError(409, 'A role with this name already exists');
  const r = await Role.create(req.body);
  return ok(res, view(r, 0), 'Role created', 201);
}));

router.put('/roles/:id', validate(idSchema, 'params'), validate(updateSchema), asyncHandler(async (req, res) => {
  const r = await Role.findById(req.params.id);
  if (!r) throw new ApiError(404, 'Role not found');
  if (req.body.name && req.body.name !== r.name) {
    if (r.isSystem) throw new ApiError(400, 'A default role cannot be renamed');
    if (await Role.exists({ name: req.body.name, _id: { $ne: r._id } })) throw new ApiError(409, 'A role with this name already exists');
  }
  r.set(req.body);
  await r.save();
  const n = await Admin.countDocuments({ role: 'TEACHER', roleRef: r._id });
  return ok(res, view(r, n), 'Role updated'); // teachers of this role get the change immediately
}));

router.delete('/roles/:id', validate(idSchema, 'params'), asyncHandler(async (req, res) => {
  const r = await Role.findById(req.params.id);
  if (!r) throw new ApiError(404, 'Role not found');
  if (r.isSystem) throw new ApiError(400, 'A default role cannot be deleted');
  const n = await Admin.countDocuments({ roleRef: r._id });
  if (n) throw new ApiError(409, `${n} teacher${n > 1 ? 's use' : ' uses'} this role. Move them to another role first`);
  await r.deleteOne();
  return ok(res, null, 'Role deleted');
}));

module.exports = router;
