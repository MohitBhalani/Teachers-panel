const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/**
 * An order to buy ONE subject for ONE child. Amount and cycle are calculated by the server when the order is
 * created and then frozen. Names are copied so the panel can show them even if something is renamed later.
 * Status: CREATED -> PAID  (or PAID_UNFULFILLED: payment arrived but the subscription could not start
 * (cycle ended / duplicate payment) - refund needed -> REFUNDED)
 */
const orderSchema = new mongoose.Schema(
  {
    user: { type: ObjectId, ref: 'AppUser', required: true, index: true }, // who pays (parent or the child account)
    profile: { type: ObjectId, ref: 'Profile', index: true }, // the child the subject is bought for
    plan: { type: ObjectId, ref: 'Plan', required: true },
    subject: { type: ObjectId, ref: 'SubjectMapping', index: true }, // subject combination (SubjectMapping)
    planName: { type: String, required: true }, // e.g. "Maths"

    // snapshot (for the panel / CSV)
    profileName: String,
    subjectName: String,
    standardName: String,
    mediumName: String,
    boardName: String,

    yearlyPricePaise: { type: Number, required: true },
    monthsCharged: { type: Number, required: true },
    amountPaise: { type: Number, required: true },
    currency: { type: String, default: 'INR' },
    cycleStart: { type: Date, required: true },
    cycleEnd: { type: Date, required: true },

    gateway: { type: String, enum: ['razorpay', 'mock'], required: true },
    gatewayOrderId: { type: String, index: { unique: true, sparse: true } },
    receipt: { type: String },

    status: { type: String, enum: ['CREATED', 'PAID', 'PAID_UNFULFILLED', 'REFUNDED'], default: 'CREATED', index: true },
    paidAt: { type: Date },
    note: { type: String },
    // refund of a PAID_UNFULFILLED order was done in the Razorpay dashboard; the admin marks it here (record only)
    refundedAt: { type: Date },
    refundNote: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Order', orderSchema);
