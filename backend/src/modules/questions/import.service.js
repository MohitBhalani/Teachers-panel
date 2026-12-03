const crypto = require('crypto');
const ExcelJS = require('exceljs');
const Question = require('../../models/Question');
const { ApiError } = require('../../utils/response');
const { buildQuestionFields } = require('./questions.service');

// ---- Template format (fixed) ----
const SHEET = 'Questions';
const HEADERS = ['Question Type', 'Question', 'Correct Answer', 'Wrong Answer 1', 'Wrong Answer 2', 'Wrong Answer 3'];
const WIDTHS = [18, 60, 28, 28, 28, 28];
const MAX_ROWS = 500; // max questions in one file
const MAX_SCAN = 5000; // physical rows scanned

const TYPE_ALIASES = {
  mcq: 'MCQ',
  fillblank: 'FILL_BLANK', fillblanks: 'FILL_BLANK', fillintheblank: 'FILL_BLANK', fillintheblanks: 'FILL_BLANK',
  truefalse: 'TRUE_FALSE', tf: 'TRUE_FALSE',
  match: 'MATCH', matchthefollowing: 'MATCH', matchfollowing: 'MATCH',
};
const MATCH_TEXT = 'Match the following'; // the instruction shown to students for a match question imported from Excel
// A cell with several values: one per line (Alt+Enter) or separated by |
const splitLines = (v) => String(v || '').split(/\r?\n|\|/).map((x) => x.trim()).filter(Boolean);
const normalizeType = (s) => TYPE_ALIASES[String(s).toLowerCase().replace(/[^a-z]/g, '')] || null;

/** Excel template that teachers download */
async function buildTemplate() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Teachers Panel';

  const ws = wb.addWorksheet(SHEET, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = HEADERS.map((header, i) => ({ header, key: `c${i}`, width: WIDTHS[i] }));
  const head = ws.getRow(1);
  head.height = 24;
  head.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B5EF4' } };
    c.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  for (let r = 2; r <= MAX_ROWS + 1; r++) {
    ws.getCell(`A${r}`).dataValidation = {
      type: 'list', allowBlank: true, formulae: ['"MCQ,FILL_BLANK,TRUE_FALSE,MATCH"'],
      showErrorMessage: true, errorTitle: 'Invalid type', error: 'Choose MCQ, FILL_BLANK, TRUE_FALSE or MATCH',
    };
    ['B', 'C', 'D', 'E', 'F'].forEach((col) => { ws.getCell(`${col}${r}`).alignment = { wrapText: true, vertical: 'top' }; });
  }

  const info = wb.addWorksheet('Instructions');
  info.columns = [{ width: 18 }, { width: 46 }, { width: 28 }, { width: 18 }, { width: 18 }, { width: 18 }];
  const rules = [
    '1. Enter your questions in the "Questions" sheet only. Do not change the header row (row 1) or the column order.',
    '2. EVERY field is required: Question Type, Question, Correct Answer and the Wrong Answers (see the rules for each type).',
    '3. Board / Standard / Medium / Subject / Chapter are NOT entered in Excel - you select them in the panel when importing.',
    '4. Question Type: MCQ, FILL_BLANK, TRUE_FALSE or MATCH (choose from the dropdown). MATCH = "Match the following" (jodka jodo).',
    '5. MCQ and FILL_BLANK: Correct Answer + Wrong Answer 1, 2 and 3 - four different answers.',
    '6. TRUE_FALSE: enter True or False as the Correct Answer and leave the three Wrong Answer columns empty.',
    '7. FILL_BLANK: use ______ (underscores) for the blank.',
    '8. MATCH (match the following) - ONE row = ONE question with exactly 2 items and 3 options: ' +
      'Question = the 2 items, one per line. Correct Answer = the 2 matching answers, one per line, in the same order as the items. ' +
      'Wrong Answer 1 = the 1 extra (wrong) option. Leave Wrong Answer 2 and 3 empty. ' +
      'To start a new line inside a cell press Alt+Enter (or separate the two lines with a | sign). ' +
      'The question shown to students is "Match the following". The student matches each item with one option and each option can be used only once; ' +
      '1 mark only if BOTH are right.',
    '9. A match question with more items or its own instruction text is added manually in the panel (Question Bank > Add question > Match the following).',
    '10. Every question is worth 1 mark - there is no Marks column. A file can contain at most 500 questions.',
    '11. IMPORTANT: if even ONE row has a problem (a missing field, an answer entered incorrectly, a duplicate question, ...) the WHOLE file is rejected and NO question is imported. Fix every error and upload the file again.',
    '12. Questions with images are added one by one in the panel (not through Excel).',
  ];
  const lines = [['HOW TO FILL THIS TEMPLATE'], ...rules.map((r) => [r]), [], ['EXAMPLES (do not copy these rows into the "Questions" sheet unless you want them)'], HEADERS,
    ['MCQ', 'Capital of Gujarat?', 'Gandhinagar', 'Surat', 'Rajkot', 'Vadodara'],
    ['FILL_BLANK', 'The sun rises in the ______.', 'East', 'West', 'North', 'South'],
    ['TRUE_FALSE', 'The sun is a star.', 'True', '', '', ''],
    ['MATCH', 'India\nFrance', 'New Delhi\nParis', 'Rome', '', ''],
  ];
  lines.forEach((l) => info.addRow(l));
  const examplesRow = rules.length + 3; // title + rules + blank + this one
  info.getRow(1).font = { bold: true, size: 14 };
  info.getRow(rules.length).font = { bold: true, color: { argb: 'FFB91C1C' } }; // the "IMPORTANT" rule is the second last rule (row = rules.length, the title is row 1)
  info.getRow(examplesRow).font = { bold: true };
  info.getRow(examplesRow + 5).alignment = { wrapText: true, vertical: 'top' };
  info.getRow(examplesRow + 1).eachCell((c) => { c.font = { bold: true }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E3FF' } }; });

  return wb.xlsx.writeBuffer();
}

// ---- Parsing ----
function cellText(cell) {
  let v = cell.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) v = v.richText.map((t) => t.text).join('');
    else if (v.result !== undefined && v.result !== null) v = v.result;
    else if (v.text !== undefined) v = v.text;
    else v = '';
  }
  return String(v).trim();
}

async function readRows(buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new ApiError(400, 'This is not a valid .xlsx Excel file');
  }
  const ws = wb.getWorksheet(SHEET) || wb.worksheets[0];
  if (!ws) throw new ApiError(400, 'The Excel file has no sheets');

  const header = HEADERS.map((_, i) => cellText(ws.getRow(1).getCell(i + 1)));
  const okHeader = HEADERS.every((h, i) => header[i].toLowerCase() === h.toLowerCase());
  if (!okHeader) throw new ApiError(400, 'The Excel format is incorrect. Download the template and enter your questions in the same format.');
  // Older templates had extra columns (Marks / Match columns) - the latest template has exactly the 6 columns above
  if (cellText(ws.getRow(1).getCell(HEADERS.length + 1))) {
    throw new ApiError(400, 'This file uses an old template (it has extra columns). Please download the latest template - it has only these 6 columns: ' + HEADERS.join(', ') + '.');
  }

  const rows = [];
  const last = Math.min(ws.rowCount, MAX_SCAN);
  for (let r = 2; r <= last; r++) {
    const row = ws.getRow(r);
    const vals = HEADERS.map((_, i) => cellText(row.getCell(i + 1)));
    if (vals.every((v) => !v)) continue; // empty row - skipped
    rows.push({ row: r, vals });
    if (rows.length > MAX_ROWS) throw new ApiError(400, `A file can contain at most ${MAX_ROWS} questions`);
  }
  if (!rows.length) throw new ApiError(400, 'The Excel file has no questions. Enter them in the "Questions" sheet starting from row 2.');
  return rows;
}

/**
 * Validates EVERY row. The import is all-or-nothing, so the caller must reject the whole file if errors is not empty.
 * return { valid: [{ row, fields }], errors: [{ row, question, message }] }
 */
function validateRows(rows, existingKeys) {
  const seen = new Map(); // textKey -> row number
  const valid = [];
  const errors = [];

  for (const { row, vals } of rows) {
    const [typeRaw, textRaw, correct, w1, w2, w3] = vals;
    const fail = (message) => errors.push({ row, question: textRaw.slice(0, 80), message });

    // ---- required fields ----
    if (!typeRaw) { fail('Question Type is empty'); continue; }
    const type = normalizeType(typeRaw);
    if (!type) { fail(`Question Type "${typeRaw}" is not valid (use MCQ, FILL_BLANK, TRUE_FALSE or MATCH)`); continue; }
    if (!textRaw) { fail('Question is empty'); continue; }
    if (textRaw.length < 3) { fail('Question must be at least 3 characters'); continue; }
    if (textRaw.length > 2000) { fail('Question is longer than 2000 characters'); continue; }

    // ---- MATCH (match the following): 2 items (Question, one per line), 2 answers (Correct Answer, one per line), 1 extra option (Wrong Answer 1) ----
    if (type === 'MATCH') {
      const items = splitLines(textRaw);
      const answers = splitLines(correct);
      if (items.length !== 2) { fail(`MATCH: the Question cell must have exactly 2 items, one per line (found ${items.length})`); continue; }
      if (answers.length !== 2) { fail(`MATCH: the Correct Answer cell must have exactly 2 answers, one per line, in the same order as the items (found ${answers.length})`); continue; }
      const extras = splitLines(w1);
      if (extras.length !== 1) { fail(w1 ? 'MATCH: Wrong Answer 1 must have exactly 1 extra option' : 'MATCH: Wrong Answer 1 (the extra option) is empty'); continue; }
      if (w2 || w3) { fail('MATCH: leave Wrong Answer 2 and Wrong Answer 3 empty (a match question has 2 items and 3 options)'); continue; }
      if ([...items, ...answers, ...extras].some((t) => t.length > 500)) { fail('An item or option is longer than 500 characters'); continue; }
      let fields;
      try {
        fields = buildQuestionFields({ type, text: MATCH_TEXT, pairs: items.map((item, i) => ({ item, answer: answers[i] })), extraOptions: extras });
      } catch (e) {
        if (e instanceof ApiError) { fail(e.message); continue; }
        throw e;
      }
      if (existingKeys.has(fields.textKey)) { fail('This question already exists in this chapter'); continue; }
      if (seen.has(fields.textKey)) { fail(`Same question as row ${seen.get(fields.textKey)} in this file`); continue; }
      seen.set(fields.textKey, row);
      valid.push({ row, fields });
      continue;
    }

    if (!correct) { fail('Correct Answer is empty'); continue; }
    if (type !== 'TRUE_FALSE') {
      const missing = [['Wrong Answer 1', w1], ['Wrong Answer 2', w2], ['Wrong Answer 3', w3]].filter(([, v]) => !v).map(([n]) => n);
      if (missing.length) { fail(`${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} empty`); continue; }
    }
    if ([correct, w1, w2, w3].some((a) => a.length > 500)) { fail('An answer is longer than 500 characters'); continue; }

    let fields;
    try {
      fields = buildQuestionFields({ type, text: textRaw, correctAnswer: correct, wrongAnswers: type === 'TRUE_FALSE' ? [] : [w1, w2, w3] });
    } catch (e) {
      if (e instanceof ApiError) { fail(e.message); continue; }
      throw e;
    }

    if (existingKeys.has(fields.textKey)) { fail('This question already exists in this chapter'); continue; }
    if (seen.has(fields.textKey)) { fail(`Same question as row ${seen.get(fields.textKey)} in this file`); continue; }
    seen.set(fields.textKey, row);
    valid.push({ row, fields });
  }
  return { valid, errors };
}

/**
 * Inserts every question or none. MongoDB (standalone) has no multi-document transactions here, so each import
 * gets a batch id and, if anything fails half-way, everything inserted with that batch id is deleted again.
 */
async function insertAllOrNothing(docs) {
  const batch = crypto.randomUUID();
  try {
    const inserted = await Question.insertMany(docs.map((d) => ({ ...d, importBatch: batch })), { ordered: true });
    return inserted.length;
  } catch (e) {
    await Question.deleteMany({ importBatch: batch });
    console.error('Excel import failed, rolled back:', e?.message || e);
    throw new ApiError(503, 'The import failed and nothing was saved. Please try again.');
  }
}

module.exports = { buildTemplate, readRows, validateRows, insertAllOrNothing, HEADERS, MAX_ROWS };
