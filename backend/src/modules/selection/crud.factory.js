const { ApiError, ok, asyncHandler } = require('../../utils/response');
const { escapeRx, cleanName, nameRx } = require('./selection.service');

/**
 * CRUD for one MASTER table (Board / Medium / Standard / Subject / Chapter).
 *  - names are unique case-insensitively (inside `scopeField` when given, e.g. chapters per subject)
 *  - allowDuplicateFlag: the body may send { allowDuplicate: true } to create a second record with the same name
 *    (chapters only: same name but different content)
 *  - link: { Model, field } - the mapping table; every list item gets `linkCount` (how many combinations use it)
 *  - inUse: [{ test: async (doc) => boolean, message }] - delete is blocked while any test is true
 *  - beforeSave(body, existing) / afterSave(doc, before) / beforeDelete(doc)
 *  - linker: () => mapping controller. Create may then send `links: [{ ...parents }]` (+ link fields such as
 *    marksOptions) to create the record and link it to many places in one step. Every place is checked first:
 *    when one is not valid, nothing is created.
 */
module.exports = function masterCrud({
  Model, label, sort = { name: 1 }, populate = '', filterFields = [], scopeField = null,
  allowDuplicateFlag = false, link = null, inUse = [], refs = [], beforeSave, afterSave, beforeDelete, linker = null, linkFields = [],
}) {
  const find = async (id) => {
    const doc = await Model.findById(id);
    if (!doc) throw new ApiError(404, `${label} not found`);
    return doc;
  };

  const handleDup = (err) => {
    if (err.code === 11000) throw new ApiError(409, `${label} already exists`);
    throw err;
  };

  // Duplicate check (case-insensitive). Returns the duplicates found.
  const duplicates = async (name, scope, excludeId) => {
    const f = { name: nameRx(name) };
    if (scopeField) f[scopeField] = scope;
    if (excludeId) f._id = { $ne: excludeId };
    return Model.find(f).select('name isActive').limit(20).lean();
  };

  const assertUnique = async (body, existing) => {
    const scopeChanged = scopeField && body[scopeField] !== undefined;
    if (body.name === undefined && !scopeChanged) return;
    const scope = scopeField ? (body[scopeField] ?? existing?.[scopeField]) : null;
    const dups = await duplicates(body.name ?? existing.name, scope, existing?._id);
    if (!dups.length) return;
    if (allowDuplicateFlag && body.allowDuplicate) return;
    throw new ApiError(409, allowDuplicateFlag
      ? `A ${label.toLowerCase()} named "${dups[0].name}" already exists. Link the existing one, or confirm that this one has different content`
      : `${label} "${dups[0].name}" already exists. Select the existing record instead of creating it again`,
    { duplicate: true, existing: dups });
  };

  const withLinkCounts = async (docs) => {
    const items = docs.map((d) => (d.toJSON ? d.toJSON() : d));
    if (!link || !items.length) return items;
    const rows = await link.Model.aggregate([
      { $match: { [link.field]: { $in: items.map((i) => i._id) } } },
      { $group: { _id: `$${link.field}`, n: { $sum: 1 } } },
    ]);
    const counts = new Map(rows.map((r) => [String(r._id), r.n]));
    return items.map((i) => ({ ...i, linkCount: counts.get(String(i._id)) || 0 }));
  };

  return {
    list: asyncHandler(async (req, res) => {
      const { page, limit, search, isActive } = req.query;
      const filter = {};
      filterFields.forEach((k) => { if (req.query[k]) filter[k] = req.query[k]; });
      if (isActive !== undefined) filter.isActive = isActive;
      if (search) filter.name = new RegExp(escapeRx(search.trim()), 'i');
      if (req.query.exclude?.length) filter._id = { $nin: req.query.exclude }; // e.g. hide already linked records

      const q = Model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
      if (populate) q.populate(populate);
      const [docs, total] = await Promise.all([q, Model.countDocuments(filter)]);
      return ok(res, { items: await withLinkCounts(docs), total, page, limit });
    }),

    get: asyncHandler(async (req, res) => {
      const q = Model.findById(req.params.id);
      if (populate) q.populate(populate);
      const doc = await q;
      if (!doc) throw new ApiError(404, `${label} not found`);
      return ok(res, (await withLinkCounts([doc]))[0]);
    }),

    create: asyncHandler(async (req, res) => {
      const body = { ...req.body, name: cleanName(req.body.name) };
      const links = body.links || [];
      const linkBody = Object.fromEntries(linkFields.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
      delete body.links;
      linkFields.forEach((k) => delete body[k]);
      for (const r of refs) {
        if (!(await r.Model.exists({ _id: body[r.field] }))) throw new ApiError(400, `${r.label} not found`);
      }
      await assertUnique(body, null);
      if (beforeSave) await beforeSave(body, null);
      delete body.allowDuplicate;
      // check every place before anything is saved
      if (links.length) await linker().prepare(links, [new Model(body)], linkBody);
      let doc;
      try {
        doc = await Model.create(body);
      } catch (err) {
        return handleDup(err);
      }
      if (afterSave) await afterSave(doc, null);
      if (!links.length) return ok(res, doc, `${label} created`, 201);
      const { created } = await linker().linkAll(links, [doc], linkBody);
      return ok(res, { ...doc.toJSON(), linked: created.length }, `${label} created and linked to ${created.length} place(s)`, 201);
    }),

    update: asyncHandler(async (req, res) => {
      const doc = await find(req.params.id);
      const body = { ...req.body };
      if (body.name !== undefined) body.name = cleanName(body.name);
      await assertUnique(body, doc);
      if (beforeSave) await beforeSave(body, doc);
      delete body.allowDuplicate;
      const before = doc.toObject();
      doc.set(body);
      try {
        await doc.save();
      } catch (err) {
        handleDup(err);
      }
      if (afterSave) await afterSave(doc, before);
      return ok(res, doc, `${label} updated`);
    }),

    remove: asyncHandler(async (req, res) => {
      const doc = await find(req.params.id);
      if (beforeDelete) await beforeDelete(doc);
      for (const u of inUse) {
        if (await u.test(doc)) throw new ApiError(409, u.message);
      }
      await doc.deleteOne();
      return ok(res, null, `${label} deleted`);
    }),
  };
};
