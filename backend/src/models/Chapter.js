const mongoose = require('mongoose');

const chapterSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    order: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

chapterSchema.index({ subject: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Chapter', chapterSchema);
