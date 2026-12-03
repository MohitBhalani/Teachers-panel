const mongoose = require('mongoose');

// One OTP session per mobile number (with the rate-limit and block counters)
const otpSessionSchema = new mongoose.Schema(
  {
    mobile: { type: String, required: true, unique: true },
    role: { type: String, enum: ['PARENT', 'CHILD'], required: true },
    otpHash: { type: String, required: true },
    expiresAt: { type: Date, required: true }, // validity of the current OTP
    // Wrong OTP entries. NOT reset when a new OTP is requested - only a correct OTP (or a finished block) resets it.
    wrongAttempts: { type: Number, default: 0 },
    // After too many wrong attempts the mobile number is blocked until this time
    blockedUntil: { type: Date, default: null },
    lastSentAt: { type: Date, required: true },
    sendCount: { type: Number, default: 1 }, // OTPs sent in the current hour
    windowStart: { type: Date, required: true },
    purgeAt: { type: Date }, // when MongoDB may delete this document (see below)
  },
  { timestamps: true }
);

// A session is removed 1 hour after its last activity - but never while a block is still running
otpSessionSchema.pre('save', function () {
  const hour = 60 * 60 * 1000;
  const base = this.blockedUntil && this.blockedUntil.getTime() > Date.now() ? this.blockedUntil.getTime() : Date.now();
  this.purgeAt = new Date(base + hour);
});
otpSessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('OtpSession', otpSessionSchema);
