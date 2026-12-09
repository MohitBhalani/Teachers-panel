const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/**
 * Subscription plan = the price of ONE subject (a subject already belongs to one standard and one medium).
 * Price is for the full year (paise, integer). A parent buys it for ONE child; the amount is pro-rata by month (pricing.service).
 */
const planSchema = new mongoose.Schema(
  {
    subject: { type: ObjectId, ref: 'SubjectMapping' }, // the Board+Medium+Standard+Subject combination; required for every new plan (legacy plans without it are inactive)
    description: { type: String, trim: true, default: '' },
    yearlyPricePaise: { type: Number, required: true, min: 100 }, // min Rs.1 (Razorpay minimum)
    isActive: { type: Boolean, default: true },
    legacy: { type: Boolean, default: false }, // old plan from before plans were per subject
  },
  { timestamps: true }
);

// one plan per subject (legacy plans without a subject are ignored by the index)
planSchema.index({ subject: 1 }, { unique: true, partialFilterExpression: { subject: { $exists: true } } });

module.exports = mongoose.model('Plan', planSchema);
