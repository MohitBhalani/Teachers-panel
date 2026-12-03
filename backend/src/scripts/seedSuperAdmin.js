require('dotenv').config();
const mongoose = require('mongoose');
const Admin = require('../models/Admin');

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const email = (process.env.SUPER_ADMIN_EMAIL || '').toLowerCase();
  const exists = await Admin.findOne({ email });
  if (exists) {
    console.log('Super admin already exists:', email);
  } else {
    await Admin.create({
      name: process.env.SUPER_ADMIN_NAME || 'Super Admin',
      email,
      password: process.env.SUPER_ADMIN_PASSWORD,
      role: 'SUPER_ADMIN',
    });
    console.log('Super admin created:', email);
  }
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
