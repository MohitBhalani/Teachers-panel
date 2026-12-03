const jwt = require('jsonwebtoken');
const Admin = require('../../models/Admin');
const { jwtSecret, jwtExpiresIn } = require('../../config');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const { effectivePermissions } = require('../permissions/catalog');
require('../../models/Role');

// permissions = the list of permission keys the panel uses to build the sidebar and show/hide buttons
const publicUser = (u) => ({
  id: u._id,
  name: u.name,
  email: u.email,
  role: u.role,
  roleName: u.role === 'SUPER_ADMIN' ? 'Super Admin' : u.roleRef?.name || null,
  permissions: u.permissionList || effectivePermissions(u, u.roleRef),
  isActive: u.isActive,
});

exports.login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const user = await Admin.findOne({ email: email.toLowerCase() }).select('+password').populate('roleRef');
  // Same message for both cases - email exist kare che ke nahi te leak na thay
  if (!user || !(await user.comparePassword(password))) throw new ApiError(401, 'Invalid email or password');
  if (!user.isActive) throw new ApiError(403, 'Your account is inactive. Contact admin.');

  const token = jwt.sign({ id: user._id, role: user.role }, jwtSecret, { expiresIn: jwtExpiresIn });
  return ok(res, { token, user: publicUser(user) }, 'Login successful');
});

exports.me = asyncHandler(async (req, res) => ok(res, publicUser(req.user)));
