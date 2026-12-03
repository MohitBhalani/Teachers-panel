require('dotenv').config();
const mongoose = require('mongoose');
const Board = require('../models/Board');
const { ensureDefaults } = require('../modules/selection/defaults');

// Default board: GSEB (Gujarat Board)
(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  await ensureDefaults();
  console.log('Default mediums ready: Gujarati, Hindi, English');
  const existing = await Board.findOne({ name: 'GSEB' });
  if (existing) {
    console.log('GSEB board already exists');
  } else {
    await Board.updateMany({}, { isDefault: false });
    await Board.create({ name: 'GSEB', isDefault: true });
    console.log('Default board created: GSEB');
  }
  // Plans are created in the panel (price per subject) - there is no default plan
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
