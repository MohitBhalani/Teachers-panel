const { shuffle } = require('../../utils/shuffle');

/**
 * Exact `target` marks no random paper: items ma thi subset jeno marks-sum == target.
 * (0/1 subset-sum DP, random order thi har vakhte alag paper)
 * items: [{ marks, ...anything }]   return: selected items | null (impossible)
 */
function pickExactMarks(items, target) {
  const order = shuffle(items);
  const reach = new Array(target + 1).fill(false);
  const via = new Int32Array(target + 1).fill(-1);
  reach[0] = true;

  for (let i = 0; i < order.length; i++) {
    const m = order[i].marks;
    if (m > target) continue;
    for (let s = target; s >= m; s--) {
      if (!reach[s] && reach[s - m]) {
        reach[s] = true;
        via[s] = i;
      }
    }
  }
  if (!reach[target]) return null;

  const picked = [];
  let s = target;
  while (s > 0) {
    const item = order[via[s]];
    picked.push(item);
    s -= item.marks;
  }
  return picked;
}

/**
 * Question ne test mate ready kare: options shuffle (TRUE_FALSE fixed order True, False).
 * Correct answer ni position random thay che - correctOptionId alag save thay che.
 */
function toAttemptQuestion(q) {
  const options = shuffle(q.options); // every type is shuffled (True/False too)
  return {
    question: q._id,
    type: q.type,
    text: q.text,
    imageUrl: q.imageUrl || null,
    marks: q.marks,
    options: options.map((o) => ({ _id: o._id, text: o.text })),
    correctOptionId: q.type === 'MATCH' ? undefined : q.correctOptionId,
    // MATCH: items keep the teacher's order; the options are shuffled
    items: q.type === 'MATCH' ? q.items.map((i) => ({ _id: i._id, text: i.text, correctOptionId: i.correctOptionId, selectedOptionId: null })) : [],
    selectedOptionId: null,
    isCorrect: false,
    marksAwarded: 0,
  };
}

module.exports = { pickExactMarks, toAttemptQuestion };
