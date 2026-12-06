// Canonical question shape + validation, shared by JSON API and XML import.
const { bad } = require('./errors');

const TYPES = ['multiple_choice', 'true_false', 'identification', 'short_answer'];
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
  } else {
    const list = (Array.isArray(q.answer) ? q.answer : [q.answer]).map((a) => clean(a, 500)).filter(Boolean);
    if (!list.length) throw bad('At least one accepted answer is required');
    out.answer = list;
  }
  return out;
}

const normText = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Grade a single response. Returns {correct, awarded}.
function gradeResponse(q, response) {
  const v = response == null ? null : response.v;
  let correct = false;
  if (v != null && v !== '') {
    if (q.type === 'multiple_choice') correct = v === q.answer;
    else if (q.type === 'true_false') correct = String(v) === String(q.answer);
    else correct = q.answer.some((a) => normText(a) === normText(v));
  }
  return { correct, awarded: correct ? Number(q.points) : 0 };
}

module.exports = { normalizeQuestion, gradeResponse, TYPES, DIFFS };
