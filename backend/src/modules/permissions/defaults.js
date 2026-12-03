const Role = require('../../models/Role');
const Admin = require('../../models/Admin');
const { DEFAULT_ROLES, overridesFor } = require('./catalog');

// Default roles are created once (an admin's later edits are never overwritten)
async function ensureDefaultRoles() {
  for (const r of DEFAULT_ROLES) {
    await Role.updateOne({ name: r.name }, { $setOnInsert: { ...r, isSystem: true } }, { upsert: true });
  }
}

/**
 * Upgrade of teachers created with the old two-flag permission system (canEditQuestions / canDeleteQuestions).
 * Idempotent: only touches teachers that have no role yet. Their old rights are kept exactly:
 *   old canEdit  not true -> 'questions.edit' is switched OFF for them
 *   old canDelete true    -> 'questions.delete' is switched ON for them
 */
async function migrateTeacherPermissions() {
  const teacherRole = await Role.findOne({ name: 'Teacher' });
  const legacy = await Admin.collection.find({ role: 'TEACHER', $or: [{ roleRef: { $exists: false } }, { roleRef: null }] }).toArray();
  for (const t of legacy) {
    const old = t.permissions || {};
    const want = new Set(teacherRole.permissions);
    if (old.canEditQuestions !== true) want.delete('questions.edit');
    if (old.canDeleteQuestions === true) want.add('questions.delete');
    await Admin.collection.updateOne(
      { _id: t._id },
      { $set: { roleRef: teacherRole._id, permissionOverrides: overridesFor([...want], teacherRole) }, $unset: { permissions: '' } },
    );
  }
}

async function ensurePermissionData() {
  await ensureDefaultRoles();
  await migrateTeacherPermissions();
}

module.exports = { ensurePermissionData, ensureDefaultRoles, migrateTeacherPermissions };
