const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { appProtect } = require('../../middlewares/appAuth');
const gateway = require('./payment.gateway');
const ctrl = require('./subscription.controller');

const objectId = Joi.string().hex().length(24);

const orderSchema = Joi.object({ profileId: objectId.required(), planId: objectId.required() });
const plansSchema = Joi.object({ profileId: objectId, board: objectId, standard: objectId, medium: objectId, subject: objectId });
const statusSchema = Joi.object({ profileId: objectId });
const accessSchema = Joi.object({ profileId: objectId.required(), subjectId: objectId.required() });
const verifySchema = Joi.object({
  orderId: objectId.required(),
  razorpay_order_id: Joi.string().trim().max(100).required(),
  razorpay_payment_id: Joi.string().trim().max(100).required(),
  razorpay_signature: Joi.string().trim().max(200).required(),
});
const devPaySchema = Joi.object({ orderId: objectId.required() });

router.get('/subscription/plans', appProtect, validate(plansSchema, 'query'), ctrl.plans);
router.get('/subscription', appProtect, validate(statusSchema, 'query'), ctrl.status);
router.get('/subscription/history', appProtect, validate(statusSchema, 'query'), ctrl.history);
router.get('/subscription/access', appProtect, validate(accessSchema, 'query'), ctrl.access);
router.post('/subscription/orders', appProtect, validate(orderSchema), ctrl.createOrder);
router.post('/subscription/verify', appProtect, validate(verifySchema), ctrl.verify);

// Fakt mock mode ma exist kare
if (gateway.isMock()) router.post('/subscription/dev/pay', appProtect, validate(devPaySchema), ctrl.devPay);

module.exports = router;
