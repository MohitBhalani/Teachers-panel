const Medium = require('../../models/Medium');
const Subject = require('../../models/Subject');
const Question = require('../../models/Question');
const Board = require('../../models/Board');

// Created automatically on every start (idempotent). Admin can add more / deactivate from the panel.
const DEFAULT_MEDIUMS = ['Gujarati', 'Hindi', 'English'];

async function ensureDefaultMediums() {
  for (let i = 0; i < DEFAULT_MEDIUMS.length; i++) {
    const name = DEFAULT_MEDIUMS[i];
    await Medium.updateOne({ name }, { $setOnInsert: { name, order: i + 1, isActive: true } }, { upsert: true });
  }
}

/**
 * One-time-safe upgrade of data created before "medium" existed. Idempotent: does nothing on new data.
 *  - subjects without a medium  -> Gujarati
 *  - questions without a medium -> medium of their subject
 *  - board.parentBoard field removed
 */
async function migrateMediumData() {
  const gujarati = await Medium.findOne({ name: 'Gujarati' });

  const noMedium = { $or: [{ medium: { $exists: false } }, { medium: null }] };
  const fixedSubjects = (await Subject.collection.updateMany(noMedium, { $set: { medium: gujarati._id } })).modifiedCount;
  if (fixedSubjects) await Subject.syncIndexes(); // old {standard, name} unique index -> {standard, medium, name}

  const subjectIds = await Question.collection.distinct('subject', noMedium);
  for (const sid of subjectIds) {
    const s = await Subject.findById(sid).select('medium').lean();
    if (s) await Question.collection.updateMany({ subject: sid, ...noMedium }, { $set: { medium: s.medium } });
  }
  await Board.collection.updateMany({ parentBoard: { $exists: true } }, { $unset: { parentBoard: '' } });
}

async function ensureDefaults() {
  await ensureDefaultMediums();
  await migrateMediumData();
  await Subject.syncIndexes(); // cheap; guarantees the new unique index exists
}

module.exports = { ensureDefaults, DEFAULT_MEDIUMS };
