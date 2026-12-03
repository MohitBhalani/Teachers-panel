const mongoose = require('mongoose');

// Medium = teaching language (Gujarati / Hindi / English are created automatically).
// A Subject belongs to exactly one medium (so Std 10 Maths in Gujarati and in English are separate subjects).
const mediumSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    order: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Medium', mediumSchema);
