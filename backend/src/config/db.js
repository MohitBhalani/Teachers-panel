const mongoose = require('mongoose');
const { mongoUri } = require('./index');

module.exports = async function connectDB() {
  if (!mongoUri) throw new Error('MONGO_URI is not set in .env');
  await mongoose.connect(mongoUri);
  console.log('MongoDB connected');
};
