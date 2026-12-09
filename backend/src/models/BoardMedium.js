const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

// MAPPING: Board -> Medium (one medium master can be linked to many boards)
const boardMediumSchema = new mongoose.Schema(
  {
    board: { type: ObjectId, ref: 'Board', required: true, index: true },
    medium: { type: ObjectId, ref: 'Medium', required: true, index: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'boardmediums' }
);

boardMediumSchema.index({ board: 1, medium: 1 }, { unique: true });

module.exports = mongoose.model('BoardMedium', boardMediumSchema);
