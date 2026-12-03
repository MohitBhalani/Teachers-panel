const mongoose = require('mongoose');

// A student app account. One mobile number = one account (PARENT or CHILD).
const appUserSchema = new mongoose.Schema(
  {
    mobile: { type: String, required: true, unique: true, trim: true }, // 10 digits, can never be changed
    role: { type: String, enum: ['PARENT', 'CHILD'], required: true },
    name: { type: String, trim: true, default: null },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date },
    lastActiveAt: { type: Date }, // last time the app was used (sliding 7-day session)
    // Soft delete: the user deleted the account. Nothing is removed - logging in again with the same number restores it.
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AppUser', appUserSchema);
