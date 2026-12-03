const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { protect } = require('../../middlewares/auth');
const ctrl = require('./auth.controller');

const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
});

router.post('/login', validate(loginSchema), ctrl.login);
router.get('/me', protect, ctrl.me);

module.exports = router;
