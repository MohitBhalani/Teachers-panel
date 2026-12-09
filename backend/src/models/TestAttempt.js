const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/**
 * Test ma aavelo ek question no SNAPSHOT.
 *  - options "shuffled order" ma save thay che - student ne je order ma dekhayu, result ma pan e j order
 *  - question panel ma edit/delete thay to pan result badlay nahi
 */
const attemptQuestionSchema = new mongoose.Schema(
  {
    question: { type: ObjectId, ref: 'Question', required: true },
    type: { type: String, required: true },
    text: { type: String, required: true },
    imageUrl: { type: String, default: null },
    marks: { type: Number, required: true },
    options: [{ _id: { type: ObjectId, required: true }, text: { type: String, required: true } }],
    correctOptionId: { type: ObjectId }, // never sent to the app while the test is running (MATCH keeps it on each item)
    // MATCH only: the items to match, with the student's chosen option
    items: [
      {
        _id: { type: ObjectId, required: true },
        text: { type: String, required: true },
        correctOptionId: { type: ObjectId, required: true },
        selectedOptionId: { type: ObjectId, default: null },
      },
    ],

    selectedOptionId: { type: ObjectId, default: null },
    isCorrect: { type: Boolean, default: false },
    marksAwarded: { type: Number, default: 0 },
  },
  { _id: false }
);

const testAttemptSchema = new mongoose.Schema(
  {
    user: { type: ObjectId, ref: 'AppUser', required: true },
    profile: { type: ObjectId, ref: 'Profile', required: true },

    board: { type: ObjectId, ref: 'Board', required: true },
    standard: { type: ObjectId, ref: 'Standard', required: true },
    medium: { type: ObjectId, ref: 'Medium' },
    subject: { type: ObjectId, ref: 'SubjectMapping', required: true }, // subject combination (SubjectMapping)
    chapters: [{ type: ObjectId, ref: 'Chapter' }],
    meta: {
      boardName: String,
      standardName: String,
      mediumName: String,
      subjectName: String,
      chapterNames: [String],
    },

    totalMarks: { type: Number, required: true },
    questions: [attemptQuestionSchema],

    status: { type: String, enum: ['IN_PROGRESS', 'SUBMITTED'], default: 'IN_PROGRESS' },
    startedAt: { type: Date, default: Date.now },
    submittedAt: { type: Date },

    score: { type: Number, default: 0 },
    percentage: { type: Number, default: 0 },
    correctCount: { type: Number, default: 0 },
    wrongCount: { type: Number, default: 0 },
    unansweredCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

testAttemptSchema.index({ user: 1, profile: 1, status: 1, submittedAt: -1 });
// Image delete karti vakhte check: koi test snapshot aa image vapre che?
testAttemptSchema.index({ 'questions.imageUrl': 1 }, { sparse: true });

module.exports = mongoose.model('TestAttempt', testAttemptSchema);
