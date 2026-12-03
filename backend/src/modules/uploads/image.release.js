const Question = require('../../models/Question');
const TestAttempt = require('../../models/TestAttempt');
const storage = require('./storage.service');

/**
 * Question mathi image hataviye / question delete thay tyare storage mathi image delete kare - FAKT jo
 * bija koi question ma ane koi test (result snapshot) ma vaparti na hoy. Jethi junu result / chalu test na tute.
 * Call DB change pachhi karvu. Error API ne fail nathi karti.
 */
async function releaseImage(url, publicId) {
  if (!url || !publicId) return false;
  try {
    const used = (await Question.exists({ imageUrl: url })) || (await TestAttempt.exists({ 'questions.imageUrl': url }));
    if (used) return false;
    return await storage.removeImage(publicId);
  } catch (e) {
    console.error('releaseImage failed:', e?.message || e);
    return false;
  }
}

module.exports = { releaseImage };
