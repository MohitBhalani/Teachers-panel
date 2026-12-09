require('dotenv').config();
const mongoose = require('mongoose');
const Board = require('../models/Board');
const { ensureDefaults, linkAllMediums } = require('../modules/selection/defaults');

// Default board: GSEB (Gujarat Board), linked to the default mediums (Gujarati / Hindi / English)
(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  await ensureDefaults();
  console.log('Default mediums ready: Gujarati, Hindi, English');
  let board = await Board.findOne({ name: 'GSEB' });
  if (board) {
    console.log('GSEB board already exists');
  } else {
    await Board.updateMany({}, { isDefault: false });
    board = await Board.create({ name: 'GSEB', isDefault: true });
    console.log('Default board created: GSEB');
  }
  await linkAllMediums(board._id);
  console.log('Default mediums linked to GSEB');
  // Standards / subjects / chapters and plans are created in the panel
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
