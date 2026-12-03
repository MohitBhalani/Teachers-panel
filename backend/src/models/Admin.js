const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

// Super Admin + Teacher live in this one collection (told apart by `role`)
const adminSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true, select: false },
    role: { type: String, enum: ['SUPER_ADMIN', 'TEACHER'], default: 'TEACHER' },
    // Teachers: the permission Role they belong to + the individual toggles that differ from that role
    roleRef: { type: mongoose.Schema.Types.ObjectId, ref: 'Role', default: null },
    permissionOverrides: { type: mongoose.Schema.Types.Mixed, default: {} }, // { 'questions.delete': true, 'questions.edit': false }
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, minimize: false }
);

adminSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.password;
    delete ret.__v;
    return ret;
  },
});

adminSchema.pre('save', async function () {
  if (this.isModified('password')) this.password = await bcrypt.hash(this.password, 10);
});

adminSchema.methods.comparePassword = function (plain) {
  return bcrypt.compare(plain, this.password);
};

module.exports = mongoose.model('Admin', adminSchema);
