const mongoose = require('mongoose');
const Profile = require('../../models/Profile');
const Subject = require('../../models/Subject');
const Chapter = require('../../models/Chapter');
const Question = require('../../models/Question');
const TestAttempt = require('../../models/TestAttempt');
const { ApiError, ok, asyncHandler } = require('../../utils/response');
const { enforceSubscription } = require('../../config');
const { hasAccess } = require('../subscription/subscription.service');
const { shuffle } = require('../../utils/shuffle');
const { pickExactMarks, toAttemptQuestion } = require('./paper.service');

const round2 = (n) => Math.round(n * 100) / 100;
const sid = (v) => (v === null || v === undefined ? null : String(v));

// ---------- response shapes ----------

// Test chalu hoy tyare: correct answer NATHI moklata
function playView(a) {
  return {
    attemptId: a._id,
    status: a.status,
    profileId: a.profile,
    meta: a.meta,
    totalMarks: a.totalMarks,
    startedAt: a.startedAt,
    questions: a.questions.map((q) => ({
      questionId: q.question,
      type: q.type,
      text: q.text,
      imageUrl: q.imageUrl,
      marks: q.marks,
      options: q.options.map((o) => ({ id: o._id, text: o.text })),
      // MATCH: the items to match (one option per item, an option can be used only once)
      ...(q.type === 'MATCH'
        ? { items: q.items.map((i) => ({ id: i._id, text: i.text, selectedOptionId: i.selectedOptionId })) }
        : { selectedOptionId: q.selectedOptionId }),
    })),
  };
}

function summary(a) {
  return {
    attemptId: a._id,
    profileId: a.profile?._id || a.profile,
    profileName: a.profile?.name,
    meta: a.meta,
    totalMarks: a.totalMarks,
    score: a.score,
    percentage: a.percentage,
    correctCount: a.correctCount,
    wrongCount: a.wrongCount,
    unansweredCount: a.unansweredCount,
    startedAt: a.startedAt,
    submittedAt: a.submittedAt,
  };
}

// MATCH result: per item the student's option and the correct option (options keep the order shown in the test)
function matchResult(q) {
  const anySelected = q.items.some((i) => i.selectedOptionId);
  return {
    questionId: q.question,
    type: q.type,
    text: q.text,
    imageUrl: q.imageUrl,
    marks: q.marks,
    options: q.options.map((o) => ({ id: o._id, text: o.text })),
    items: q.items.map((i) => ({
      id: i._id,
      text: i.text,
      selectedOptionId: i.selectedOptionId,
      correctOptionId: i.correctOptionId,
      isCorrect: !!i.selectedOptionId && sid(i.selectedOptionId) === sid(i.correctOptionId),
    })),
    result: !anySelected ? 'UNANSWERED' : q.isCorrect ? 'CORRECT' : 'WRONG', // every pair must be right to get the mark
    marksAwarded: q.marksAwarded,
  };
}

// Result: test vakhte je order ma options hata e j order (snapshot), student ni selection ane correct sathe
function resultView(a) {
  return {
    ...summary(a),
    questions: a.questions.map((q) => (q.type === 'MATCH' ? matchResult(q) : {
      questionId: q.question,
      type: q.type,
      text: q.text,
      imageUrl: q.imageUrl,
      marks: q.marks,
      options: q.options.map((o) => ({
        id: o._id,
        text: o.text,
        isSelected: sid(q.selectedOptionId) === sid(o._id),
        isCorrect: sid(q.correctOptionId) === sid(o._id),
      })),
      selectedOptionId: q.selectedOptionId,
      correctOptionId: q.correctOptionId,
      result: q.selectedOptionId ? (q.isCorrect ? 'CORRECT' : 'WRONG') : 'UNANSWERED',
      marksAwarded: q.marksAwarded,
    })),
  };
}

// ---------- helpers ----------
async function findOwnedAttempt(req) {
  const a = await TestAttempt.findOne({ _id: req.params.id, user: req.appUser._id });
  if (!a) throw new ApiError(404, 'Test not found');
  return a;
}

/**
 * Validates one answer and applies it in memory. Returns the question.
 *   normal question : { questionId, optionId | null }
 *   MATCH question  : { questionId, matches: [{ itemId, optionId | null }] }  (the complete current state; items not listed = unanswered)
 */
function applyAnswer(attempt, ans) {
  const { questionId, optionId, matches } = ans;
  const q = attempt.questions.find((x) => sid(x.question) === questionId);
  if (!q) throw new ApiError(400, 'This question is not part of this test');
  const hasOption = (id) => q.options.some((o) => sid(o._id) === id);

  if (q.type === 'MATCH') {
    if (!Array.isArray(matches)) throw new ApiError(400, 'This is a match question: send "matches" instead of "optionId"');
    const chosen = new Map();
    for (const m of matches) {
      if (!q.items.some((i) => sid(i._id) === m.itemId)) throw new ApiError(400, 'This item does not belong to this question');
      if (chosen.has(m.itemId)) throw new ApiError(400, 'An item can be matched only once');
      if (m.optionId && !hasOption(m.optionId)) throw new ApiError(400, 'This option does not belong to this question');
      chosen.set(m.itemId, m.optionId || null);
    }
    const used = [...chosen.values()].filter(Boolean);
    if (new Set(used).size !== used.length) throw new ApiError(400, 'An option can be used only once');
    q.items.forEach((i) => { i.selectedOptionId = chosen.get(sid(i._id)) || null; });
    return q;
  }

  if (matches !== undefined) throw new ApiError(400, 'Send "optionId" for this question');
  if (optionId && !hasOption(optionId)) throw new ApiError(400, 'This option does not belong to this question');
  q.selectedOptionId = optionId || null;
  return q;
}

// ---------- start ----------
exports.start = asyncHandler(async (req, res) => {
  const { profileId, subjectId, chapterIds, totalMarks } = req.body;

  const profile = await Profile.findOne({ _id: profileId, user: req.appUser._id, isActive: true });
  if (!profile) throw new ApiError(404, 'Profile not found');

  const subject = await Subject.findOne({ _id: subjectId, isActive: true }).populate([{ path: 'standard', populate: { path: 'board' } }, { path: 'medium' }]);
  if (!subject || !subject.standard || !subject.standard.isActive || !subject.standard.board || !subject.standard.board.isActive) {
    throw new ApiError(404, 'Subject not found');
  }
  if (!subject.marksOptions.includes(totalMarks)) {
    throw new ApiError(400, `${totalMarks} marks is not available for this subject (options: ${subject.marksOptions.join(', ') || 'none'})`);
  }

  // Subscription lock (off until ENFORCE_SUBSCRIPTION=true): the child needs this subject
  if (enforceSubscription && !(await hasAccess(profile._id, subject._id))) {
    throw new ApiError(402, 'A subscription for this subject is required', { subscriptionRequired: true, subjectId: subject._id, profileId: profile._id });
  }

  const ids = [...new Set(chapterIds)];
  const chapters = await Chapter.find({ _id: { $in: ids }, subject: subject._id, isActive: true }).sort({ order: 1, createdAt: 1 });
  if (chapters.length !== ids.length) throw new ApiError(400, 'The selected chapters do not belong to this subject (or are inactive)');

  const questions = await Question.find({ chapter: { $in: chapters.map((c) => c._id) }, isActive: true })
    .select('type text imageUrl options items correctOptionId marks')
    .lean();

  const availableMarks = questions.reduce((s, q) => s + q.marks, 0);
  if (availableMarks < totalMarks) {
    throw new ApiError(400, `The selected chapters only have questions worth ${availableMarks} marks, so a ${totalMarks}-mark paper cannot be created`, { availableMarks });
  }
  const picked = pickExactMarks(questions, totalMarks);
  if (!picked) {
    throw new ApiError(400, `Cannot match exactly ${totalMarks} marks with the available questions`, { availableMarks });
  }

  const attempt = await TestAttempt.create({
    user: req.appUser._id,
    profile: profile._id,
    board: subject.standard.board._id,
    standard: subject.standard._id,
    medium: subject.medium?._id,
    subject: subject._id,
    chapters: chapters.map((c) => c._id),
    meta: {
      boardName: subject.standard.board.name,
      standardName: subject.standard.name,
      mediumName: subject.medium?.name,
      subjectName: subject.name,
      chapterNames: chapters.map((c) => c.name),
    },
    totalMarks,
    questions: shuffle(picked).map(toAttemptQuestion), // question order + option order shuffled
  });

  return ok(res, playView(attempt), 'Test started', 201);
});

// ---------- resume ----------
exports.get = asyncHandler(async (req, res) => {
  const a = await findOwnedAttempt(req);
  if (a.status !== 'IN_PROGRESS') throw new ApiError(409, 'This test has already been submitted. Use the result API');
  return ok(res, playView(a));
});

// ---------- save one answer ----------
exports.answer = asyncHandler(async (req, res) => {
  const { questionId } = req.body;
  const a = await findOwnedAttempt(req);
  if (a.status !== 'IN_PROGRESS') throw new ApiError(409, 'This test has already been submitted');
  const q = applyAnswer(a, req.body); // validates + applies in memory

  const set = q.type === 'MATCH'
    ? { 'questions.$[q].items': q.items.map((i) => i.toObject()) }
    : { 'questions.$[q].selectedOptionId': q.selectedOptionId };
  const r = await TestAttempt.updateOne(
    { _id: a._id, status: 'IN_PROGRESS' },
    { $set: set },
    { arrayFilters: [{ 'q.question': new mongoose.Types.ObjectId(questionId) }] }
  );
  if (!r.matchedCount) throw new ApiError(409, 'This test has already been submitted');
  const data = q.type === 'MATCH'
    ? { questionId, matches: q.items.map((i) => ({ itemId: i._id, optionId: i.selectedOptionId })) }
    : { questionId, selectedOptionId: q.selectedOptionId || null };
  return ok(res, data, 'Answer saved');
});

// ---------- submit + grade ----------
exports.submit = asyncHandler(async (req, res) => {
  const a = await findOwnedAttempt(req);
  if (a.status !== 'IN_PROGRESS') throw new ApiError(409, 'This test has already been submitted');

  // Optional: badha answers ek sathe (je save na thaya hoy)
  for (const ans of req.body.answers || []) applyAnswer(a, ans);

  let score = 0, correctCount = 0, wrongCount = 0, unansweredCount = 0;
  const graded = a.questions.map((q) => {
    const o = q.toObject();
    if (o.type === 'MATCH') {
      // 1 mark only when EVERY item is matched with its correct option
      const anySelected = o.items.some((i) => i.selectedOptionId);
      const allRight = o.items.every((i) => sid(i.selectedOptionId) === sid(i.correctOptionId));
      if (!anySelected) { unansweredCount += 1; o.isCorrect = false; o.marksAwarded = 0; }
      else if (allRight) { correctCount += 1; o.isCorrect = true; o.marksAwarded = o.marks; score += o.marks; }
      else { wrongCount += 1; o.isCorrect = false; o.marksAwarded = 0; }
      return o;
    }
    if (!o.selectedOptionId) {
      unansweredCount += 1;
      o.isCorrect = false;
      o.marksAwarded = 0;
    } else if (sid(o.selectedOptionId) === sid(o.correctOptionId)) {
      correctCount += 1;
      o.isCorrect = true;
      o.marksAwarded = o.marks;
      score += o.marks;
    } else {
      wrongCount += 1;
      o.isCorrect = false;
      o.marksAwarded = 0;
    }
    return o;
  });

  // status guard: double submit (parallel) ma ek j jite
  const done = await TestAttempt.findOneAndUpdate(
    { _id: a._id, status: 'IN_PROGRESS' },
    {
      $set: {
        questions: graded, status: 'SUBMITTED', submittedAt: new Date(),
        score, correctCount, wrongCount, unansweredCount,
        percentage: a.totalMarks > 0 ? round2((score / a.totalMarks) * 100) : 0,
      },
    },
    { new: true }
  );
  if (!done) throw new ApiError(409, 'This test has already been submitted');
  return ok(res, resultView(done), 'Test submitted');
});

// ---------- result ----------
exports.result = asyncHandler(async (req, res) => {
  const a = await findOwnedAttempt(req);
  if (a.status !== 'SUBMITTED') throw new ApiError(409, 'This test has not been submitted yet');
  return ok(res, resultView(a));
});

// ---------- history (profile-wise) ----------
exports.history = asyncHandler(async (req, res) => {
  const { profileId, page, limit } = req.query;
  const filter = { user: req.appUser._id, status: 'SUBMITTED' };
  if (profileId) {
    if (!(await Profile.exists({ _id: profileId, user: req.appUser._id }))) throw new ApiError(404, 'Profile not found');
    filter.profile = profileId;
  }
  const [items, total] = await Promise.all([
    TestAttempt.find(filter).select('-questions').sort({ submittedAt: -1 }).skip((page - 1) * limit).limit(limit).populate('profile', 'name'),
    TestAttempt.countDocuments(filter),
  ]);
  return ok(res, { items: items.map(summary), total, page, limit });
});
