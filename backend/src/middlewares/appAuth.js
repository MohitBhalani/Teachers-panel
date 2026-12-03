const jwt = require('jsonwebtoken');
const { jwtSecret, appInactivityDays } = require('../config');
const AppUser = require('../models/AppUser');
const { ApiError, asyncHandler } = require('../utils/response');

const DAY = 24 * 60 * 60 * 1000;
const TOUCH_EVERY = 5 * 60 * 1000; // refresh "last active" at most every 5 minutes (not on every request)

/**
 * Student app token check.
 *  - A panel token (typ != 'app') does not work here.
 *  - Sliding session: the token itself never expires, but if the user has not used the app for `appInactivityDays`
 *    (7) days the session ends. Every day the user uses the app, the 7 days start again.
 *  - A deleted account can not use its old tokens.
 * `code` in the error lets the app tell the reasons apart: SESSION_EXPIRED, ACCOUNT_DELETED, ...
 */
const appProtect = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new ApiError(401, 'Not authenticated');

  let payload;
  try {
    payload = jwt.verify(token, jwtSecret);
  } catch {
    throw new ApiError(401, 'Invalid or expired token');
  }
  if (payload.typ !== 'app') throw new ApiError(401, 'Invalid token');

  const user = await AppUser.findById(payload.id);
  if (!user) throw new ApiError(401, 'Account not found or inactive');
  if (user.deletedAt) throw new ApiError(401, 'This account has been deleted', { code: 'ACCOUNT_DELETED' });
  if (!user.isActive) throw new ApiError(401, 'Account not found or inactive');

  const now = Date.now();
  const last = (user.lastActiveAt || user.lastLoginAt || user.createdAt).getTime();
  if (now - last > appInactivityDays * DAY) {
    throw new ApiError(401, `Your session has expired after ${appInactivityDays} days of inactivity. Please log in again.`, { code: 'SESSION_EXPIRED' });
  }
  if (now - last > TOUCH_EVERY || !user.lastActiveAt) {
    user.lastActiveAt = new Date(now);
    await AppUser.updateOne({ _id: user._id }, { $set: { lastActiveAt: user.lastActiveAt } });
  }

  req.appUser = user;
  next();
});

const appRole = (...roles) => (req, res, next) =>
  roles.includes(req.appUser.role) ? next() : next(new ApiError(403, 'This action is not allowed for your account'));

module.exports = { appProtect, appRole };
