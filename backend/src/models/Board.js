const mongoose = require('mongoose');

// Boards are independent of each other (GSEB, CBSE, ...). Each board has its own standards.
const boardSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Board', boardSchema);
