const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

// MAPPING: Board + Medium -> Standard. Requires the Board -> Medium link (BoardMedium) to exist.
const standardMappingSchema = new mongoose.Schema(
  {
    board: { type: ObjectId, ref: 'Board', required: true },
    medium: { type: ObjectId, ref: 'Medium', required: true },
    standard: { type: ObjectId, ref: 'Standard', required: true, index: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

standardMappingSchema.index({ board: 1, medium: 1, standard: 1 }, { unique: true });

module.exports = mongoose.model('StandardMapping', standardMappingSchema);
