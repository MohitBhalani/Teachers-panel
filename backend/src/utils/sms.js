const { otp } = require('../config');
const { ApiError } = require('./response');

/**
 * SMS provider PENDING (MSG91 / Twilio / Firebase). Provider decide thay tyare aa ek function ma plug-in karvu.
 * Dev mode ma real SMS nathi jatu - OTP console ma print thay che.
 */
async function sendOtpSms(mobile, code) {
  if (otp.devMode) {
    console.log(`[DEV OTP] ${mobile} -> ${code}`);
    return;
  }
  throw new ApiError(503, 'SMS service is not configured');
}

module.exports = { sendOtpSms };
