const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/**
 * MAPPING: subject combination (SubjectMapping) -> Chapter. Each combination has its own chapter list and order,
 * so GSEB Maths and CBSE Maths can have different chapters while sharing the same master subject.
 * The chapter must belong to the same master subject as the combination.
 */
const chapterMappingSchema = new mongoose.Schema(
  {
    subjectMapping: { type: ObjectId, ref: 'SubjectMapping', required: true, index: true },
    chapter: { type: ObjectId, ref: 'Chapter', required: true, index: true },
    order: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

chapterMappingSchema.index({ subjectMapping: 1, chapter: 1 }, { unique: true });

module.exports = mongoose.model('ChapterMapping', chapterMappingSchema);
