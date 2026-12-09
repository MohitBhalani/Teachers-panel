// Panel: subscription plans = the yearly price of each subject (needs plans.view / plans.manage)
const router = require('express').Router();
const Joi = require('joi');
const validate = require('../../middlewares/validate');
const { protect, requirePermission } = require('../../middlewares/auth');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const Plan = require('../../models/Plan');
const Order = require('../../models/Order');
const SubjectMapping = require('../../models/SubjectMapping');
const StandardMapping = require('../../models/StandardMapping');
const { SM_POPULATE } = require('../selection/selection.service');
const pricing = require('./pricing.service');

const objectId = Joi.string().hex().length(24);
const idSchema = Joi.object({ id: objectId.required() });
const price = Joi.number().min(1).max(1000000).precision(2).strict(false);

const createSchema = Joi.object({
  subject: objectId.required(),
  yearlyPrice: price.required(), // rupees, full year
  description: Joi.string().trim().allow('').max(500),
  isActive: Joi.boolean(),
});
const updateSchema = Joi.object({
  yearlyPrice: price,
  description: Joi.string().trim().allow('').max(500),
  isActive: Joi.boolean(),
}).min(1); // the subject of a plan can not be changed
const bulkSchema = Joi.object({
  board: objectId.required(),
  standard: objectId.required(),
  medium: objectId, // omit = every medium of the standard
  yearlyPrice: price.required(),
  overwrite: Joi.boolean().default(false), // true = also change the price of subjects that already have a plan
});
const listSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(200).default(50),
  board: objectId,
  standard: objectId,
  medium: objectId,
  subject: objectId,
  isActive: Joi.boolean(),
});

const toPaise = (rupees) => Math.round(rupees * 100);

// plan.subject = subject combination (board + medium + standard + master subject)
const POPULATE = { path: 'subject', select: 'name board medium standard subject isActive', populate: SM_POPULATE };

const view = (p, withSchedule = false) => {
  const s = p.subject && p.subject.name ? p.subject : null;
  return {
    _id: p._id,
    legacy: !!p.legacy || !s,
    subject: s ? { _id: s._id, name: s.name, isActive: s.isActive } : null,
    standard: s?.standard ? { _id: s.standard._id, name: s.standard.name } : null,
    board: s?.board ? { _id: s.board._id, name: s.board.name } : null,
    medium: s?.medium ? { _id: s.medium._id, name: s.medium.name } : null,
    description: p.description,
    yearlyPrice: p.yearlyPricePaise / 100,
    isActive: p.isActive,
    createdAt: p.createdAt,
    ...(withSchedule ? { schedule: pricing.schedule(p.yearlyPricePaise) } : {}), // price by purchase month
  };
};

const load = (id) => Plan.findById(id).populate(POPULATE);

router.use(protect);

router.get('/', requirePermission('plans.view'), validate(listSchema, 'query'), asyncHandler(async (req, res) => {
  const { page, limit, board, standard, medium, subject, isActive } = req.query;
  const filter = {};
  if (isActive !== undefined) filter.isActive = isActive;

  // filter by the subject combination's place in the hierarchy
  const sf = {};
  if (subject) sf._id = subject;
  if (board) sf.board = board;
  if (medium) sf.medium = medium;
  if (standard) sf.standard = standard;
  if (Object.keys(sf).length) filter.subject = { $in: await SubjectMapping.distinct('_id', sf) };

  const [docs, total] = await Promise.all([
    Plan.find(filter).populate(POPULATE).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Plan.countDocuments(filter),
  ]);
  return ok(res, { items: docs.map((p) => view(p)), total, page, limit });
}));

router.get('/:id', requirePermission('plans.view'), validate(idSchema, 'params'), asyncHandler(async (req, res) => {
  const p = await load(req.params.id);
  if (!p) throw new ApiError(404, 'Plan not found');
  return ok(res, view(p, true));
}));

router.post('/', requirePermission('plans.manage'), validate(createSchema), asyncHandler(async (req, res) => {
  const { subject, yearlyPrice, ...rest } = req.body;
  if (!(await SubjectMapping.exists({ _id: subject }))) throw new ApiError(400, 'Subject not found');
  if (await Plan.exists({ subject })) throw new ApiError(409, 'This subject already has a plan. Edit it instead');
  const p = await Plan.create({ ...rest, subject, yearlyPricePaise: toPaise(yearlyPrice) });
  return ok(res, view(await load(p._id), true), 'Plan created', 201);
}));

// Same price for every subject of a board + standard (optionally only one medium) in one go
router.post('/bulk', requirePermission('plans.manage'), validate(bulkSchema), asyncHandler(async (req, res) => {
  const { board, standard, medium, yearlyPrice, overwrite } = req.body;
  if (!(await StandardMapping.exists({ board, standard, ...(medium ? { medium } : {}) }))) throw new ApiError(400, 'This standard is not linked to this board' + (medium ? ' and medium' : ''));
  const subjects = await SubjectMapping.find({ board, standard, ...(medium ? { medium } : {}), isActive: true }).select('_id').lean();
  if (!subjects.length) throw new ApiError(400, 'This standard has no active subjects (in this medium)');

  const paise = toPaise(yearlyPrice);
  let created = 0, updated = 0, skipped = 0;
  for (const s of subjects) {
    const existing = await Plan.findOne({ subject: s._id });
    if (!existing) { await Plan.create({ subject: s._id, yearlyPricePaise: paise }); created += 1; }
    else if (overwrite) { existing.yearlyPricePaise = paise; await existing.save(); updated += 1; } // only affects new orders
    else skipped += 1;
  }
  return ok(res, { total: subjects.length, created, updated, skipped }, `${created} plan(s) created, ${updated} updated, ${skipped} skipped`, 201);
}));

router.put('/:id', requirePermission('plans.manage'), validate(idSchema, 'params'), validate(updateSchema), asyncHandler(async (req, res) => {
  const p = await Plan.findById(req.params.id);
  if (!p) throw new ApiError(404, 'Plan not found');
  const { yearlyPrice, ...rest } = req.body;
  if (rest.isActive === true && !p.subject) throw new ApiError(400, 'An old plan that is not linked to a subject cannot be activated');
  p.set(rest);
  if (yearlyPrice !== undefined) p.yearlyPricePaise = toPaise(yearlyPrice); // only affects NEW orders
  await p.save();
  return ok(res, view(await load(p._id), true), 'Plan updated');
}));

router.delete('/:id', requirePermission('plans.manage'), validate(idSchema, 'params'), asyncHandler(async (req, res) => {
  const p = await Plan.findById(req.params.id);
  if (!p) throw new ApiError(404, 'Plan not found');
  if (await Order.exists({ plan: p._id })) throw new ApiError(409, 'This plan has orders and cannot be deleted. Deactivate it instead');
  await p.deleteOne();
  return ok(res, null, 'Plan deleted');
}));

module.exports = router;
