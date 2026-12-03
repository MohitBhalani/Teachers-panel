const { ApiError, ok, asyncHandler } = require('../../utils/response');

const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Selection masters (Board / Standard / Subject / Chapter) mate generic CRUD.
 * @param Model        Mongoose model
 * @param label        error message mate naam
 * @param parentField  parent ref field (e.g. 'board') ya null
 * @param ParentModel  parent model (existence check mate)
 * @param children     [{ Model, field, label }] - aa children hoy to delete block thase
 * @param populate     list/get ma populate string
 * @param sort         list sort
 * @param onSave       async (doc|null, body, existing) => void  (extra rules, e.g. default board)
 */
module.exports = function crudFactory({ Model, label, parentField, ParentModel, children = [], populate = '', sort = { createdAt: -1 }, beforeSave, beforeDelete, filterFields = [], extraRefs = [] }) {
  const handleDup = (err) => {
    if (err.code === 11000) throw new ApiError(409, `${label} already exists`);
    throw err;
  };

  const find = async (id) => {
    const doc = await Model.findById(id);
    if (!doc) throw new ApiError(404, `${label} not found`);
    return doc;
  };

  return {
    list: asyncHandler(async (req, res) => {
      const { page, limit, search, isActive } = req.query;
      const filter = {};
      if (parentField && req.query[parentField]) filter[parentField] = req.query[parentField];
      filterFields.forEach((k) => { if (req.query[k]) filter[k] = req.query[k]; }); // e.g. subjects?medium=
      if (isActive !== undefined) filter.isActive = isActive;
      if (search) filter.name = new RegExp(escapeRx(search), 'i');

      const q = Model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
      if (populate) q.populate(populate);
      const [items, total] = await Promise.all([q, Model.countDocuments(filter)]);
      return ok(res, { items, total, page, limit });
    }),

    get: asyncHandler(async (req, res) => {
      const q = Model.findById(req.params.id);
      if (populate) q.populate(populate);
      const doc = await q;
      if (!doc) throw new ApiError(404, `${label} not found`);
      return ok(res, doc);
    }),

    create: asyncHandler(async (req, res) => {
      if (parentField && !(await ParentModel.exists({ _id: req.body[parentField] })))
        throw new ApiError(400, 'Parent not found');
      for (const r of extraRefs) {
        if (!(await r.Model.exists({ _id: req.body[r.field] }))) throw new ApiError(400, `${r.label} not found`);
      }
      if (beforeSave) await beforeSave(req.body, null);
      try {
        const doc = await Model.create(req.body);
        return ok(res, doc, `${label} created`, 201);
      } catch (err) {
        handleDup(err);
      }
    }),

    update: asyncHandler(async (req, res) => {
      const doc = await find(req.params.id);
      if (beforeSave) await beforeSave(req.body, doc);
      // parent change allow nathi (hierarchy tuti na jay)
      doc.set(req.body);
      try {
        await doc.save();
      } catch (err) {
        handleDup(err);
      }
      return ok(res, doc, `${label} updated`);
    }),

    remove: asyncHandler(async (req, res) => {
      const doc = await find(req.params.id);
      if (beforeDelete) await beforeDelete(doc);
      for (const c of children) {
        if (await c.Model.exists({ [c.field]: doc._id }))
          throw new ApiError(409, `Delete the ${c.label} under this ${label.toLowerCase()} first`);
      }
      await doc.deleteOne();
      return ok(res, null, `${label} deleted`);
    }),
  };
};
