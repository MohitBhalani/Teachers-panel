const mongoose = require('mongoose');
const Medium = require('../../models/Medium');
const Board = require('../../models/Board');
const Standard = require('../../models/Standard');
const Subject = require('../../models/Subject');
const Chapter = require('../../models/Chapter');
const BoardMedium = require('../../models/BoardMedium');
const StandardMapping = require('../../models/StandardMapping');
const SubjectMapping = require('../../models/SubjectMapping');
const ChapterMapping = require('../../models/ChapterMapping');

// Created automatically on every start (idempotent). Admin can add more / deactivate from the panel.
const DEFAULT_MEDIUMS = ['Gujarati', 'Hindi', 'English'];

async function ensureDefaultMediums() {
  for (let i = 0; i < DEFAULT_MEDIUMS.length; i++) {
    const name = DEFAULT_MEDIUMS[i];
    await Medium.updateOne({ name }, { $setOnInsert: { name, order: i + 1, isActive: true } }, { upsert: true });
  }
}

const masterKey = (name) => String(name ?? '').trim().replace(/\s+/g, ' ');
const noValue = (f) => ({ $or: [{ [f]: { $exists: false } }, { [f]: null }] });

async function dropIndexIfExists(col, name) {
  try { await col.dropIndex(name); } catch { /* not there */ }
}

/**
 * One-time-safe upgrade of data created before the master/mapping structure. Idempotent (does nothing on new data),
 * and safe to re-run after a crash. Ids are kept wherever something else refers to them:
 *  - old Subject (standard + medium + name) id  -> becomes the SubjectMapping id (plans, orders, subscriptions,
 *    test attempts keep working); a master Subject is created per name
 *  - old Standard (board + name): one master per name; the Board + Medium links are created from the old subjects
 *  - old Chapter id stays the master chapter id (questions keep it); it is linked to its old subject combination
 *  - questions: subject -> master subject, board / standard / medium removed (they come from the chapter's links)
 */
async function migrateToMasterMappings() {
  const db = mongoose.connection.db;
  const stdCol = db.collection('standards');
  const subCol = db.collection('subjects');
  const chCol = db.collection('chapters');
  const qCol = db.collection('questions');
  const taCol = db.collection('testattempts');

  // --- 0) pre-medium data: subjects without a medium -> Gujarati, board.parentBoard removed
  const gujarati = await Medium.findOne({ name: 'Gujarati' });
  await subCol.updateMany({ standard: { $exists: true }, ...noValue('medium') }, { $set: { medium: gujarati._id } });
  await Board.collection.updateMany({ parentBoard: { $exists: true } }, { $unset: { parentBoard: '' } });

  // --- 1) standards with a board -> one master standard per name
  const legacyStds = await stdCol.find({ board: { $exists: true } }).sort({ createdAt: 1, _id: 1 }).toArray();
  if (legacyStds.length) {
    await dropIndexIfExists(stdCol, 'board_1_name_1');
    const masters = new Map();
    (await stdCol.find({ board: { $exists: false } }).toArray()).forEach((s) => masters.set(masterKey(s.name), s._id));
    for (const s of legacyStds) {
      const k = masterKey(s.name);
      let master = masters.get(k);
      if (!master) { master = s._id; masters.set(k, master); }
      // remember the board on the old subjects before the old standard disappears
      await subCol.updateMany({ standard: s._id, _legacyBoard: { $exists: false } }, { $set: { standard: master, _legacyBoard: s.board } });
      await taCol.updateMany({ standard: s._id }, { $set: { standard: master } });
      if (String(master) === String(s._id)) {
        await stdCol.updateOne({ _id: s._id }, { $unset: { board: '' }, $set: { order: s.order || 0 } });
      } else {
        if (s.isActive !== false) await stdCol.updateOne({ _id: master }, { $set: { isActive: true } });
        await stdCol.deleteOne({ _id: s._id });
      }
    }
  }

  // --- 2) subjects with standard + medium -> SubjectMapping (same id) + one master subject per name
  const legacySubs = await subCol.find({ standard: { $exists: true } }).sort({ createdAt: 1, _id: 1 }).toArray();
  if (legacySubs.length) {
    for (const ix of ['standard_1_medium_1_name_1', 'standard_1_name_1']) await dropIndexIfExists(subCol, ix);
    const defBoard = (await Board.findOne({ isDefault: true })) || (await Board.findOne());
    const masters = new Map();
    (await subCol.find({ standard: { $exists: false } }).toArray()).forEach((s) => masters.set(masterKey(s.name), s._id));
    const now = new Date();
    for (const s of legacySubs) {
      const board = s._legacyBoard || defBoard?._id;
      if (!board) continue; // no board at all - cannot place it
      const k = masterKey(s.name);
      let master = masters.get(k);
      if (!master) {
        master = new mongoose.Types.ObjectId();
        await subCol.insertOne({ _id: master, name: k, isActive: true, createdAt: s.createdAt || now, updatedAt: now });
        masters.set(k, master);
      }
      await BoardMedium.updateOne({ board, medium: s.medium }, { $setOnInsert: { isActive: true } }, { upsert: true });
      await StandardMapping.updateOne({ board, medium: s.medium, standard: s.standard }, { $setOnInsert: { isActive: true } }, { upsert: true });
      const exists = await SubjectMapping.exists({ board, medium: s.medium, standard: s.standard, subject: master });
      if (!exists) {
        await SubjectMapping.collection.updateOne({ _id: s._id }, {
          $setOnInsert: {
            board, medium: s.medium, standard: s.standard, subject: master, name: k,
            marksOptions: s.marksOptions || [], isActive: s.isActive !== false, createdAt: s.createdAt || now, updatedAt: now,
          },
        }, { upsert: true });
      }
      await subCol.deleteOne({ _id: s._id });
    }
  }

  // --- 3) chapters that still point at a subject combination -> master subject + ChapterMapping
  const smIds = await SubjectMapping.distinct('_id');
  if (smIds.length) {
    const legacyChapters = await chCol.find({ subject: { $in: smIds } }).toArray();
    if (legacyChapters.length) {
      await dropIndexIfExists(chCol, 'subject_1_name_1'); // was unique; now two chapters may share a name (different content)
      const smById = new Map((await SubjectMapping.find({ _id: { $in: [...new Set(legacyChapters.map((c) => String(c.subject)))] } }).select('subject').lean()).map((m) => [String(m._id), m]));
      for (const c of legacyChapters) {
        const sm = smById.get(String(c.subject));
        await ChapterMapping.updateOne({ subjectMapping: sm._id, chapter: c._id }, { $setOnInsert: { order: c.order || 0, isActive: c.isActive !== false } }, { upsert: true });
        await chCol.updateOne({ _id: c._id }, { $set: { subject: sm.subject, isActive: true }, $unset: { order: '' } });
      }
    }

    // --- 4) questions: subject combination -> master subject; board/standard/medium are no longer stored
    const qSubs = await qCol.distinct('subject', { subject: { $in: smIds } });
    for (const id of qSubs) {
      const sm = await SubjectMapping.findById(id).select('subject').lean();
      await qCol.updateMany({ subject: id }, { $set: { subject: sm.subject } });
    }
  }
  await qCol.updateMany({ $or: [{ board: { $exists: true } }, { standard: { $exists: true } }, { medium: { $exists: true } }] }, { $unset: { board: '', standard: '', medium: '' } });
  await subCol.updateMany({ _legacyBoard: { $exists: true } }, { $unset: { _legacyBoard: '' } });
}

async function ensureDefaults() {
  await ensureDefaultMediums();
  await migrateToMasterMappings();
  // master indexes are created only after the upgrade (autoIndex is off on these models)
  await Standard.syncIndexes();
  await Subject.syncIndexes();
  await Chapter.syncIndexes();
  await Promise.all([BoardMedium.syncIndexes(), StandardMapping.syncIndexes(), SubjectMapping.syncIndexes(), ChapterMapping.syncIndexes()]);
  const Question = require('../../models/Question');
  await Question.syncIndexes(); // board / standard / medium indexes removed
}

/** Links every active medium to a board (used by the seed script for the default board) */
async function linkAllMediums(boardId) {
  const mediums = await Medium.find({ isActive: true }).select('_id');
  for (const m of mediums) await BoardMedium.updateOne({ board: boardId, medium: m._id }, { $setOnInsert: { isActive: true } }, { upsert: true });
}

module.exports = { ensureDefaults, linkAllMediums, DEFAULT_MEDIUMS };
