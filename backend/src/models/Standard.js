const mongoose = require('mongoose');

const standardSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    board: { type: mongoose.Schema.Types.ObjectId, ref: 'Board', required: true, index: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

standardSchema.index({ board: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Standard', standardSchema);
