const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { protect, requirePermission } = require('../../middlewares/auth');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const masterCrud = require('./crud.factory');
const {
  Board, Medium, Standard, Subject, Chapter, BoardMedium, StandardMapping, SubjectMapping, ChapterMapping,
  SM_POPULATE, usableSubjectMappings, activeLinkSets, key,
} = require('./selection.service');
const Question = require('../../models/Question');
const Plan = require('../../models/Plan');
const Order = require('../../models/Order');
const Subscription = require('../../models/Subscription');
const TestAttempt = require('../../models/TestAttempt');

/**
 * Panel selection APIs  (/api/panel/selection)
 *
 *  MASTER records (each name once)      : /boards  /mediums  /standards  /subjects  /chapters
 *  MAPPINGS (Board -> Medium -> Standard -> Subject -> Chapter):
 *     /board-mediums       Board -> Medium
 *     /standard-mappings   Board + Medium -> Standard
 *     /subject-mappings    Board + Medium + Standard -> Subject  (+ marks options)
 *     /chapter-mappings    Subject combination -> Chapter      (+ order)
 *  DROPDOWNS (only linked records, filtered by the parent combination): /options/:level
 *
 * A link can only be created when its parent link exists (strict order). Removing a link never deletes a master.
 * Read = every logged-in panel user; write = 'selection.manage'.
 */

const objectId = Joi.string().hex().length(24);
const name = Joi.string().trim().min(1).max(100);
const idSchema = Joi.object({ id: objectId.required() });
const marks = Joi.array().items(Joi.number().integer().min(1).max(1000)).unique();
const ids = (max = 200) => Joi.array().items(objectId).min(1).max(max).unique();

const listSchema = (extra = {}) =>
  Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(500).default(100),
    search: Joi.string().allow('').max(100),
    isActive: Joi.boolean(),
    exclude: Joi.array().items(objectId).max(500).single(),
    ...extra,
  });

const naturalCompare = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
const byOrderName = (a, b) => (a.order || 0) - (b.order || 0) || naturalCompare(a.name, b.name);

// =====================================================================
// MASTER records
// =====================================================================
const boardCtrl = masterCrud({
  Model: Board,
  label: 'Board',
  sort: { isDefault: -1, name: 1 },
  link: { Model: BoardMedium, field: 'board' },
  inUse: [{ test: (d) => BoardMedium.exists({ board: d._id }), message: 'This board has linked mediums. Remove those links first (or deactivate the board)' }],
  beforeSave: async (body, existing) => {
    if (body.isDefault === false && existing?.isDefault) throw new ApiError(400, 'The default board cannot be unset; make another board the default instead');
    if (body.isDefault) await Board.updateMany({ _id: { $ne: existing?._id } }, { isDefault: false });
  },
  beforeDelete: async (doc) => {
    if (doc.isDefault) throw new ApiError(400, 'The default board cannot be deleted');
  },
});

const mediumCtrl = masterCrud({
  Model: Medium,
  label: 'Medium',
  sort: { order: 1, name: 1 },
  link: { Model: BoardMedium, field: 'medium' },
  linker: () => boardMediumCtrl,
  inUse: [{ test: (d) => BoardMedium.exists({ medium: d._id }), message: 'This medium is linked to boards. Remove those links first (or deactivate it)' }],
});

const standardCtrl = masterCrud({
  Model: Standard,
  label: 'Standard',
  sort: { order: 1, name: 1 },
  link: { Model: StandardMapping, field: 'standard' },
  linker: () => standardMappingCtrl,
  inUse: [{ test: (d) => StandardMapping.exists({ standard: d._id }), message: 'This standard is linked to Board + Medium combinations. Remove those links first (or deactivate it)' }],
});

const subjectCtrl = masterCrud({
  Model: Subject,
  label: 'Subject',
  link: { Model: SubjectMapping, field: 'subject' },
  linker: () => subjectMappingCtrl,
  linkFields: ['marksOptions'],
  inUse: [
    { test: (d) => SubjectMapping.exists({ subject: d._id }), message: 'This subject is linked to Board + Medium + Standard combinations. Remove those links first (or deactivate it)' },
    { test: (d) => Chapter.exists({ subject: d._id }), message: 'This subject has chapters. Delete them first (or deactivate the subject)' },
    { test: (d) => Question.exists({ subject: d._id }), message: 'This subject has questions. It cannot be deleted - deactivate it instead' },
  ],
  // keep the copied name of every combination in sync
  afterSave: async (doc, before) => {
    if (before && before.name !== doc.name) await SubjectMapping.updateMany({ subject: doc._id }, { $set: { name: doc.name } });
  },
});

const chapterCtrl = masterCrud({
  Model: Chapter,
  label: 'Chapter',
  sort: { name: 1, createdAt: 1 },
  populate: { path: 'subject', select: 'name' },
  filterFields: ['subject'],
  scopeField: 'subject',
  allowDuplicateFlag: true,
  refs: [{ field: 'subject', Model: Subject, label: 'Subject' }],
  link: { Model: ChapterMapping, field: 'chapter' },
  linker: () => chapterMappingCtrl,
  // A chapter created under the wrong subject can be moved to another subject while it is not linked anywhere
  beforeSave: async (body, existing) => {
    if (!existing || !body.subject || String(body.subject) === String(existing.subject)) return;
    if (!(await Subject.exists({ _id: body.subject }))) throw new ApiError(400, 'Subject not found');
    if (await ChapterMapping.exists({ chapter: existing._id })) {
      throw new ApiError(409, 'This chapter is linked to subject combinations. Remove those links first, then change its subject');
    }
  },
  // its questions follow the chapter to the new subject
  afterSave: async (doc, before) => {
    if (before && String(before.subject) !== String(doc.subject)) await Question.updateMany({ chapter: doc._id }, { $set: { subject: doc.subject } });
  },
  inUse: [
    { test: (d) => ChapterMapping.exists({ chapter: d._id }), message: 'This chapter is linked to subject combinations. Remove those links first (or deactivate it)' },
    { test: (d) => Question.exists({ chapter: d._id }), message: 'This chapter has questions. Delete them first (or deactivate the chapter)' },
  ],
});

// places to link to: one object per place, e.g. [{ board, medium }, ...]
const place = (fields) => Joi.object(Object.fromEntries(fields.map((k) => [k, objectId.required()])));
const places = (fields) => Joi.array().items(place(fields)).min(1).max(300);

const masterDefs = [
  {
    path: 'boards', ctrl: boardCtrl,
    create: Joi.object({ name: name.required(), isDefault: Joi.boolean(), isActive: Joi.boolean() }),
    update: Joi.object({ name, isDefault: Joi.boolean(), isActive: Joi.boolean() }).min(1),
  },
  {
    path: 'mediums', ctrl: mediumCtrl,
    create: Joi.object({ name: name.required(), order: Joi.number().integer().min(0), isActive: Joi.boolean(), links: places(['board']) }),
    update: Joi.object({ name, order: Joi.number().integer().min(0), isActive: Joi.boolean() }).min(1),
  },
  {
    path: 'standards', ctrl: standardCtrl,
    create: Joi.object({ name: name.required(), order: Joi.number().integer().min(0), isActive: Joi.boolean(), links: places(['board', 'medium']) }),
    update: Joi.object({ name, order: Joi.number().integer().min(0), isActive: Joi.boolean() }).min(1),
  },
  {
    path: 'subjects', ctrl: subjectCtrl,
    create: Joi.object({ name: name.required(), isActive: Joi.boolean(), links: places(['board', 'medium', 'standard']), marksOptions: marks }),
    update: Joi.object({ name, isActive: Joi.boolean() }).min(1),
  },
  {
    path: 'chapters', ctrl: chapterCtrl, listExtra: { subject: objectId },
    create: Joi.object({ name: name.required(), subject: objectId.required(), isActive: Joi.boolean(), allowDuplicate: Joi.boolean(), links: places(['subjectMapping']) }),
    update: Joi.object({ name, subject: objectId, isActive: Joi.boolean(), allowDuplicate: Joi.boolean() }).min(1), // subject: only while the chapter is not linked
  },
];

// =====================================================================
// MAPPINGS
// =====================================================================
const linkLabel = { board: 'Board', medium: 'Medium', standard: 'Standard', subject: 'Subject', chapter: 'Chapter', subjectMapping: 'Subject combination' };
const parentModels = { board: Board, medium: Medium, standard: Standard, subjectMapping: SubjectMapping };

/**
 * One mapping table.
 *   parents   : fields that identify the parent combination (e.g. ['board', 'medium'])
 *   item      : the linked master field (e.g. 'standard'), ItemModel its model; the body sends `items: [ids]`
 *   requireParentLink(body) : throws when the parent link does not exist (strict creation order)
 *   checkItems(items, body) : extra validation of the items
 *   extra(body, item, i)    : extra fields stored on each new link
 *   inUse                   : delete guards
 *   move(doc, target)       : moves the link to another parent combination (fixes a wrong selection); throws when not allowed
 */
function mappingCtrl({ Model, label, parents, item, ItemModel, populate, sortItems, requireParentLink, checkItems, extra, inUse = [], move, moveGuard }) {
  const placeName = async (t) => {
    const names = [];
    for (const p of parents) names.push((await parentModels[p].findById(t[p]).select('name'))?.name);
    return names.filter(Boolean).join(' · ');
  };
  // check every place before anything is saved (strict order, same-subject chapters, ...)
  const prepare = async (targets, items, body) => {
    for (const t of targets) {
      for (const p of parents) {
        if (!(await parentModels[p].exists({ _id: t[p] }))) throw new ApiError(400, `${linkLabel[p]} not found`);
      }
      try {
        if (requireParentLink) await requireParentLink(t);
        if (checkItems) await checkItems(items, { ...body, ...t });
      } catch (err) {
        if (targets.length > 1 && err instanceof ApiError) err.message = `${await placeName(t)}: ${err.message}`;
        throw err;
      }
    }
  };
  const linkAll = async (targets, ordered, body) => {
    const created = [];
    const skipped = [];
    for (const t of targets) {
      const parentFilter = Object.fromEntries(parents.map((p) => [p, t[p]]));
      for (let i = 0; i < ordered.length; i++) {
        const it = ordered[i];
        if (await Model.exists({ ...parentFilter, [item]: it._id })) { skipped.push({ id: it._id, name: it.name, place: parentFilter, reason: 'already linked' }); continue; }
        try {
          created.push(await Model.create({ ...parentFilter, [item]: it._id, isActive: body.isActive ?? true, ...(extra ? await extra({ ...body, ...parentFilter }, it, i) : {}) }));
        } catch (err) {
          if (err.code !== 11000) throw err;
          skipped.push({ id: it._id, name: it.name, place: parentFilter, reason: 'already linked' });
        }
      }
    }
    return { created, skipped };
  };
  return {
    prepare,
    linkAll,
    move: asyncHandler(async (req, res) => {
      const doc = await Model.findById(req.params.id);
      if (!doc) throw new ApiError(404, `${label} not found`);
      if (moveGuard) await moveGuard(doc); // e.g. used by plans / tests -> cannot move at all
      const target = Object.fromEntries(parents.map((p) => [p, req.body[p] ?? String(doc[p])]));
      if (parents.every((p) => String(doc[p]) === String(target[p]))) throw new ApiError(400, 'Choose a different selection to move it to');
      for (const p of parents) {
        if (!(await parentModels[p].exists({ _id: target[p] }))) throw new ApiError(400, `${linkLabel[p]} not found`);
      }
      if (requireParentLink) await requireParentLink(target);
      if (await Model.exists({ ...target, [item]: doc[item], _id: { $ne: doc._id } })) {
        throw new ApiError(409, `This ${linkLabel[item].toLowerCase()} is already linked there`);
      }
      await move(doc, target);
      return ok(res, await Model.findById(doc._id).populate(populate), `${label} moved`);
    }),

    list: asyncHandler(async (req, res) => {
      const { page, limit, isActive, search } = req.query;
      const filter = {};
      [...parents, item].forEach((k) => { if (req.query[k]) filter[k] = req.query[k]; });
      if (isActive !== undefined) filter.isActive = isActive;
      let docs = await Model.find(filter).populate(populate);
      docs = docs.filter((d) => d[item]); // master removed by hand -> hide the broken link
      if (search) {
        const s = search.trim().toLowerCase();
        docs = docs.filter((d) => d[item].name.toLowerCase().includes(s));
      }
      docs.sort(sortItems);
      const total = docs.length;
      return ok(res, { items: docs.slice((page - 1) * limit, page * limit), total, page, limit });
    }),

    // one place (board / medium / ... in the body) or many places (targets: [{ ...parents }])
    create: asyncHandler(async (req, res) => {
      const body = req.body;
      const targets = body.targets?.length ? body.targets : [Object.fromEntries(parents.map((p) => [p, body[p]]))];
      const found = await ItemModel.find({ _id: { $in: body.items } });
      if (found.length !== body.items.length) throw new ApiError(400, `One or more ${linkLabel[item].toLowerCase()}s were not found`);
      await prepare(targets, found, body);
      // keep the order the admin selected
      const ordered = body.items.map((id) => found.find((f) => String(f._id) === String(id)));
      const { created, skipped } = await linkAll(targets, ordered, body);
      if (!created.length) throw new ApiError(409, `Already linked: ${skipped.map((s) => s.name).join(', ')}`, { skipped });
      return ok(res, { created, skipped }, `${created.length} link(s) created${skipped.length ? `, ${skipped.length} already linked` : ''}`, 201);
    }),

    update: asyncHandler(async (req, res) => {
      const doc = await Model.findById(req.params.id);
      if (!doc) throw new ApiError(404, `${label} not found`);
      doc.set(req.body);
      await doc.save();
      return ok(res, await Model.findById(doc._id).populate(populate), `${label} updated`);
    }),

    remove: asyncHandler(async (req, res) => {
      const doc = await Model.findById(req.params.id);
      if (!doc) throw new ApiError(404, `${label} not found`);
      for (const u of inUse) {
        if (await u.test(doc)) throw new ApiError(409, u.message);
      }
      await doc.deleteOne();
      return ok(res, null, `${label} removed (the master record is kept)`);
    }),
  };
}

const boardMediumCtrl = mappingCtrl({
  Model: BoardMedium,
  label: 'Board - Medium link',
  parents: ['board'],
  item: 'medium',
  ItemModel: Medium,
  populate: [{ path: 'board', select: 'name isActive isDefault' }, { path: 'medium', select: 'name isActive order' }],
  sortItems: (a, b) => naturalCompare(a.board.name, b.board.name) || byOrderName(a.medium, b.medium),
  inUse: [{
    test: (d) => StandardMapping.exists({ board: d.board, medium: d.medium }),
    message: 'Standards are linked under this board + medium. Remove those links first (or deactivate this link)',
  }],
});

const standardMappingCtrl = mappingCtrl({
  Model: StandardMapping,
  label: 'Standard link',
  parents: ['board', 'medium'],
  item: 'standard',
  ItemModel: Standard,
  populate: [{ path: 'board', select: 'name isActive' }, { path: 'medium', select: 'name isActive' }, { path: 'standard', select: 'name isActive order' }],
  sortItems: (a, b) => naturalCompare(a.board.name, b.board.name) || naturalCompare(a.medium.name, b.medium.name) || byOrderName(a.standard, b.standard),
  requireParentLink: async (b) => {
    if (!(await BoardMedium.exists({ board: b.board, medium: b.medium }))) throw new ApiError(400, 'Link this medium to the board first (Medium tab)');
  },
  inUse: [{
    test: (d) => SubjectMapping.exists({ board: d.board, medium: d.medium, standard: d.standard }),
    message: 'Subjects are linked under this board + medium + standard. Remove those links first (or deactivate this link)',
  }],
  moveGuard: async (doc) => {
    const subs = await SubjectMapping.find({ board: doc.board, medium: doc.medium, standard: doc.standard }).select('_id');
    if (await usedByPayments(subs.map((x) => x._id))) {
      throw new ApiError(409, 'A subject under this standard has a plan / orders / tests, so it cannot be moved. Deactivate this link and link the standard to the right place instead');
    }
  },
  move: async (doc, to) => {
    const from = { board: doc.board, medium: doc.medium, standard: doc.standard };
    const subs = await SubjectMapping.find(from).select('_id subject');
    if (subs.length && await SubjectMapping.exists({ board: to.board, medium: to.medium, standard: doc.standard, subject: { $in: subs.map((x) => x.subject) } })) {
      throw new ApiError(409, 'Some of its subjects are already linked at the new place');
    }
    await SubjectMapping.updateMany(from, { $set: { board: to.board, medium: to.medium } });
    doc.set({ board: to.board, medium: to.medium });
    await doc.save();
  },
});

const smInUse = [
  { test: (d) => ChapterMapping.exists({ subjectMapping: d._id }), message: 'Chapters are linked to this subject combination. Remove those links first (or deactivate this link)' },
  { test: async (d) => !!(await Plan.exists({ subject: d._id }) || await Order.exists({ subject: d._id }) || await Subscription.exists({ subject: d._id })), message: 'This subject combination has a plan / orders. It cannot be removed - deactivate it instead' },
  { test: (d) => TestAttempt.exists({ subject: d._id }), message: 'Students have taken tests in this subject combination. It cannot be removed - deactivate it instead' },
];

const usedByPayments = async (smIds) => !!(await Plan.exists({ subject: { $in: smIds } }) || await Order.exists({ subject: { $in: smIds } })
  || await Subscription.exists({ subject: { $in: smIds } }) || await TestAttempt.exists({ subject: { $in: smIds } }));

const subjectMappingCtrl = mappingCtrl({
  Model: SubjectMapping,
  label: 'Subject link',
  parents: ['board', 'medium', 'standard'],
  item: 'subject',
  ItemModel: Subject,
  populate: SM_POPULATE,
  sortItems: (a, b) => naturalCompare(a.board.name, b.board.name) || naturalCompare(a.medium.name, b.medium.name)
    || byOrderName(a.standard, b.standard) || naturalCompare(a.subject.name, b.subject.name),
  requireParentLink: async (b) => {
    if (!(await StandardMapping.exists({ board: b.board, medium: b.medium, standard: b.standard }))) {
      throw new ApiError(400, 'Link this standard to the board + medium first (Standard tab)');
    }
  },
  extra: (body, it) => ({ name: it.name, marksOptions: body.marksOptions || [] }),
  inUse: smInUse,
  moveGuard: async (doc) => {
    if (await usedByPayments([doc._id])) {
      throw new ApiError(409, 'This subject combination has a plan / orders / tests, so it cannot be moved. Deactivate it and link the subject to the right place instead');
    }
  },
  move: async (doc, to) => {
    doc.set(to);
    await doc.save();
  },
});

const chapterMappingCtrl = mappingCtrl({
  Model: ChapterMapping,
  label: 'Chapter link',
  parents: ['subjectMapping'],
  item: 'chapter',
  ItemModel: Chapter,
  populate: [
    { path: 'chapter', select: 'name isActive subject' },
    { path: 'subjectMapping', select: 'name board medium standard subject isActive', populate: [{ path: 'board', select: 'name' }, { path: 'medium', select: 'name' }, { path: 'standard', select: 'name order' }] },
  ],
  sortItems: (a, b) => (a.order - b.order) || naturalCompare(a.chapter.name, b.chapter.name),
  checkItems: async (chapters, body) => {
    const sm = await SubjectMapping.findById(body.subjectMapping).select('subject');
    const wrong = chapters.find((c) => String(c.subject) !== String(sm.subject));
    if (wrong) throw new ApiError(400, `Chapter "${wrong.name}" belongs to another subject`);
    // one combination must not show two chapters with the same name
    const linked = await ChapterMapping.find({ subjectMapping: body.subjectMapping }).populate('chapter', 'name');
    const names = new Map(linked.filter((l) => l.chapter).map((l) => [l.chapter.name.toLowerCase(), String(l.chapter._id)]));
    for (const c of chapters) {
      const other = names.get(c.name.toLowerCase());
      if (other && other !== String(c._id)) throw new ApiError(409, `A chapter named "${c.name}" is already linked to this subject combination`);
      names.set(c.name.toLowerCase(), String(c._id));
    }
  },
  move: async (doc, to) => {
    const [chapter, sm] = await Promise.all([Chapter.findById(doc.chapter).select('name subject'), SubjectMapping.findById(to.subjectMapping).select('subject')]);
    if (String(chapter.subject) !== String(sm.subject)) throw new ApiError(400, 'A chapter can only be moved to a combination of the same subject');
    const linked = await ChapterMapping.find({ subjectMapping: to.subjectMapping }).populate('chapter', 'name');
    if (linked.some((l) => l.chapter && l.chapter.name.toLowerCase() === chapter.name.toLowerCase())) {
      throw new ApiError(409, `A chapter named "${chapter.name}" is already linked there`);
    }
    const last = await ChapterMapping.findOne({ subjectMapping: to.subjectMapping }).sort({ order: -1 }).select('order');
    doc.set({ subjectMapping: to.subjectMapping, order: (last?.order || 0) + 1 });
    await doc.save();
  },
  // order: given -> given, +1 for each next chapter; not given -> after the last chapter
  extra: async (body, it, i) => {
    if (body.order !== undefined) return { order: body.order + i };
    const last = await ChapterMapping.findOne({ subjectMapping: body.subjectMapping }).sort({ order: -1 }).select('order');
    return { order: (last?.order || 0) + 1 };
  },
});

const linkUpdate = Joi.object({ isActive: Joi.boolean() }).min(1);
// the parent fields of one place, or `targets` with many places
const placeOrTargets = (fields) => ({
  ...Object.fromEntries(fields.map((k) => [k, objectId.when('targets', { is: Joi.exist(), then: Joi.forbidden(), otherwise: Joi.required() })])),
  targets: places(fields),
});
const mappingDefs = [
  {
    path: 'board-mediums', ctrl: boardMediumCtrl,
    list: { board: objectId, medium: objectId },
    create: Joi.object({ ...placeOrTargets(['board']), items: ids(50).required(), isActive: Joi.boolean() }).rename('mediums', 'items'),
    update: linkUpdate,
  },
  {
    path: 'standard-mappings', ctrl: standardMappingCtrl,
    list: { board: objectId, medium: objectId, standard: objectId },
    create: Joi.object({ ...placeOrTargets(['board', 'medium']), items: ids().required(), isActive: Joi.boolean() }).rename('standards', 'items'),
    update: linkUpdate,
  },
  {
    path: 'subject-mappings', ctrl: subjectMappingCtrl,
    list: { board: objectId, medium: objectId, standard: objectId, subject: objectId },
    create: Joi.object({ ...placeOrTargets(['board', 'medium', 'standard']), items: ids().required(), marksOptions: marks, isActive: Joi.boolean() }).rename('subjects', 'items'),
    update: Joi.object({ marksOptions: marks, isActive: Joi.boolean() }).min(1),
  },
  {
    path: 'chapter-mappings', ctrl: chapterMappingCtrl,
    list: { subjectMapping: objectId, chapter: objectId },
    create: Joi.object({ ...placeOrTargets(['subjectMapping']), items: ids(300).required(), order: Joi.number().integer().min(0), isActive: Joi.boolean() }).rename('chapters', 'items'),
    update: Joi.object({ order: Joi.number().integer().min(0), isActive: Joi.boolean() }).min(1),
  },
];

// =====================================================================
// DROPDOWN options (only linked records of the selected parent combination)
// =====================================================================
const optionsSchema = Joi.object({
  board: objectId, medium: objectId, standard: objectId, subject: objectId, // subject = subject combination id
  isActive: Joi.boolean(), // true = only what the app would show
});

const options = {
  boards: async ({ isActive }) => {
    const items = await Board.find(isActive ? { isActive: true } : {}).sort({ isDefault: -1, name: 1 });
    return items.map((b) => b.toJSON());
  },

  mediums: async ({ board, isActive }) => {
    if (!board) return [];
    const links = await BoardMedium.find({ board, ...(isActive ? { isActive: true } : {}) }).populate('medium');
    return links.filter((l) => l.medium && (!isActive || l.medium.isActive))
      .map((l) => ({ ...l.medium.toJSON(), linkId: l._id, linkActive: l.isActive }))
      .sort(byOrderName);
  },

  standards: async ({ board, medium, isActive }) => {
    if (!board) return [];
    const links = await StandardMapping.find({ board, ...(medium ? { medium } : {}), ...(isActive ? { isActive: true } : {}) }).populate('standard');
    const sets = isActive ? await activeLinkSets([board]) : null;
    const seen = new Map();
    for (const l of links) {
      if (!l.standard || (isActive && (!l.standard.isActive || !sets.boardMedium.has(key(l.board, l.medium))))) continue;
      if (!seen.has(String(l.standard._id))) seen.set(String(l.standard._id), { ...l.standard.toJSON(), linkActive: l.isActive });
    }
    return [...seen.values()].sort(byOrderName);
  },

  subjects: async ({ board, medium, standard, isActive }) => {
    if (!standard) return [];
    const f = { standard, ...(board ? { board } : {}), ...(medium ? { medium } : {}) };
    const sms = isActive ? await usableSubjectMappings(f) : await SubjectMapping.find(f).populate(SM_POPULATE);
    return sms.filter((s) => s.subject)
      .map((s) => ({ _id: s._id, name: s.name, subject: s.subject._id, medium: s.medium ? { _id: s.medium._id, name: s.medium.name } : null, marksOptions: s.marksOptions, isActive: s.isActive && s.subject.isActive }))
      .sort((a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.medium?.name, b.medium?.name));
  },

  chapters: async ({ subject, isActive }) => {
    if (!subject) return [];
    const links = await ChapterMapping.find({ subjectMapping: subject, ...(isActive ? { isActive: true } : {}) }).populate('chapter').sort({ order: 1, createdAt: 1 });
    return links.filter((l) => l.chapter && (!isActive || l.chapter.isActive))
      .map((l) => ({ ...l.chapter.toJSON(), order: l.order, linkId: l._id, linkActive: l.isActive }));
  },
};

// =====================================================================
router.use(protect);

router.get('/options/:level', validate(Joi.object({ level: Joi.string().valid(...Object.keys(options)).required() }), 'params'), validate(optionsSchema, 'query'), asyncHandler(async (req, res) => {
  const items = await options[req.params.level](req.query);
  return ok(res, { items, total: items.length });
}));

const manage = requirePermission('selection.manage');

const moveSchemas = {
  'standard-mappings': Joi.object({ board: objectId, medium: objectId }).min(1),
  'subject-mappings': Joi.object({ board: objectId, medium: objectId, standard: objectId }).min(1),
  'chapter-mappings': Joi.object({ subjectMapping: objectId.required() }),
};

mappingDefs.forEach(({ path, ctrl, list, create, update }) => {
  router.get(`/${path}`, validate(listSchema(list), 'query'), ctrl.list);
  if (moveSchemas[path]) router.put(`/${path}/:id/move`, manage, validate(idSchema, 'params'), validate(moveSchemas[path]), ctrl.move);
  router.post(`/${path}`, manage, validate(create), ctrl.create);
  router.put(`/${path}/:id`, manage, validate(idSchema, 'params'), validate(update), ctrl.update);
  router.delete(`/${path}/:id`, manage, validate(idSchema, 'params'), ctrl.remove);
});

masterDefs.forEach(({ path, ctrl, listExtra, create, update }) => {
  router.get(`/${path}`, validate(listSchema(listExtra), 'query'), ctrl.list);
  router.get(`/${path}/:id`, validate(idSchema, 'params'), ctrl.get);
  router.post(`/${path}`, manage, validate(create), ctrl.create);
  router.put(`/${path}/:id`, manage, validate(idSchema, 'params'), validate(update), ctrl.update);
  router.delete(`/${path}/:id`, manage, validate(idSchema, 'params'), ctrl.remove);
});

module.exports = router;
