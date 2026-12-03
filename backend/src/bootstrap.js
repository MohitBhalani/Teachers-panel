const { ensureDefaults } = require('./modules/selection/defaults');
const { ensurePermissionData } = require('./modules/permissions/defaults');
const OtpSession = require('./models/OtpSession');
const Plan = require('./models/Plan');
const Subscription = require('./models/Subscription');

/** Runs on every server start (idempotent): default data + one-time upgrades of older data + index upgrades */
async function bootstrap() {
  await ensureDefaults(); // default mediums, medium upgrade
  await ensurePermissionData(); // default roles, upgrade of old teacher permissions
  await OtpSession.syncIndexes(); // the OTP session expiry index changed (purgeAt)
  // Subscriptions became per child + subject: old account-level plans stay for history only (inactive), indexes updated
  await Plan.updateMany({ subject: { $exists: false }, legacy: { $ne: true } }, { $set: { legacy: true, isActive: false } });
  await Plan.syncIndexes();
  await Subscription.syncIndexes();
}

module.exports = { bootstrap };
