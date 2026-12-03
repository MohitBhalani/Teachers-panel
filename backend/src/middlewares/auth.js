const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../config');
const Admin = require('../models/Admin');
require('../models/Role');
const { ApiError, asyncHandler } = require('../utils/response');
const { effectivePermissions } = require('../modules/permissions/catalog');

// Panel JWT check (Super Admin + Teacher). Permissions are resolved on every request,
// so a change made by the Super Admin applies immediately - no need to log in again.
const protect = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new ApiError(401, 'Not authenticated');

  let payload;
  try {
    payload = jwt.verify(token, jwtSecret);
  } catch {
    throw new ApiError(401, 'Invalid or expired token');
  }

  if (payload.typ === 'app') throw new ApiError(401, 'Invalid token'); // a student app token does not work in the panel

  const user = await Admin.findById(payload.id).populate('roleRef');
  if (!user || !user.isActive) throw new ApiError(401, 'Account not found or inactive');

  user.permissionList = effectivePermissions(user, user.roleRef);
  user.perms = new Set(user.permissionList);
  req.user = user;
  next();
});

// authorize('SUPER_ADMIN') - used for things that can never be delegated (teachers, roles)
const authorize = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : next(new ApiError(403, 'Access denied'));

// requirePermission('questions.edit') - Super Admin always passes
const requirePermission = (key) => (req, res, next) =>
  req.user.perms.has(key) ? next() : next(new ApiError(403, 'You do not have permission to do this'));

// requireAnyPermission('orders.view', 'transactions.view')
const requireAnyPermission = (...keys) => (req, res, next) =>
  keys.some((k) => req.user.perms.has(k)) ? next() : next(new ApiError(403, 'You do not have permission to do this'));

module.exports = { protect, authorize, requirePermission, requireAnyPermission };
