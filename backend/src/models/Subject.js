const mongoose = require('mongoose');

/**
 * MASTER record: a subject exists only once (e.g. "Mathematics").
 * It is linked to Board + Medium + Standard combinations through SubjectMapping
 * (the mapping holds the marks options and is what plans, orders, subscriptions and tests refer to).
 * autoIndex is off: the unique index is created by selection/defaults.js after older data has been upgraded.
 */
const subjectSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, autoIndex: false }
);

subjectSchema.index({ name: 1 }, { unique: true });

module.exports = mongoose.model('Subject', subjectSchema);
