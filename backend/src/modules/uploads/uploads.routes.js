const router = require('express').Router();
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { protect, requireAnyPermission } = require('../../middlewares/auth');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const { storage: cfg } = require('../../config');
const storage = require('./storage.service');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: cfg.maxBytes, files: 1 },
});

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many uploads. Please try again later' },
});

// Question image upload (needs the permission to add or edit questions). Send the returned url + publicId when saving the question.
router.post(
  '/question-image',
  protect,
  requireAnyPermission('questions.create', 'questions.edit'),
  limiter,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'Please select an image file');
    const r = await storage.uploadImage(req.file.buffer);
    return ok(res, r, 'Image uploaded', 201);
  })
);

module.exports = router;
