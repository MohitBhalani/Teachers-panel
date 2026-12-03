const AppUser = require('../../models/AppUser');
const OtpSession = require('../../models/OtpSession');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const otp = require('./otp.service');
const { signAppToken, buildSession } = require('./session');

exports.roles = asyncHandler(async (req, res) =>
  ok(res, [
    { key: 'PARENT', label: 'Parent', description: 'Sign in with your mobile number, then create a profile for each child' },
    { key: 'CHILD', label: 'Child / Student', description: 'Sign in with your mobile number and enter your name' },
  ])
);

exports.sendOtp = asyncHandler(async (req, res) => {
  const { mobile, role } = req.body;
  await otp.assertRoleAllowed(mobile, role);
  const info = await otp.issueOtp(mobile, role);
  return ok(res, info, 'OTP sent');
});

exports.resendOtp = asyncHandler(async (req, res) => {
  const { mobile } = req.body;
  const session = await OtpSession.findOne({ mobile });
  if (!session) throw new ApiError(400, 'Please request an OTP first');
  await otp.assertRoleAllowed(mobile, session.role);
  const info = await otp.issueOtp(mobile, session.role);
  return ok(res, info, 'OTP resent');
});

exports.verifyOtp = asyncHandler(async (req, res) => {
  const { mobile, otp: code } = req.body;
  const role = await otp.verifyOtp(mobile, code);

  let user = await AppUser.findOne({ mobile });
  let isNewUser = false;
  if (!user) {
    user = await AppUser.create({ mobile, role });
    isNewUser = true;
  } else if (user.role !== role) {
    throw new ApiError(409, `This mobile number is registered as a ${user.role === 'PARENT' ? 'Parent' : 'Child'}`);
  }
  if (!user.isActive) throw new ApiError(403, 'This account is inactive');

  // A soft-deleted account is restored by logging in again with the same mobile number (all data is still there)
  const restored = !!user.deletedAt;
  user.deletedAt = null;
  user.lastLoginAt = new Date();
  user.lastActiveAt = user.lastLoginAt;
  await user.save();

  const session = await buildSession(user);
  return ok(res, { token: signAppToken(user), isNewUser, restored, ...session }, restored ? 'Welcome back! Your account has been restored.' : 'Login successful');
});
