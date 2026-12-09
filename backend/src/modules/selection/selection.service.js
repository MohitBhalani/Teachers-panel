const Board = require('../../models/Board');
const Medium = require('../../models/Medium');
const Standard = require('../../models/Standard');
const Subject = require('../../models/Subject');
const Chapter = require('../../models/Chapter');
const BoardMedium = require('../../models/BoardMedium');
const StandardMapping = require('../../models/StandardMapping');
const SubjectMapping = require('../../models/SubjectMapping');
const ChapterMapping = require('../../models/ChapterMapping');

/**
 * Selection = MASTER records + MAPPING records.
 *
 *   Masters : Board, Medium, Standard, Subject, Chapter  (each name exists once; chapters per master subject)
 *   Mappings: BoardMedium      Board -> Medium
 *             StandardMapping  Board + Medium -> Standard
 *             SubjectMapping   Board + Medium + Standard -> Subject   (= the "subject" used by the app, plans, tests)
 *             ChapterMapping   SubjectMapping -> Chapter
 *
 * Something is visible in the app only when the master AND every link on the way are active.
 */

const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cleanName = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');
// case-insensitive exact name match (duplicate prevention: "maths" = "Maths")
const nameRx = (name) => new RegExp(`^${escapeRx(cleanName(name))}$`, 'i');
const idOf = (v) => (v && v._id ? v._id : v);
const key = (...parts) => parts.map((p) => String(idOf(p))).join('|');

const SM_POPULATE = [
  { path: 'board', select: 'name isActive isDefault' },
  { path: 'medium', select: 'name isActive order' },
  { path: 'standard', select: 'name isActive order' },
  { path: 'subject', select: 'name isActive' },
];

/** Active link sets for the given boards: "board|medium" and "board|medium|standard" */
async function activeLinkSets(boardIds) {
  const filter = { isActive: true, ...(boardIds ? { board: { $in: boardIds } } : {}) };
  const [bms, sms] = await Promise.all([
    BoardMedium.find(filter).select('board medium').lean(),
    StandardMapping.find(filter).select('board medium standard').lean(),
  ]);
  return {
    boardMedium: new Set(bms.map((x) => key(x.board, x.medium))),
    standardLink: new Set(sms.map((x) => key(x.board, x.medium, x.standard))),
  };
}

const mastersActive = (sm) => ['board', 'medium', 'standard', 'subject'].every((k) => sm[k] && sm[k].isActive !== false);

/**
 * Subject combinations (populated) matching `filter` where the combination, its masters and its parent links are all active.
 */
async function usableSubjectMappings(filter = {}) {
  const sms = await SubjectMapping.find({ ...filter, isActive: true }).populate(SM_POPULATE);
  if (!sms.length) return [];
  const sets = await activeLinkSets([...new Set(sms.map((s) => String(idOf(s.board))))]);
  return sms.filter((s) => mastersActive(s)
    && sets.boardMedium.has(key(s.board, s.medium))
    && sets.standardLink.has(key(s.board, s.medium, s.standard)));
}

/** One subject combination by id (populated) if it is usable, else null */
async function usableSubjectMapping(id) {
  const [sm] = await usableSubjectMappings({ _id: id });
  return sm || null;
}

/** Active chapters of a subject combination, in the combination's order: [{ chapter, order, mappingId }] */
async function usableChapters(subjectMappingIds) {
  const ids = Array.isArray(subjectMappingIds) ? subjectMappingIds : [subjectMappingIds];
  const links = await ChapterMapping.find({ subjectMapping: { $in: ids }, isActive: true })
    .populate('chapter', 'name isActive subject')
    .sort({ order: 1, createdAt: 1 });
  return links.filter((l) => l.chapter && l.chapter.isActive !== false);
}

/** Snapshot names of a populated subject combination (orders, subscriptions, test attempts) */
const namesOf = (sm) => ({
  boardName: sm.board?.name,
  mediumName: sm.medium?.name,
  standardName: sm.standard?.name,
  subjectName: sm.name || sm.subject?.name,
});

/**
 * Chapter ids reachable from a Board/Medium/Standard/Subject-combination filter (panel question filters).
 * Returns null when no filter was given (= no restriction).
 */
async function chapterIdsFor({ board, medium, standard, subject }) {
  const f = {};
  if (board) f.board = board;
  if (medium) f.medium = medium;
  if (standard) f.standard = standard;
  if (subject) f._id = subject; // subject = SubjectMapping id
  if (!Object.keys(f).length) return null;
  const smIds = await SubjectMapping.distinct('_id', f);
  if (!smIds.length) return [];
  return ChapterMapping.distinct('chapter', { subjectMapping: { $in: smIds } });
}

module.exports = {
  Board, Medium, Standard, Subject, Chapter, BoardMedium, StandardMapping, SubjectMapping, ChapterMapping,
  SM_POPULATE, escapeRx, cleanName, nameRx, idOf, key,
  activeLinkSets, usableSubjectMappings, usableSubjectMapping, usableChapters, namesOf, chapterIdsFor,
};
