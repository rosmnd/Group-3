// Canonical question shape + validation, shared by JSON API and XML import.
const { bad } = require('./errors');

const TYPES = [
  'multiple_choice', 'true_false', 'identification', 'short_answer',
  'grid', 'matching', 'paragraph', 'coding', 'flowchart',
  'fill_blanks', 'ordering', 'enumeration',
];
const DIFFS = ['easy', 'medium', 'hard'];
const clean = (s, max) => String(s ?? '').replace(/\u0000/g, '').trim().slice(0, max);

// input: {type, topic, difficulty, prompt, points, options:[{id?,text}], answer}
// mc answer = option id (or index into options); tf answer = boolean; text answer = string[]
function normalizeQuestion(q) {
  if (!q || typeof q !== 'object') throw bad('Invalid question');
  if (!TYPES.includes(q.type)) throw bad(`Invalid question type: ${q.type}`);
  const out = {
    type: q.type,
    topic: clean(q.topic || 'general', 60) || 'general',
    difficulty: DIFFS.includes(q.difficulty) ? q.difficulty : 'medium',
    prompt: clean(q.prompt, 4000),
    points: Number(q.points ?? 1),
    options: [],
    answer: null,
    explanation: clean(q.explanation, 4000),
    config: q.config && typeof q.config === 'object' ? q.config : {},
  };
  if (!out.prompt) throw bad('Question prompt is required');
  if (!(out.points >= 0 && out.points <= 1000)) throw bad('Points must be between 0 and 1000');

  if (q.type === 'multiple_choice') {
    const opts = Array.isArray(q.options) ? q.options : [];
    if (opts.length < 2 || opts.length > 10) throw bad('Multiple choice needs 2-10 options');
    out.options = opts.map((o, i) => ({ id: clean(o.id || `o${i + 1}`, 20), text: clean(o.text, 1000) }));
    if (out.options.some((o) => !o.text)) throw bad('Option text is required');
    if (new Set(out.options.map((o) => o.id)).size !== out.options.length) throw bad('Duplicate option ids');
    const ans = typeof q.answer === 'number' && !out.options.some((o) => o.id === q.answer) ? out.options[q.answer]?.id : q.answer;
    if (!out.options.some((o) => o.id === ans)) throw bad('Correct answer must match exactly one option');
    out.answer = ans;
  } else if (q.type === 'true_false') {
    if (typeof q.answer !== 'boolean') throw bad('True/false answer must be boolean');
    out.options = [{ id: 'true', text: 'True' }, { id: 'false', text: 'False' }];
    out.answer = q.answer;
  } else if (q.type === 'identification') {
    const list = (Array.isArray(q.answer) ? q.answer : [q.answer]).map((a) => clean(a, 500)).filter(Boolean);
    if (!list.length) throw bad('At least one accepted answer is required');
    const possible = Array.isArray(q.possibleAnswers) ? q.possibleAnswers : [];
    out.answer = [...new Set([...list, ...possible.map((a) => clean(a, 500)).filter(Boolean)])];
    const matchMode = q.matchMode || q.config?.matchMode || 'case_insensitive';
    if (!['case_sensitive', 'case_insensitive', 'uppercase', 'lowercase'].includes(matchMode)) throw bad('Invalid identification match mode');
    const sentenceMode = q.sentenceMode ?? q.config?.sentenceMode ?? false;
    out.config = { matchMode, sentenceMode: Boolean(sentenceMode) };
  } else if (q.type === 'grid') {
    const rows = Array.isArray(q.config?.rows) ? q.config.rows : Array.isArray(q.rows) ? q.rows : [];
    const columns = Array.isArray(q.config?.columns) ? q.config.columns : Array.isArray(q.columns) ? q.columns : [];
    if (!rows.length || !columns.length) throw bad('Grid questions need at least one row and one column');
    const normItems = (items, kind) => items.slice(0, 30).map((item, i) => ({
      id: clean(item.id || `${kind}${i + 1}`, 30),
      text: clean(item.text, 1000),
    }));
    const gridRows = normItems(rows, 'r');
    const gridColumns = normItems(columns, 'c');
    if (gridRows.some((x) => !x.text) || gridColumns.some((x) => !x.text)) throw bad('Grid row and column text is required');
    if (new Set(gridRows.map((x) => x.id)).size !== gridRows.length || new Set(gridColumns.map((x) => x.id)).size !== gridColumns.length) throw bad('Grid ids must be unique');
    const answer = q.answer && typeof q.answer === 'object' && !Array.isArray(q.answer) ? q.answer : {};
    for (const row of gridRows) {
      const selected = Array.isArray(answer[row.id]) ? answer[row.id] : [];
      if (selected.some((id) => !gridColumns.some((column) => column.id === id))) throw bad('Grid answer contains an unknown column');
    }
    out.config = { rows: gridRows, columns: gridColumns };
    out.answer = answer;
  } else if (q.type === 'matching') {
    const left = Array.isArray(q.config?.left) ? q.config.left : [];
    const right = Array.isArray(q.config?.right) ? q.config.right : [];
    if (!left.length || !right.length) throw bad('Matching questions need left and right items');
    const answer = q.answer && typeof q.answer === 'object' ? q.answer : {};
    out.config = { left, right };
    out.answer = answer;
  } else if (q.type === 'fill_blanks') {
    const list = (Array.isArray(q.answer) ? q.answer : [q.answer]).map((a) => clean(a, 500)).filter(Boolean);
    if (!list.length) throw bad('Fill-in-the-blanks needs at least one accepted answer');
    out.answer = list;
  } else if (q.type === 'ordering') {
    const items = Array.isArray(q.answer) ? q.answer : [];
    if (items.length < 2) throw bad('Ordering questions need at least two items');
    out.answer = items.map((a) => clean(a, 500)).filter(Boolean);
    out.config = { items: out.answer.slice().sort((a, b) => String(a).localeCompare(String(b))) };
  } else if (q.type === 'enumeration') {
    const list = (Array.isArray(q.answer) ? q.answer : [q.answer]).map((a) => clean(a, 500)).filter(Boolean);
    if (!list.length) throw bad('Enumeration questions need accepted items');
    out.answer = list;
  } else if (q.type === 'paragraph') {
    const sentenceLimit = Number(q.config?.sentenceLimit ?? q.sentenceLimit ?? 0);
    const wordLimit = Number(q.config?.wordLimit ?? q.wordLimit ?? 0);
    if (!Number.isInteger(sentenceLimit) || sentenceLimit < 0 || sentenceLimit > 100) throw bad('Invalid sentence limit');
    if (!Number.isInteger(wordLimit) || wordLimit < 0 || wordLimit > 10000) throw bad('Invalid word limit');
    out.config = { sentenceLimit, wordLimit };
    const list = Array.isArray(q.answer) ? q.answer : (typeof q.answer === 'string' && q.answer.trim() ? [q.answer] : []);
    out.answer = list.map((a) => clean(a, 1000)).filter(Boolean);
  } else if (q.type === 'coding') {
    const allowed = ['cpp','python','java','integrative','xml','csharp','vbnet','javascript','html','css','other'];
    const language = clean(q.config?.language || q.language || 'python', 30).toLowerCase();
    if (!allowed.includes(language) && !q.config?.customLanguage) throw bad('Invalid coding language');
    out.config = {
      language,
      starterCode: String(q.config?.starterCode ?? q.starterCode ?? '').slice(0, 10000),
      customLanguage: Boolean(q.config?.customLanguage),
      customLanguageName: clean(q.config?.customLanguageName, 60),
    };
    const list = Array.isArray(q.answer) ? q.answer : (typeof q.answer === 'string' && q.answer.trim() ? [q.answer] : []);
    out.answer = list;
  } else if (q.type === 'flowchart') {
    const nodes = Array.isArray(q.config?.nodes) ? q.config.nodes.slice(0, 100) : [];
    const edges = Array.isArray(q.config?.edges) ? q.config.edges.slice(0, 200) : [];
    out.config = { nodes, edges };
    out.answer = q.answer && typeof q.answer === 'object' && !Array.isArray(q.answer) ? q.answer : {};
  } else {
    const list = (Array.isArray(q.answer) ? q.answer : [q.answer]).map((a) => clean(a, 500)).filter(Boolean);
    if (!list.length) throw bad('At least one accepted answer is required');
    out.answer = list;
  }
  return out;
}

const normText = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const sentenceCount = (s) => {
  const text = String(s ?? '').trim();
  if (!text) return 0;
  return text.split(/[.!?]+(?:\s|$)/).map((x) => x.trim()).filter(Boolean).length;
};
const wordCount = (s) => String(s ?? '').trim().match(/\S+/g)?.length || 0;
function validateParagraph(q, text) {
  const sentenceLimit = Number(q.config?.sentenceLimit || 0);
  const wordLimit = Number(q.config?.wordLimit || 0);
  if (sentenceLimit && sentenceCount(text) > sentenceLimit) throw bad(`Paragraph exceeds the ${sentenceLimit}-sentence limit`);
  if (wordLimit && wordCount(text) > wordLimit) throw bad(`Paragraph exceeds the ${wordLimit}-word limit`);
  return true;
}

// Grade a single response. Returns {correct, awarded}.
function gradeResponse(q, response) {
  const v = response == null ? null : response.v;
  let correct = false;
  if (v != null && v !== '') {
    if (q.type === 'multiple_choice') correct = v === q.answer;
    else if (q.type === 'true_false') correct = String(v) === String(q.answer);
    else if (q.type === 'identification') {
      const answers = Array.isArray(q.answer) ? q.answer : [q.answer];
      if (q.config?.matchMode === 'uppercase') {
        correct = answers.some((a) => String(v) === String(a).toUpperCase());
      } else if (q.config?.matchMode === 'lowercase') {
        correct = answers.some((a) => String(v) === String(a).toLowerCase());
      } else if (q.config?.matchMode === 'case_sensitive') {
        correct = answers.some((a) => String(a) === String(v));
      } else {
        correct = answers.some((a) => normText(a) === normText(v));
      }
      if (q.config?.sentenceMode) {
        correct = correct && typeof v === 'string' && v.trim().length > 0;
      }
    } else if (q.type === 'grid') {
      const responseGrid = v && typeof v === 'object' ? v : {};
      const answerGrid = q.answer && typeof q.answer === 'object' ? q.answer : {};
      const rows = q.config?.rows || [];
      correct = rows.length > 0 && rows.every((row) => {
        const expected = Array.isArray(answerGrid[row.id]) ? [...answerGrid[row.id]].sort().join(',') : '';
        const actual = Array.isArray(responseGrid[row.id]) ? [...responseGrid[row.id]].sort().join(',') : '';
        return expected === actual;
      });
    } else if (q.type === 'matching') {
      const responseMap = v && typeof v === 'object' ? v : {};
      const answerMap = q.answer && typeof q.answer === 'object' ? q.answer : {};
      const left = q.config?.left || [];
      correct = left.length > 0 && left.every((item) => {
        const lid = typeof item === 'string' ? item : item.id;
        return responseMap[lid] === answerMap[lid];
      });
    } else if (q.type === 'fill_blanks') {
      const answers = Array.isArray(q.answer) ? q.answer : [q.answer];
      correct = answers.some((a) => normText(a) === normText(v));
    } else if (q.type === 'ordering') {
      const expected = Array.isArray(q.answer) ? q.answer : [];
      const actual = Array.isArray(v) ? v : [];
      correct = expected.length > 0 && expected.join('|') === actual.join('|');
    } else if (q.type === 'enumeration') {
      const expected = (Array.isArray(q.answer) ? q.answer : []).map(normText).sort();
      const actual = (Array.isArray(v) ? v : String(v).split(/[,\n]+/)).map(normText).filter(Boolean).sort();
      correct = expected.length > 0 && expected.join('|') === actual.join('|');
    } else if (q.type === 'paragraph') {
      validateParagraph(q, String(v));
      const answers = Array.isArray(q.answer) ? q.answer : [];
      correct = answers.length > 0 && answers.some((a) => normText(a) === normText(v));
    } else if (q.type === 'coding') {
      const answers = Array.isArray(q.answer) ? q.answer : [];
      correct = answers.length > 0 && answers.some((a) => String(a).trim() === String(v).trim());
    } else if (q.type === 'flowchart') {
      const expected = q.answer && typeof q.answer === 'object' ? q.answer : null;
      const actual = v && typeof v === 'object' ? v : null;
      correct = !!expected && !!actual && JSON.stringify(expected) === JSON.stringify(actual);
    } else {
      const answers = Array.isArray(q.answer) ? q.answer : [q.answer];
      correct = answers.some((a) => normText(a) === normText(v));
    }
  }
  return { correct, awarded: correct ? Number(q.points) : 0 };
}

module.exports = { normalizeQuestion, gradeResponse, validateParagraph, sentenceCount, wordCount, TYPES, DIFFS };
