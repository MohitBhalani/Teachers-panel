const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

// An active subject for one child. endsAt = end of the cycle (31 May, IST) - the same for everybody.
const subscriptionSchema = new mongoose.Schema(
  {
    user: { type: ObjectId, ref: 'AppUser', required: true, index: true }, // payer
    profile: { type: ObjectId, ref: 'Profile', index: true }, // the child who gets access
    subject: { type: ObjectId, ref: 'SubjectMapping', index: true }, // subject combination (SubjectMapping)
    plan: { type: ObjectId, ref: 'Plan', required: true },
    planName: { type: String, required: true },
    order: { type: ObjectId, ref: 'Order', required: true, unique: true }, // one order = one subscription

    // snapshot
    subjectName: String,
    standardName: String,
    mediumName: String,
    boardName: String,

    amountPaidPaise: { type: Number, required: true },
    monthsCharged: { type: Number, required: true },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    cycleEnd: { type: Date, required: true }, // identifies the cycle

    status: { type: String, enum: ['ACTIVE', 'EXPIRED', 'CANCELLED'], default: 'ACTIVE' },
  },
  { timestamps: true }
);

// A child can have a subject only once per cycle (legacy account-level subscriptions without a profile are ignored)
subscriptionSchema.index({ profile: 1, subject: 1, cycleEnd: 1 }, { unique: true, partialFilterExpression: { profile: { $exists: true } } });

module.exports = mongoose.model('Subscription', subscriptionSchema);
