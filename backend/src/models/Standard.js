const mongoose = require('mongoose');

/**
 * MASTER record: a standard exists only once (e.g. "Standard 10").
 * It is linked to Board + Medium combinations through StandardMapping.
 * autoIndex is off: the unique index is created by selection/defaults.js after older data has been upgraded.
 */
const standardSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    order: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, autoIndex: false }
);

standardSchema.index({ name: 1 }, { unique: true });

module.exports = mongoose.model('Standard', standardSchema);
