const Admin = require('../../models/Admin');
const Role = require('../../models/Role');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const { effectivePermissions, overridesFor } = require('../permissions/catalog');

// Teacher + role + effective permissions (what the teacher can really do)
function view(t) {
  const role = t.roleRef && t.roleRef.name ? t.roleRef : null;
  const overrides = t.permissionOverrides || {};
  return {
    _id: t._id,
    name: t.name,
    email: t.email,
    role: t.role,
    isActive: t.isActive,
    createdAt: t.createdAt,
    roleId: role ? role._id : null,
    roleName: role ? role.name : null,
    permissions: effectivePermissions(t, role),
    overrides,
    customized: Object.keys(overrides).length > 0,
  };
}

const findTeacher = async (id) => {
  const t = await Admin.findOne({ _id: id, role: 'TEACHER' }).populate('roleRef');
  if (!t) throw new ApiError(404, 'Teacher not found');
  return t;
};

const findRole = async (roleId) => {
  const role = roleId ? await Role.findById(roleId) : await Role.findOne({ name: 'Teacher' });
  if (!role) throw new ApiError(400, 'Role not found');
  return role;
};

exports.create = asyncHandler(async (req, res) => {
  const { name, email, password, roleId, permissions, isActive } = req.body;
  if (await Admin.exists({ email: email.toLowerCase() })) throw new ApiError(409, 'Email already exists');
  const role = await findRole(roleId);
  const teacher = await Admin.create({
    name, email, password, role: 'TEACHER', isActive,
    roleRef: role._id,
    permissionOverrides: permissions ? overridesFor(permissions, role) : {},
  });
  return ok(res, view(await findTeacher(teacher._id)), 'Teacher created', 201);
});

exports.list = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive, roleId } = req.query;
  const filter = { role: 'TEACHER' };
  if (isActive !== undefined) filter.isActive = isActive;
  if (roleId) filter.roleRef = roleId;
  if (search) {
    const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { email: rx }];
  }
  const [items, total] = await Promise.all([
    Admin.find(filter).populate('roleRef').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Admin.countDocuments(filter),
  ]);
  return ok(res, { items: items.map(view), total, page, limit });
});

exports.get = asyncHandler(async (req, res) => ok(res, view(await findTeacher(req.params.id))));

exports.update = asyncHandler(async (req, res) => {
  const teacher = await findTeacher(req.params.id);
  const { name, email, roleId, permissions, isActive } = req.body;
  if (email && email.toLowerCase() !== teacher.email) {
    if (await Admin.exists({ email: email.toLowerCase(), _id: { $ne: teacher._id } })) throw new ApiError(409, 'Email already exists');
    teacher.email = email;
  }
  if (name !== undefined) teacher.name = name;
  if (isActive !== undefined) teacher.isActive = isActive;

  // Role and/or permission toggles
  if (roleId !== undefined || permissions !== undefined) {
    const role = roleId !== undefined ? await findRole(roleId) : teacher.roleRef || (await findRole());
    teacher.roleRef = role._id;
    // changing the role without sending toggles = back to that role's defaults
    teacher.permissionOverrides = permissions !== undefined ? overridesFor(permissions, role) : {};
    teacher.markModified('permissionOverrides');
  }
  await teacher.save();
  return ok(res, view(await findTeacher(teacher._id)), 'Teacher updated');
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const teacher = await findTeacher(req.params.id);
  teacher.password = req.body.password;
  await teacher.save();
  return ok(res, null, 'Password updated');
});

exports.remove = asyncHandler(async (req, res) => {
  const teacher = await findTeacher(req.params.id);
  await teacher.deleteOne();
  return ok(res, null, 'Teacher deleted');
});
