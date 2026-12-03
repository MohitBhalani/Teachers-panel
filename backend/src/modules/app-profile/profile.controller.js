const Profile = require('../../models/Profile');
const AppUser = require('../../models/AppUser');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const { buildSession, pubProfile } = require('../app-auth/session');

const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Same user na active profiles ma same name (case-insens) nahi
async function assertUniqueName(userId, name, excludeId) {
  const filter = { user: userId, isActive: true, name: new RegExp(`^${escapeRx(name)}$`, 'i') };
  if (excludeId) filter._id = { $ne: excludeId };
  if (await Profile.exists(filter)) throw new ApiError(409, 'A profile with this name already exists');
}

const findOwned = async (req) => {
  const p = await Profile.findOne({ _id: req.params.id, user: req.appUser._id, isActive: true });
  if (!p) throw new ApiError(404, 'Profile not found');
  return p;
};

// ---------- /me ----------
exports.me = asyncHandler(async (req, res) => ok(res, await buildSession(req.appUser)));

// Name set / update. Mobile number update nathi thatu (route validation ma forbidden).
exports.updateMe = asyncHandler(async (req, res) => {
  const user = req.appUser;
  const name = req.body.name;

  user.name = name;
  await user.save();

  if (user.role === 'CHILD') {
    // Child account no potano SELF profile (result/history aa profile par)
    const self = await Profile.findOne({ user: user._id, kind: 'SELF' });
    if (self) { self.name = name; await self.save(); }
    else await Profile.create({ user: user._id, kind: 'SELF', name });
  }
  return ok(res, await buildSession(user), 'Profile updated');
});

// Soft delete: nothing is removed. The account just stops working until the user logs in again with the same mobile number.
exports.deleteMe = asyncHandler(async (req, res) => {
  await AppUser.updateOne({ _id: req.appUser._id }, { $set: { deletedAt: new Date() } });
  return ok(res, { deleted: true }, 'Your account has been deleted. Log in again with the same mobile number to restore it.');
});

// ---------- /profiles ----------
exports.list = asyncHandler(async (req, res) => {
  const items = await Profile.find({ user: req.appUser._id, isActive: true }).sort({ createdAt: 1 });
  return ok(res, items.map(pubProfile));
});

// Parent: child profile create
exports.create = asyncHandler(async (req, res) => {
  const user = req.appUser;
  if (!user.name) throw new ApiError(400, 'Please enter your own name first');
  const { name } = req.body;

  await assertUniqueName(user._id, name);

  const p = await Profile.create({ user: user._id, kind: 'CHILD', name });
  return ok(res, pubProfile(p), 'Profile created', 201);
});

exports.update = asyncHandler(async (req, res) => {
  const p = await findOwned(req);
  const { name } = req.body;
  await assertUniqueName(req.appUser._id, name, p._id);
  p.name = name;
  await p.save();
  if (p.kind === 'SELF') { req.appUser.name = name; await req.appUser.save(); }
  return ok(res, pubProfile(p), 'Profile updated');
});

// Soft delete: result history jalvay. Parent na CHILD profile j delete thai sake.
exports.remove = asyncHandler(async (req, res) => {
  const p = await findOwned(req);
  if (p.kind !== 'CHILD') throw new ApiError(400, 'This profile cannot be deleted');
  p.isActive = false;
  await p.save();
  return ok(res, null, 'Profile deleted');
});
