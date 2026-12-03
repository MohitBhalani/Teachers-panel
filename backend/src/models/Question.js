const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

// Every option has its own fixed _id; the correct answer does not depend on its position (options are shuffled for students)
const optionSchema = new mongoose.Schema({ text: { type: String, required: true, trim: true } });

// MATCH ("match the following"): each item has exactly one correct option; there may be extra (wrong) options
const itemSchema = new mongoose.Schema({
  text: { type: String, required: true, trim: true },
  correctOptionId: { type: ObjectId, required: true },
});

const QUESTION_TYPES = ['MCQ', 'FILL_BLANK', 'TRUE_FALSE', 'MATCH'];

const questionSchema = new mongoose.Schema(
  {
    type: { type: String, enum: QUESTION_TYPES, required: true },
    text: { type: String, required: true, trim: true },
    textKey: { type: String, required: true }, // normalised text for duplicate detection
    // Optional image (Cloudinary / local dev). Students answer by looking at it.
    imageUrl: { type: String, default: null },
    imagePublicId: { type: String, default: null },
    options: {
      type: [optionSchema],
      validate: [(v) => v.length >= 2, 'At least 2 options required'],
    },
    items: { type: [itemSchema], default: [] }, // MATCH only
    // MCQ / FILL_BLANK / TRUE_FALSE only. MATCH keeps the correct option on each item.
    correctOptionId: { type: ObjectId, required() { return this.type !== 'MATCH'; } },
    marks: { type: Number, default: 1, min: 1 }, // every question is worth 1 mark

    board: { type: ObjectId, ref: 'Board', required: true, index: true },
    standard: { type: ObjectId, ref: 'Standard', required: true, index: true },
    subject: { type: ObjectId, ref: 'Subject', required: true, index: true },
    chapter: { type: ObjectId, ref: 'Chapter', required: true, index: true },
    medium: { type: ObjectId, ref: 'Medium', required: true, index: true }, // taken from the subject

    source: { type: String, enum: ['MANUAL', 'EXCEL'], default: 'MANUAL' },
    importBatch: { type: String, default: null, index: true }, // set for Excel imports (used to roll back a failed import)
    createdBy: { type: ObjectId, ref: 'Admin', index: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

questionSchema.index({ chapter: 1, textKey: 1 });
questionSchema.set('toJSON', { transform: (doc, ret) => { delete ret.__v; delete ret.importBatch; return ret; } });

module.exports = mongoose.model('Question', questionSchema);
module.exports.QUESTION_TYPES = QUESTION_TYPES;
