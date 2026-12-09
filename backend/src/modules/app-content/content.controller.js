const Board = require('../../models/Board');
const Question = require('../../models/Question');
const { ok, asyncHandler } = require('../../utils/response');
const {
  BoardMedium, StandardMapping, SubjectMapping, activeLinkSets, usableSubjectMappings, usableChapters, key,
} = require('../selection/selection.service');

/**
 * App selection: Board -> Medium -> Standard -> Subject -> Chapter.
 * Only linked records are returned, and only when the record AND every link on the way are active.
 * The subject id returned here is the subject COMBINATION id (board + medium + standard + subject) - use it for
 * chapters, tests, plans and subscriptions.
 */

const naturalCompare = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
const byOrderName = (a, b) => (a.order || 0) - (b.order || 0) || naturalCompare(a.name, b.name);

// Active questions per chapter: count + total marks
async function chapterStats(chapterIds) {
  if (!chapterIds.length) return new Map();
  const rows = await Question.aggregate([
    { $match: { chapter: { $in: chapterIds }, isActive: true } },
    { $group: { _id: '$chapter', count: { $sum: 1 }, marks: { $sum: '$marks' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

async function resolveBoardId(boardId) {
  if (boardId) return boardId;
  const def = await Board.findOne({ isActive: true, isDefault: true });
  return def ? def._id : null;
}

// Default board = Gujarat (GSEB) - pre-selected in the app
exports.boards = asyncHandler(async (req, res) => {
  const items = await Board.find({ isActive: true }).sort({ isDefault: -1, name: 1 });
  return ok(res, items.map((b) => ({ id: b._id, name: b.name, isDefault: b.isDefault })));
});

// Mediums linked to the board. subjectCount = active subjects of this board in that medium (0 -> grey it out)
exports.mediums = asyncHandler(async (req, res) => {
  const boardId = await resolveBoardId(req.query.board);
  if (!boardId) return ok(res, []);
  const links = await BoardMedium.find({ board: boardId, isActive: true }).populate('medium');
  const mediums = links.map((l) => l.medium).filter((m) => m && m.isActive).sort(byOrderName);
  const counts = new Map();
  (await usableSubjectMappings({ board: boardId })).forEach((s) => counts.set(String(s.medium._id), (counts.get(String(s.medium._id)) || 0) + 1));
  return ok(res, mediums.map((m) => ({ id: m._id, name: m.name, subjectCount: counts.get(String(m._id)) || 0 })));
});

// Standards linked to the board (+ medium). With a medium: only standards that have at least one active subject in it.
exports.standards = asyncHandler(async (req, res) => {
  const boardId = await resolveBoardId(req.query.board);
  if (!boardId) return ok(res, []);
  const { medium } = req.query;
  const links = await StandardMapping.find({ board: boardId, isActive: true, ...(medium ? { medium } : {}) }).populate('standard');
  const sets = await activeLinkSets([boardId]);
  let withSubjects = null;
  if (medium) withSubjects = new Set((await usableSubjectMappings({ board: boardId, medium })).map((s) => String(s.standard._id)));
  const seen = new Map();
  for (const l of links) {
    if (!l.standard || !l.standard.isActive || !sets.boardMedium.has(key(l.board, l.medium))) continue;
    if (withSubjects && !withSubjects.has(String(l.standard._id))) continue;
    seen.set(String(l.standard._id), l.standard);
  }
  return ok(res, [...seen.values()].sort(byOrderName).map((s) => ({ id: s._id, name: s.name })));
});

// Subjects (combinations) + marks options. available=false -> not enough questions for a paper of these marks.
exports.subjects = asyncHandler(async (req, res) => {
  const boardId = await resolveBoardId(req.query.board);
  if (!boardId) return ok(res, []);
  const items = (await usableSubjectMappings({ board: boardId, standard: req.query.standard, ...(req.query.medium ? { medium: req.query.medium } : {}) }))
    .sort((a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.medium.name, b.medium.name));

  // only ACTIVE chapters (and links) count
  const links = await usableChapters(items.map((s) => s._id));
  const stats = await chapterStats(links.map((l) => l.chapter._id));
  const totals = new Map();
  for (const l of links) {
    const st = stats.get(String(l.chapter._id));
    if (!st) continue;
    const cur = totals.get(String(l.subjectMapping)) || { count: 0, marks: 0 };
    totals.set(String(l.subjectMapping), { count: cur.count + st.count, marks: cur.marks + st.marks });
  }
  return ok(res, items.map((s) => {
    const st = totals.get(String(s._id)) || { count: 0, marks: 0 };
    return {
      id: s._id,
      name: s.name,
      subjectMasterId: s.subject._id,
      medium: { id: s.medium._id, name: s.medium.name },
      standard: { id: s.standard._id, name: s.standard.name },
      questionCount: st.count,
      availableMarks: st.marks,
      marksOptions: s.marksOptions.map((m) => ({ marks: m, available: st.marks >= m })),
    };
  }));
});

// Chapters of a subject combination, in its own order
exports.chapters = asyncHandler(async (req, res) => {
  const sm = await SubjectMapping.exists({ _id: req.query.subject });
  if (!sm) return ok(res, []);
  const links = await usableChapters(req.query.subject);
  const stats = await chapterStats(links.map((l) => l.chapter._id));
  return ok(res, links.map((l) => {
    const st = stats.get(String(l.chapter._id)) || { count: 0, marks: 0 };
    return { id: l.chapter._id, name: l.chapter.name, questionCount: st.count, availableMarks: st.marks };
  }));
});
