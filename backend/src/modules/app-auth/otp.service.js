const crypto = require('crypto');
const OtpSession = require('../../models/OtpSession');
const AppUser = require('../../models/AppUser');
const { otp: cfg, jwtSecret } = require('../../config');
const { ApiError } = require('../../utils/response');
const { sendOtpSms } = require('../../utils/sms');

const HOUR = 60 * 60 * 1000;

const hash = (mobile, code) => crypto.createHmac('sha256', jwtSecret || 'dev').update(`${mobile}:${code}`).digest('hex');
const generate = () => (cfg.devMode ? cfg.devCode : String(crypto.randomInt(100000, 1000000)));
const secondsLeft = (until) => Math.max(1, Math.ceil((until - Date.now()) / 1000));

function blockedError(until) {
  return new ApiError(
    429,
    `Too many wrong OTP attempts. This mobile number is blocked for ${cfg.blockHours} hours. Please try again later.`,
    { blocked: true, retryAfter: secondsLeft(until), blockedUntil: new Date(until).toISOString() },
  );
}

// Is this mobile number blocked right now?
const isBlocked = (session) => !!session?.blockedUntil && session.blockedUntil.getTime() > Date.now();

/**
 * Send / resend an OTP. Checks: block, resend cooldown, hourly limit.
 * role: PARENT | CHILD (on resend the role of the session is used)
 */
async function issueOtp(mobile, role) {
  const now = Date.now();
  let session = await OtpSession.findOne({ mobile });

  if (session) {
    if (isBlocked(session)) throw blockedError(session.blockedUntil.getTime());
    if (session.blockedUntil) {
      // the block is over: start clean
      session.blockedUntil = null;
      session.wrongAttempts = 0;
      session.sendCount = 0;
      session.windowStart = new Date(now);
    }

    const cooldownEnds = session.lastSentAt.getTime() + cfg.resendSeconds * 1000;
    if (now < cooldownEnds) {
      const retryAfter = secondsLeft(cooldownEnds);
      throw new ApiError(429, `Please wait ${retryAfter} seconds before requesting another OTP`, { retryAfter });
    }
    // 1 hour window
    if (now - session.windowStart.getTime() >= HOUR) {
      session.windowStart = new Date(now);
      session.sendCount = 0;
    }
    if (session.sendCount >= cfg.maxSendsPerHour) {
      const retryAfter = secondsLeft(session.windowStart.getTime() + HOUR);
      throw new ApiError(429, 'OTP limit reached. Please try again later', { retryAfter });
    }
  }

  const code = generate();
  const base = {
    otpHash: hash(mobile, code),
    expiresAt: new Date(now + cfg.ttlSeconds * 1000),
    lastSentAt: new Date(now),
  };

  if (session) {
    session.set({ ...base, role: role || session.role, sendCount: session.sendCount + 1 }); // wrongAttempts is kept on purpose
  } else {
    session = new OtpSession({ mobile, role, ...base, sendCount: 1, windowStart: new Date(now) });
  }
  await session.save();

  await sendOtpSms(mobile, code);
  return {
    expiresIn: cfg.ttlSeconds,
    resendIn: cfg.resendSeconds,
    ...(cfg.devMode ? { devOtp: code } : {}),
  };
}

/** The mobile number must not be registered with the other role / be inactive */
async function assertRoleAllowed(mobile, role) {
  const user = await AppUser.findOne({ mobile });
  if (user && user.role !== role) {
    throw new ApiError(409, `This mobile number is registered as a ${user.role === 'PARENT' ? 'Parent' : 'Child'}`);
  }
  if (user && !user.isActive) throw new ApiError(403, 'This account is inactive');
}

/**
 * Verify an OTP. Returns the role on success (the session is deleted, which also clears the wrong-attempt counter).
 * The 5th wrong entry blocks the mobile number for 24 hours (send / resend / verify all refuse until then).
 */
async function verifyOtp(mobile, code) {
  const session = await OtpSession.findOne({ mobile });
  if (!session) throw new ApiError(400, 'Please request an OTP first');
  if (isBlocked(session)) throw blockedError(session.blockedUntil.getTime());
  if (Date.now() > session.expiresAt.getTime()) throw new ApiError(400, 'The OTP has expired. Please request a new OTP');

  const a = Buffer.from(hash(mobile, code));
  const b = Buffer.from(session.otpHash);
  const same = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!same) {
    session.wrongAttempts += 1;
    if (session.wrongAttempts >= cfg.maxAttempts) {
      session.blockedUntil = new Date(Date.now() + cfg.blockHours * HOUR);
      await session.save();
      throw blockedError(session.blockedUntil.getTime());
    }
    await session.save();
    throw new ApiError(400, `Incorrect OTP. ${cfg.maxAttempts - session.wrongAttempts} attempts left`);
  }

  await session.deleteOne();
  return session.role;
}

module.exports = { issueOtp, verifyOtp, assertRoleAllowed };
