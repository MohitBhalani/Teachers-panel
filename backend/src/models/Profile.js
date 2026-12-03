const mongoose = require('mongoose');

/**
 * Test aapnar "profile". Result / history aa profile-wise save thase (M6).
 *  - CHILD account  -> ek SELF profile
 *  - PARENT account -> multiple CHILD profiles
 */
const profileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'AppUser', required: true, index: true },
    kind: { type: String, enum: ['SELF', 'CHILD'], required: true },
    name: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true }, // delete = soft (history jalvay)
  },
  { timestamps: true }
);

module.exports = mongoose.model('Profile', profileSchema);
