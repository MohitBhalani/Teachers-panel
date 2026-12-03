/**
 * Panel permissions. A teacher's permissions = permissions of the ROLE assigned to the teacher
 * + the individual toggles the Super Admin changed for that teacher (overrides).
 * Super Admin always has everything.
 *
 * "Question Bank" (viewing questions) and the Dashboard are visible to every teacher.
 * Teachers and Roles management is Super Admin only and can not be given to anyone else.
 */
const PERMISSIONS = [
  { key: 'questions.create', group: 'Question Bank', label: 'Add questions', description: 'Create questions one by one (including image and match questions).' },
  { key: 'questions.import', group: 'Question Bank', label: 'Import questions from Excel', description: 'Download the template and bulk-upload questions.' },
  { key: 'questions.edit', group: 'Question Bank', label: 'Edit questions', description: 'Edit any question.' },
  { key: 'questions.delete', group: 'Question Bank', label: 'Delete questions', description: 'Delete any question.' },

  { key: 'selection.view', group: 'Selection', label: 'See the Selection page', description: 'Shows "Selection" in the sidebar (boards, standards, mediums, subjects, chapters).' },
  { key: 'selection.manage', group: 'Selection', label: 'Manage selection', description: 'Add, edit and delete boards, standards, mediums, subjects and chapters.' },

  { key: 'plans.view', group: 'Subscription plans', label: 'See plans', description: 'Shows "Plans" in the sidebar.' },
  { key: 'plans.manage', group: 'Subscription plans', label: 'Manage plans', description: 'Create, edit and delete subscription plans and prices.' },

  { key: 'orders.view', group: 'Payments', label: 'See orders', description: 'Shows "Orders" in the sidebar, with the payment summary and CSV export.' },
  { key: 'orders.refund', group: 'Payments', label: 'Mark orders as refunded', description: 'Record that a refund was done in Razorpay.' },
  { key: 'transactions.view', group: 'Payments', label: 'See transactions', description: 'Shows "Transactions" in the sidebar (Razorpay payments).' },
];

const KEYS = PERMISSIONS.map((p) => p.key);

// A permission that includes another one (the page must be visible to manage it)
const IMPLIES = {
  'selection.manage': ['selection.view'],
  'plans.manage': ['plans.view'],
  'orders.refund': ['orders.view'],
};

const expand = (keys) => {
  const set = new Set(keys.filter((k) => KEYS.includes(k)));
  for (const k of [...set]) (IMPLIES[k] || []).forEach((i) => set.add(i));
  return set;
};

/** Effective permission keys of a panel user. role = populated Role document (or null) */
function effectivePermissions(admin, role) {
  if (admin.role === 'SUPER_ADMIN') return [...KEYS];
  const set = new Set(role?.permissions || []);
  for (const [k, v] of Object.entries(admin.permissionOverrides || {})) {
    if (!KEYS.includes(k)) continue;
    if (v) set.add(k); else set.delete(k);
  }
  return KEYS.filter((k) => expand([...set]).has(k));
}

/**
 * The Super Admin picks the wanted permission list for a teacher. We store only the DIFFERENCE from the role
 * (so later role changes still reach the teacher for everything that was not customised).
 */
function overridesFor(wantedKeys, role) {
  const want = expand(wantedKeys);
  const base = expand(role?.permissions || []);
  const overrides = {};
  for (const k of KEYS) if (want.has(k) !== base.has(k)) overrides[k] = want.has(k);
  return overrides;
}

const DEFAULT_ROLES = [
  { name: 'Teacher', description: 'Adds and edits questions. Cannot delete.', permissions: ['questions.create', 'questions.import', 'questions.edit'] },
  { name: 'Senior Teacher', description: 'Teacher + can delete questions.', permissions: ['questions.create', 'questions.import', 'questions.edit', 'questions.delete'] },
  {
    name: 'Manager',
    description: 'All question rights + manages selection, sees plans and payments.',
    permissions: ['questions.create', 'questions.import', 'questions.edit', 'questions.delete', 'selection.view', 'selection.manage', 'plans.view', 'orders.view', 'transactions.view'],
  },
];

module.exports = { PERMISSIONS, KEYS, IMPLIES, expand, effectivePermissions, overridesFor, DEFAULT_ROLES };
