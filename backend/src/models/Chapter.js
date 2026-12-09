const mongoose = require('mongoose');

/**
 * MASTER record: a chapter of a (master) subject. Questions belong to a chapter.
 * A chapter is linked to one or more subject combinations through ChapterMapping:
 *  - same content in several boards/mediums/standards -> link the SAME chapter to every combination (questions are shared)
 *  - different content -> a separate chapter record (it may even have the same name; the API asks for confirmation)
 * autoIndex is off: indexes are synced by selection/defaults.js after older data has been upgraded.
 */
const chapterSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, autoIndex: false }
);

chapterSchema.index({ subject: 1, name: 1 }); // not unique: different content may use the same name

module.exports = mongoose.model('Chapter', chapterSchema);
