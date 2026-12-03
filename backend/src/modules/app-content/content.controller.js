const Board = require('../../models/Board');
const Medium = require('../../models/Medium');
const Standard = require('../../models/Standard');
const Subject = require('../../models/Subject');
const Chapter = require('../../models/Chapter');
const Question = require('../../models/Question');
const { ok, asyncHandler } = require('../../utils/response');

// Active questions: group-wise count + total marks
async function questionStats(field, ids) {
  if (!ids.length) return new Map();
  const rows = await Question.aggregate([
    { $match: { [field]: { $in: ids }, isActive: true } },
    { $group: { _id: `$${field}`, count: { $sum: 1 }, marks: { $sum: '$marks' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

async function resolveBoardId(boardId) {
  if (boardId) return boardId;
  const def = await Board.findOne({ isActive: true, isDefault: true });
  return def ? def._id : null;
}

// Default board = Gujarat (GSEB) - app ma pehla thi select
exports.boards = asyncHandler(async (req, res) => {
  const items = await Board.find({ isActive: true }).sort({ isDefault: -1, name: 1 });
  return ok(res, items.map((b) => ({ id: b._id, name: b.name, isDefault: b.isDefault })));
});

// Mediums (Gujarati / Hindi / English ...). subjectCount = active subjects of this board in that medium
// (the app can grey out a medium with 0 subjects).
exports.mediums = asyncHandler(async (req, res) => {
  const boardId = await resolveBoardId(req.query.board);
  const mediums = await Medium.find({ isActive: true }).sort({ order: 1, name: 1 });
  const counts = new Map();
  if (boardId) {
    const stds = await Standard.find({ board: boardId, isActive: true }).select('_id').lean();
    const rows = await Subject.aggregate([
      { $match: { standard: { $in: stds.map((s) => s._id) }, isActive: true } },
      { $group: { _id: '$medium', n: { $sum: 1 } } },
    ]);
    rows.forEach((r) => counts.set(String(r._id), r.n));
  }
  return ok(res, mediums.map((m) => ({ id: m._id, name: m.name, subjectCount: counts.get(String(m._id)) || 0 })));
});

// Standards of a board. If medium is given, only standards that have at least one active subject in that medium.
exports.standards = asyncHandler(async (req, res) => {
  const boardId = await resolveBoardId(req.query.board);
  if (!boardId) return ok(res, []);
  let items = await Standard.find({ board: boardId, isActive: true }).sort({ name: 1 });
  if (req.query.medium) {
    const ids = await Subject.distinct('standard', { standard: { $in: items.map((s) => s._id) }, medium: req.query.medium, isActive: true });
    const withSubjects = new Set(ids.map(String));
    items = items.filter((s) => withSubjects.has(String(s._id)));
  }
  return ok(res, items.map((s) => ({ id: s._id, name: s.name })));
});

// Subjects + marks options. available=false hoy to aa marks no paper banavva mate questions purta nathi.
exports.subjects = asyncHandler(async (req, res) => {
  const filter = { standard: req.query.standard, isActive: true };
  if (req.query.medium) filter.medium = req.query.medium;
  const items = await Subject.find(filter).populate('medium', 'name').sort({ name: 1 });

  // Fakt ACTIVE chapters na active questions ganvana (inactive chapter app ma dekhatu nathi)
  const chapters = await Chapter.find({ subject: { $in: items.map((s) => s._id) }, isActive: true }).select('_id subject').lean();
  const subjectOf = new Map(chapters.map((c) => [String(c._id), String(c.subject)]));
  const rows = chapters.length
    ? await Question.aggregate([
        { $match: { chapter: { $in: chapters.map((c) => c._id) }, isActive: true } },
        { $group: { _id: '$chapter', count: { $sum: 1 }, marks: { $sum: '$marks' } } },
      ])
    : [];
  const stats = new Map();
  for (const r of rows) {
    const sId = subjectOf.get(String(r._id));
    const cur = stats.get(sId) || { count: 0, marks: 0 };
    stats.set(sId, { count: cur.count + r.count, marks: cur.marks + r.marks });
  }
  return ok(
    res,
    items.map((s) => {
      const st = stats.get(String(s._id)) || { count: 0, marks: 0 };
      return {
        id: s._id,
        name: s.name,
        medium: s.medium ? { id: s.medium._id, name: s.medium.name } : null,
        questionCount: st.count,
        availableMarks: st.marks,
        marksOptions: s.marksOptions.map((m) => ({ marks: m, available: st.marks >= m })),
      };
    })
  );
});

exports.chapters = asyncHandler(async (req, res) => {
  const items = await Chapter.find({ subject: req.query.subject, isActive: true }).sort({ order: 1, createdAt: 1 });
  const stats = await questionStats('chapter', items.map((c) => c._id));
  return ok(
    res,
    items.map((c) => {
      const st = stats.get(String(c._id)) || { count: 0, marks: 0 };
      return { id: c._id, name: c.name, questionCount: st.count, availableMarks: st.marks };
    })
  );
});
