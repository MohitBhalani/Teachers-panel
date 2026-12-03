const jwt = require('jsonwebtoken');
const Profile = require('../../models/Profile');
const { jwtSecret } = require('../../config');
const { getStatus } = require('../subscription/subscription.service');
const { enforceSubscription } = require('../../config');

const pubUser = (u) => ({ id: u._id, mobile: u.mobile, role: u.role, name: u.name });
const pubProfile = (p) => ({ id: p._id, name: p.name, kind: p.kind });

// No expiry on the token itself: the session ends after N days of inactivity (checked in appProtect)
const signAppToken = (user) => jwt.sign({ id: user._id, typ: 'app', role: user.role }, jwtSecret);

/**
 * App ne batave ke aagal koi screen:
 *  ENTER_NAME   -> name pending
 *  ADD_CHILDREN -> parent ne ek pan child profile nathi
 *  HOME         -> badhu ready (board/medium/standard selection)
 */
async function buildSession(user) {
  const profiles = await Profile.find({ user: user._id, isActive: true }).sort({ createdAt: 1 });
  let nextStep = 'HOME';
  if (!user.name) nextStep = 'ENTER_NAME';
  else if (user.role === 'PARENT' && profiles.length === 0) nextStep = 'ADD_CHILDREN';
  const sub = await getStatus(user._id); // per child: which subjects are active
  return {
    user: pubUser(user),
    profiles: profiles.map(pubProfile),
    nextStep,
    subscriptionEnforced: enforceSubscription,
    subscriptions: sub.profiles, // [{ profileId, name, active, subscriptions: [{ subjectId, subjectName, endsAt, ... }] }]
  };
}

module.exports = { pubUser, pubProfile, signAppToken, buildSession };
