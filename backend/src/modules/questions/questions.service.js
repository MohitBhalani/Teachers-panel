const mongoose = require('mongoose');
const Chapter = require('../../models/Chapter');
const Question = require('../../models/Question');
const { ApiError } = require('../../utils/response');

const clean = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');
const key = (s) => clean(s).toLowerCase();
const newId = () => new mongoose.Types.ObjectId();

/**
 * Derives board / standard / medium / subject from the chapter (the client is not trusted for these).
 */
async function resolveChain(chapterId) {
  const chapter = await Chapter.findById(chapterId).populate({ path: 'subject', populate: { path: 'standard' } });
  if (!chapter || !chapter.subject || !chapter.subject.standard) throw new ApiError(400, 'Chapter not found');
  return {
    chapter: chapter._id,
    subject: chapter.subject._id,
    standard: chapter.subject.standard._id,
    board: chapter.subject.standard.board,
    medium: chapter.subject.medium,
  };
}

function buildMatchFields(payload, text, existingOptions, existingItems) {
  const pairs = (payload.pairs || []).map((p) => ({ item: clean(p.item), answer: clean(p.answer) }));
  const extras = (payload.extraOptions || []).map(clean).filter(Boolean);
  if (pairs.length < 2) throw new ApiError(400, 'A match question needs at least 2 pairs');
  if (pairs.length > 10) throw new ApiError(400, 'A match question can have at most 10 pairs');
  if (pairs.some((p) => !p.item || !p.answer)) throw new ApiError(400, 'Every pair needs both an item and its answer');
  if (new Set(pairs.map((p) => key(p.item))).size !== pairs.length) throw new ApiError(400, 'All items must be different');
  const optionTexts = [...pairs.map((p) => p.answer), ...extras];
  if (new Set(optionTexts.map(key)).size !== optionTexts.length) throw new ApiError(400, 'All options (answers and extra options) must be different');

  // keep the same ids for unchanged text on update (so nothing else breaks)
  const reuseOpt = new Map(existingOptions.map((o) => [key(o.text), o._id]));
  const reuseItem = new Map(existingItems.map((i) => [key(i.text), i._id]));
  const options = optionTexts.map((t) => ({ _id: reuseOpt.get(key(t)) || newId(), text: t }));
  const items = pairs.map((p, i) => ({ _id: reuseItem.get(key(p.item)) || newId(), text: p.item, correctOptionId: options[i]._id }));

  return {
    type: 'MATCH',
    text,
    // the instruction text is often the same ("Match the following") so the items are part of the duplicate key
    textKey: `${key(text)}||${items.map((i) => key(i.text)).sort().join('|')}`,
    options,
    items,
    correctOptionId: undefined,
    marks: 1,
  };
}

/**
 * Builds the stored fields from a payload.
 *   MCQ / FILL_BLANK : correctAnswer + exactly 3 wrongAnswers
 *   TRUE_FALSE       : correctAnswer 'True' | 'False' (the other option is added automatically)
 *   MATCH            : pairs [{ item, answer }] (2-10) + extraOptions [text] (0-10, wrong options)
 * Every question is worth 1 mark. existingOptions / existingItems: on update, unchanged text keeps its id.
 * The Excel import uses this too.
 */
function buildQuestionFields(payload, existingOptions = [], existingItems = []) {
  const type = payload.type;
  const text = clean(payload.text);
  if (!text) throw new ApiError(400, 'Question text is required');

  if (type === 'MATCH') return buildMatchFields(payload, text, existingOptions, existingItems);

  let answers; // [correct, ...wrong]
  if (type === 'TRUE_FALSE') {
    const c = key(payload.correctAnswer);
    if (c !== 'true' && c !== 'false') throw new ApiError(400, 'For True/False, the correct answer must be True or False');
    answers = c === 'true' ? ['True', 'False'] : ['False', 'True'];
  } else {
    const correct = clean(payload.correctAnswer);
    const wrong = (payload.wrongAnswers || []).map(clean);
    if (!correct) throw new ApiError(400, 'Correct answer is required');
    if (wrong.length !== 3 || wrong.some((w) => !w)) throw new ApiError(400, 'Exactly 3 wrong answers are required');
    answers = [correct, ...wrong];
    if (new Set(answers.map(key)).size !== answers.length) throw new ApiError(400, 'All answers must be different (a duplicate answer was found)');
  }

  const reuse = new Map(existingOptions.map((o) => [key(o.text), o._id]));
  const options = answers.map((a) => ({ _id: reuse.get(key(a)) || newId(), text: a }));

  return {
    type,
    text,
    textKey: key(text),
    options,
    items: [],
    correctOptionId: options[0]._id,
    marks: 1,
  };
}

async function assertNotDuplicate(chapter, textKey, excludeId) {
  const filter = { chapter, textKey };
  if (excludeId) filter._id = { $ne: excludeId };
  if (await Question.exists(filter)) throw new ApiError(409, 'This question already exists in this chapter');
}

/** Panel response shape: the correct answer(s) are returned separately from the wrong ones */
function format(doc) {
  const q = doc.toObject ? doc.toObject() : doc;
  const optText = new Map(q.options.map((o) => [String(o._id), o.text]));

  if (q.type === 'MATCH') {
    const used = new Set(q.items.map((i) => String(i.correctOptionId)));
    return {
      ...q,
      pairs: q.items.map((i) => ({ itemId: i._id, item: i.text, answer: optText.get(String(i.correctOptionId)) })),
      extraOptions: q.options.filter((o) => !used.has(String(o._id))).map((o) => o.text),
      correctAnswer: null,
      wrongAnswers: [],
    };
  }

  const correctId = String(q.correctOptionId);
  return {
    ...q,
    correctAnswer: optText.get(correctId) ?? null,
    wrongAnswers: q.options.filter((o) => String(o._id) !== correctId).map((o) => o.text),
  };
}

module.exports = { resolveChain, buildQuestionFields, assertNotDuplicate, format, clean, key };
