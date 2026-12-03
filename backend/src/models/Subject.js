const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

// A subject lives under one Standard AND one Medium (e.g. "Maths" - Std 10 - Gujarati)
const subjectSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    standard: { type: ObjectId, ref: 'Standard', required: true, index: true },
    medium: { type: ObjectId, ref: 'Medium', required: true, index: true },
    // Total marks a student can choose for the paper (e.g. [24, 50, 100] or [35])
    marksOptions: { type: [Number], default: [] },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

subjectSchema.index({ standard: 1, medium: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Subject', subjectSchema);
