const router = require('express').Router();
const Joi = require('joi');
const rateLimit = require('express-rate-limit');
const validate = require('../../middlewares/validate');
const ctrl = require('./auth.controller');

// Mobile normalize: +91 / 91 / 0 prefix kadhi ne 10 digit (6-9 thi start)
const mobile = Joi.string()
  .custom((value, helpers) => {
    let m = String(value).replace(/[\s-]/g, '');
    if (/^\+91\d{10}$/.test(m)) m = m.slice(3);
    else if (/^91\d{10}$/.test(m)) m = m.slice(2);
    else if (/^0\d{10}$/.test(m)) m = m.slice(1);
    return /^[6-9]\d{9}$/.test(m) ? m : helpers.error('any.invalid');
  })
  .required()
  .messages({ 'any.invalid': 'Enter a valid 10 digit mobile number', 'string.empty': 'Mobile number is required', 'any.required': 'Mobile number is required' });

const sendSchema = Joi.object({ mobile, role: Joi.string().valid('PARENT', 'CHILD').required() });
const resendSchema = Joi.object({ mobile });
const verifySchema = Joi.object({
  mobile,
  otp: Joi.string().pattern(/^\d{6}$/).required().messages({ 'string.pattern.base': 'OTP must be 6 digits' }),
});

// IP-wise generous limit (mobile-wise limit otp.service ma che)
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please try again later' },
});

router.get('/roles', ctrl.roles);
router.post('/send-otp', limiter, validate(sendSchema), ctrl.sendOtp);
router.post('/resend-otp', limiter, validate(resendSchema), ctrl.resendOtp);
router.post('/verify-otp', limiter, validate(verifySchema), ctrl.verifyOtp);

module.exports = router;
