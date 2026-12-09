const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/**
 * MAPPING: Board + Medium + Standard -> Subject. Requires the Board + Medium -> Standard link (StandardMapping).
 * This combination is the "subject" the app and the payments work with: plans (price), orders, subscriptions and
 * test attempts store its _id in their `subject` field. Its chapters are linked through ChapterMapping.
 * `name` is a copy of the master subject name (kept in sync when the master is renamed).
 */
const subjectMappingSchema = new mongoose.Schema(
  {
    board: { type: ObjectId, ref: 'Board', required: true },
    medium: { type: ObjectId, ref: 'Medium', required: true },
    standard: { type: ObjectId, ref: 'Standard', required: true },
    subject: { type: ObjectId, ref: 'Subject', required: true, index: true },
    name: { type: String, required: true, trim: true },
    // Total marks a student can choose for the paper (e.g. [24, 50, 100]) - per combination
    marksOptions: { type: [Number], default: [] },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

subjectMappingSchema.index({ board: 1, medium: 1, standard: 1, subject: 1 }, { unique: true });
subjectMappingSchema.index({ standard: 1, medium: 1 });

module.exports = mongoose.model('SubjectMapping', subjectMappingSchema);
