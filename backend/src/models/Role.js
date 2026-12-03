const mongoose = require('mongoose');
const { KEYS } = require('../modules/permissions/catalog');

// A role is a named set of permissions that can be given to many teachers at once.
const roleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, trim: true, default: '' },
    permissions: { type: [{ type: String, enum: KEYS }], default: [] },
    isSystem: { type: Boolean, default: false }, // default roles can not be deleted or renamed
  },
  { timestamps: true }
);

module.exports = mongoose.model('Role', roleSchema);
