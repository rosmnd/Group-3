// Printable papers, results, item analysis and incident reports. Mounted at /api/professor.
const router = require('express').Router();
const { z } = require('zod');
const db = require('../db');
const audit = require('../services/audit');
const attempts = require('../services/attempts');
const xml = require('../lib/xml');
const csv = require('../lib/csv');
const { incidentPdf } = require('../lib/pdf');
const { sha256 } = require('../lib/crypto');
const { makeSeed } = require('../lib/rng');
const { wrap, parse, bad, notFound } = require('../lib/errors');
const { staffAuth, requireRole, clientIp } = require('../middleware/auth');
const { loadExam, loadAttempt, intParam } = require('../middleware/access');

router.use(staffAuth, requireRole('professor', 'admin'));
const act = (req, action, entity, entityId, detail) => audit.log(req.user, action, entity, entityId, detail, clientIp(req));
const esc = xml.esc;
const finalScore = (r) => (r.score_override != null ? r.score_override : r.score);

const answerList = (answer) => Array.isArray(answer) ? answer : answer == null ? [] : [answer];
const itemId = (item) => (item && typeof item === 'object' ? String(item.id ?? item.value ?? '') : String(item ?? ''));
const itemText = (item) => (item && typeof item === 'object'
  ? String(item.text ?? item.label ?? item.name ?? item.id ?? '')
  : String(item ?? ''));
const printLines = (count) => {
  const parsed = Number(count);
  const length = Number.isFinite(parsed) ? Math.max(1, Math.min(24, Math.trunc(parsed))) : 1;
  return Array.from({ length }, () => '<div class="line"></div>').join('');
};

function printableQuestion(q, layout, index, key) {
  const type = q.type;
  const typeClass = /^[a-z_]+$/.test(type) ? type : 'other';
  const prompt = esc(q.prompt);
  const points = `<span class="pts">(${q.points} pt)</span>`;
  const options = new Map((q.options || []).map((option) => [String(option.id), option.text]));
  const choices = (layout.o || []).map((id, i) =>
    `<li><span class="box" aria-hidden="true"></span>${String.fromCharCode(65 + i)}. ${esc(options.get(String(id)) || '')}</li>`).join('');
  let paper = '';
  let answer = '';

  if (type === 'multiple_choice' || type === 'true_false') {
    paper = `<ol class="opts">${choices}</ol>`;
    const correctId = String(q.answer);
    const correctIndex = (layout.o || []).indexOf(correctId);
    const correctText = options.get(correctId);
    answer = correctText == null ? esc(correctId)
      : `${String.fromCharCode(65 + correctIndex)}. ${esc(correctText)}`;
  } else if (type === 'identification') {
    const modeNames = {
      uppercase: 'Exact uppercase',
      lowercase: 'Exact lowercase',
      case_sensitive: 'Case-sensitive',
      case_insensitive: 'Case-insensitive',
    };
    const mode = modeNames[q.config?.matchMode] || modeNames.case_insensitive;
    const hint = `${mode}${q.config?.sentenceMode ? ' · sentence response' : ''}`;
    paper = `<p class="response-hint">Answer mode: ${esc(hint)}</p><p class="answer-blank">Answer: <span>________________________________</span></p>`;
    const accepted = answerList(q.answer).map(esc);
    answer = `<div><b>Primary answer:</b> ${accepted[0] || ''}</div><div><b>Accepted answers:</b> ${accepted.join(' / ')}</div><div><b>Mode:</b> ${esc(hint)}</div>`;
  } else if (type === 'grid') {
    const rows = q.config?.rows || [];
    const columns = q.config?.columns || [];
    const selected = q.answer && typeof q.answer === 'object' ? q.answer : {};
    const headings = columns.map((column) => `<th scope="col">${esc(itemText(column))}</th>`).join('');
    const bodyRows = rows.map((row) => {
      const rowId = itemId(row);
      const correct = Array.isArray(selected[rowId]) ? selected[rowId].map(String) : [];
      return `<tr><th scope="row">${esc(itemText(row))}</th>${columns.map((column) => {
        const checked = correct.includes(itemId(column));
        return `<td>${key ? (checked ? '<span class="check-mark">✓</span>' : '') : '<span class="box" aria-hidden="true"></span>'}</td>`;
      }).join('')}</tr>`;
    }).join('');
    paper = `<table class="grid-print"><thead><tr><th scope="col">Item</th>${headings}</tr></thead><tbody>${bodyRows}</tbody></table>`;
    answer = `<table class="grid-print key-grid"><thead><tr><th scope="col">Item</th>${headings}</tr></thead><tbody>${bodyRows}</tbody></table>`;
  } else if (type === 'matching') {
    const left = q.config?.left || [];
    const right = q.config?.right || [];
    const rightById = new Map(right.map((item) => [itemId(item), itemText(item)]));
    const rightChoices = right.map((item) => `<li>${esc(itemText(item))}</li>`).join('');
    const leftRows = left.map((item, i) =>
      `<tr><th scope="row">${i + 1}. ${esc(itemText(item))}</th><td>${key
        ? esc(rightById.get(String(q.answer?.[itemId(item)])) || '')
        : '<span class="answer-blank">__________</span>'}</td></tr>`).join('');
    paper = `<p class="response-hint">Write the Column B item number beside each Column A item.</p><div class="matching-columns"><section><h4>Column A</h4><table class="matching-print"><tbody>${leftRows}</tbody></table></section><section><h4>Column B</h4><ol class="matching-options">${rightChoices}</ol></section></div>`;
    answer = `<table class="matching-key"><thead><tr><th>Column A</th><th>Matched Column B</th></tr></thead><tbody>${left.map((item) =>
      `<tr><th scope="row">${esc(itemText(item))}</th><td>${esc(rightById.get(String(q.answer?.[itemId(item)])) || 'No match')}</td></tr>`).join('')}</tbody></table>`;
  } else if (type === 'coding') {
    const languageNames = { cpp: 'C++', python: 'Python', java: 'Java', integrative: 'Integrative', xml: 'XML',
      csharp: 'C#', vbnet: 'VB.NET', javascript: 'JavaScript', html: 'HTML', css: 'CSS' };
    const language = q.config?.language === 'other'
      ? q.config?.customLanguageName || 'Other'
      : languageNames[q.config?.language] || q.config?.language || 'Python';
    const starter = String(q.config?.starterCode || '');
    paper = `<div class="code-head"><b>Language:</b> ${esc(language)}</div>${starter
      ? `<pre class="starter-code">${esc(starter)}</pre>` : ''}<div class="code-response">${printLines(8)}</div>`;
    const solution = answerList(q.answer).map((value) => String(value)).join('\n');
    answer = `${solution ? `<pre class="code-solution">${esc(solution)}</pre>` : '<p>No reference solution supplied.</p>'}<p><b>Language:</b> ${esc(language)}</p>`;
  } else if (type === 'paragraph') {
    const sentenceLimit = Number(q.config?.sentenceLimit || 0);
    const wordLimit = Number(q.config?.wordLimit || 0);
    const lineCount = Math.max(6, Math.min(24, sentenceLimit ? sentenceLimit * 2 : wordLimit ? Math.ceil(wordLimit / 8) : 12));
    const limits = [
      sentenceLimit ? `${sentenceLimit} sentence${sentenceLimit === 1 ? '' : 's'} maximum` : '',
      wordLimit ? `${wordLimit} words maximum` : '',
    ].filter(Boolean).join(' · ') || 'No response limit specified';
    paper = `<p class="response-hint">Response limit: ${esc(limits)}</p><div class="essay-lines">${printLines(lineCount)}</div>`;
    const expected = answerList(q.answer).map(esc);
    answer = `<div><b>Rubric / explanation:</b> ${esc(q.explanation || 'No rubric or explanation supplied.')}</div>${expected.length ? `<div class="reference-answer"><b>Reference response:</b> ${expected.join(' / ')}</div>` : ''}`;
  } else if (type === 'flowchart') {
    const nodes = q.config?.nodes || [];
    const edges = q.config?.edges || [];
    const nodeNames = new Map(nodes.map((node) => [itemId(node), itemText(node)]));
    const nodeList = nodes.map((node) => `<li>${esc(itemText(node))}</li>`).join('');
    const edgeList = edges.map((edge) => {
      const from = String(edge?.from ?? edge?.source ?? '');
      const to = String(edge?.to ?? edge?.target ?? '');
      return `<li>${esc(nodeNames.get(from) || from || '?')} → ${esc(nodeNames.get(to) || to || '?')}${edge?.label ? ` (${esc(edge.label)})` : ''}</li>`;
    }).join('');
    paper = `${nodeList || edgeList ? `<div class="flowchart-structure">${nodeList ? `<b>Provided nodes</b><ul>${nodeList}</ul>` : ''}${edgeList ? `<b>Provided connections</b><ul>${edgeList}</ul>` : ''}</div>` : ''}<div class="flowchart-box"><span>Draw the flowchart here</span></div>`;
    const expected = q.answer && typeof q.answer === 'object' ? JSON.stringify(q.answer, null, 2) : String(q.answer ?? '');
    answer = `<pre class="flowchart-key">${esc(expected || 'No expected flow supplied.')}</pre>`;
  } else if (type === 'fill_blanks' || type === 'fill_in_the_blanks') {
    paper = `<p class="response-hint">Fill in the blank.</p><p class="answer-blank">Answer: <span>________________________________</span></p>`;
    answer = `<ol>${answerList(q.answer).map((value) => `<li>${esc(value)}</li>`).join('')}</ol>`;
  } else if (type === 'ordering') {
    const items = q.config?.items || [];
    const slots = Math.max(2, Math.min(24, answerList(q.answer).length));
    paper = `<div class="ordering-bank"><b>Items to arrange</b><ul>${items.map((item) => `<li>${esc(itemText(item))}</li>`).join('')}</ul></div><ol class="ordering-slots">${Array.from({ length: slots }, () => '<li><span>____________________________</span></li>').join('')}</ol>`;
    answer = `<ol>${answerList(q.answer).map((value) => `<li>${esc(value)}</li>`).join('')}</ol>`;
  } else if (type === 'enumeration') {
    const count = Math.max(3, Math.min(20, answerList(q.answer).length));
    paper = `<ol class="enumeration-lines">${Array.from({ length: count }, () => '<li><span>____________________________</span></li>').join('')}</ol>`;
    answer = `<ol>${answerList(q.answer).map((value) => `<li>${esc(value)}</li>`).join('')}</ol>`;
  } else {
    paper = `<div class="short-answer-lines">${printLines(type === 'short_answer' ? 3 : 1)}</div>`;
    answer = `<ul>${answerList(q.answer).map((value) => `<li>${esc(value)}</li>`).join('')}</ul>`;
  }

  const explanation = key && q.explanation
    ? `<div class="explanation"><b>Explanation / rubric:</b> ${esc(q.explanation)}</div>`
    : '';
  const contents = key
    ? `<div class="key-answer"><b>Answer:</b> ${answer}</div>${explanation}`
    : paper;
  return `<li class="item type-${typeClass}"><div class="q"><b>${index + 1}.</b> ${prompt} ${points}</div>${contents}</li>`;
}

// ---------- Printable individualized papers ----------
router.get('/exams/:id/print', wrap(async (req, res) => {
  const exam = await loadExam(req.user, req.params.id);
  const key = req.query.key === '1';
  const studentId = req.query.student_id ? intParam(req.query.student_id, 'student_id') : null;
  const students = await db.query(
    `SELECT st.id, st.student_no, st.full_name, sec.name AS section_name, c.code AS course_code
     FROM enrollments en JOIN students st ON st.id = en.student_id
     JOIN sections sec ON sec.id = en.section_id JOIN courses c ON c.id = sec.course_id
     WHERE en.section_id = $1 AND ($2::int IS NULL OR st.id = $2) ORDER BY st.full_name`, [exam.section_id, studentId]);
  if (!students.length) throw notFound('No students found');
  const questions = await attempts.getExamQuestions(exam.id);
  const byId = new Map(questions.map((q) => [q.id, q]));
  const existing = new Map((await db.query('SELECT student_id, seed, layout FROM attempts WHERE exam_id = $1', [exam.id])).map((a) => [a.student_id, a]));

  const pages = students.map((s) => {
    const att = existing.get(s.id);
    // Same layout the student sees online when an attempt exists; otherwise a deterministic print-only layout.
    const seed = att ? att.seed : makeSeed(`print:${exam.id}:${s.id}`);
    const layout = att?.layout || attempts.buildLayout(exam, questions, seed);
    const paperId = sha256(`${seed}:${exam.id}:${s.id}`).slice(0, 10).toUpperCase();
    const wm = `${esc(s.full_name)} · ${esc(s.student_no)} · ${paperId}`;
    const items = layout.map((l, i) => printableQuestion(byId.get(l.q), l, i, key)).join('');
    return `<section class="page">
      ${[1, 2, 3, 4, 5, 6].map((n) => `<div class="wm wm${n}">${wm}</div>`).join('')}
      <header><h1>${esc(exam.title)}${key ? ' — ANSWER KEY' : ''}</h1>
        <table><tr><td>Name: <b>${esc(s.full_name)}</b></td><td>Student ID: <b>${esc(s.student_no)}</b></td></tr>
        <tr><td>Course/Section: ${esc(s.course_code)} / ${esc(s.section_name)}</td><td>Paper ID: <b>${paperId}</b></td></tr></table>
        ${key ? '' : `<p class="ins">${esc(exam.instructions).replace(/\n/g, '<br>')}</p>`}</header>
      <ol class="items">${items}</ol></section>`;
  }).join('');

  await act(req, key ? 'print.answer_key' : 'print.papers', 'exam', exam.id, { students: students.length });
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(exam.title)}</title>
<link rel="stylesheet" href="/css/print.css"></head><body>
<div class="noprint"><button id="printBtn" type="button">Print / Save as PDF</button></div>${pages}
<script src="/js/print.js"></script></body></html>`);
}));

// ---------- Results ----------
async function resultRows(exam) {
  const rows = await db.query(
    `SELECT a.id, s.student_no, s.full_name, a.status, a.score, a.max_score, a.score_override, a.override_reason,
            a.suspicion, a.tab_switches, a.submitted_at, a.submit_reason,
            a.score_release_status,a.score_released_at,a.score_release_count
     FROM attempts a JOIN students s ON s.id = a.student_id WHERE a.exam_id = $1 ORDER BY s.full_name`, [exam.id]);
  return rows.map((r) => {
    const f = finalScore(r);
    const pct = r.max_score ? Math.round((f / r.max_score) * 1000) / 10 : null;
    return { ...r, final: f, percent: pct, passed: pct == null ? null : pct >= Number(exam.passing_score) };
  });
}

router.get('/exams/:id/results', wrap(async (req, res) => {
  const exam = await loadExam(req.user, req.params.id);
  const rows = await resultRows(exam);
  if (req.query.format === 'csv') {
    await act(req, 'report.export', 'exam', exam.id, { kind: 'results', format: 'csv' });
    return res.type('text/csv').attachment(`results-exam-${exam.id}.csv`).send(csv.stringify([
      ['student_no', 'name', 'status', 'score', 'max', 'percent', 'passed', 'override_reason', 'suspicion', 'tab_switches', 'submitted_at'],
      ...rows.map((r) => [r.student_no, r.full_name, r.status, r.final, r.max_score, r.percent, r.passed, r.override_reason, r.suspicion, r.tab_switches, r.submitted_at])]));
  }
  res.json({ passing: exam.passing_score, rows });
}));

router.put('/attempts/:aid/override', wrap(async (req, res) => {
  const { attempt, exam } = await loadAttempt(req.user, req.params.aid);
  if (attempt.status !== 'submitted') throw bad('Only submitted attempts can be overridden');
  const b = parse(z.object({ score: z.number().min(0).nullable(), reason: z.string().trim().min(3).max(300) }), req.body);
  if (b.score != null && b.score > attempt.max_score) throw bad(`Score cannot exceed ${attempt.max_score}`);
  await db.query('UPDATE attempts SET score_override = $2, override_reason = $3 WHERE id = $1', [attempt.id, b.score, b.reason]);
  await act(req, 'grade.override', 'attempt', attempt.id, { exam_id: exam.id, from: finalScore(attempt), to: b.score ?? attempt.score, reason: b.reason });
  res.json({ ok: true });
}));

// ---------- Item analysis ----------
router.get('/exams/:id/analytics', wrap(async (req, res) => {
  const exam = await loadExam(req.user, req.params.id);
  const rows = (await resultRows(exam)).filter((r) => r.status === 'submitted' && r.max_score);
  const pcts = rows.map((r) => r.percent).sort((a, b) => a - b);
  const n = pcts.length;
  const mean = n ? pcts.reduce((s, x) => s + x, 0) / n : 0;
  const sd = n ? Math.sqrt(pcts.reduce((s, x) => s + (x - mean) ** 2, 0) / n) : 0;
  const median = n ? (n % 2 ? pcts[(n - 1) / 2] : (pcts[n / 2 - 1] + pcts[n / 2]) / 2) : 0;
  const buckets = Array.from({ length: 10 }, (_, i) => ({ range: i === 9 ? '90-100' : `${i * 10}-${i * 10 + 9}`, count: 0 }));
  for (const p of pcts) buckets[Math.min(9, Math.floor(p / 10))].count++;

  const items = await db.query(
    `SELECT q.id, q.prompt, q.type, q.topic, q.difficulty, q.options, q.answer, q.points,
            count(an.attempt_id)::int AS answered, count(*) FILTER (WHERE an.is_correct)::int AS correct
     FROM exam_questions eq JOIN questions q ON q.id = eq.question_id
     LEFT JOIN answers an ON an.question_id = q.id AND an.attempt_id IN (SELECT id FROM attempts WHERE exam_id = $1 AND status = 'submitted')
     WHERE eq.exam_id = $1 GROUP BY q.id, eq.position ORDER BY eq.position`, [exam.id]);
  const picks = await db.query(
    `SELECT an.question_id, an.response->>'v' AS v, count(*)::int AS n FROM answers an
     JOIN attempts a ON a.id = an.attempt_id WHERE a.exam_id = $1 AND a.status = 'submitted' GROUP BY 1, 2`, [exam.id]);
  const pickMap = new Map(picks.map((p) => [`${p.question_id}:${p.v}`, p.n]));
  res.json({
    summary: {
      submitted: n, mean: Math.round(mean * 10) / 10, median, stdev: Math.round(sd * 10) / 10,
      high: n ? pcts[n - 1] : 0, low: n ? pcts[0] : 0, passRate: n ? Math.round((rows.filter((r) => r.passed).length / n) * 1000) / 10 : 0,
    },
    distribution: buckets,
    items: items.map((q) => ({
      id: q.id, prompt: q.prompt, type: q.type, topic: q.topic, difficulty: q.difficulty, points: q.points,
      answered: q.answered, correct: q.correct, accuracy: n ? Math.round((q.correct / n) * 1000) / 10 : null,
      choices: q.type === 'multiple_choice' || q.type === 'true_false'
        ? q.options.map((o) => ({ text: o.text, correct: String(q.answer) === o.id, count: pickMap.get(`${q.id}:${o.id}`) || 0 })) : undefined,
    })),
  });
}));

// ---------- Incident & integrity reports ----------
async function loadIncidents(exam, attemptId) {
  const as = await db.query(
    `SELECT a.*, s.student_no, s.full_name FROM attempts a JOIN students s ON s.id = a.student_id
     WHERE a.exam_id = $1 AND ($2::uuid IS NULL OR a.id = $2) ORDER BY a.suspicion DESC, s.full_name`, [exam.id, attemptId || null]);
  const ids = as.map((a) => a.id);
  const evs = ids.length ? await db.query('SELECT * FROM events WHERE attempt_id = ANY($1::uuid[]) ORDER BY created_at, id', [ids]) : [];
  const by = new Map(ids.map((i) => [i, []]));
  evs.forEach((e) => by.get(e.attempt_id).push(e));
  return as.map((a) => ({ ...a, events: by.get(a.id) }));
}

router.get('/exams/:id/incidents', wrap(async (req, res) => {
  const exam = await loadExam(req.user, req.params.id);
  let attemptId = null;
  if (req.query.attempt) attemptId = (await loadAttempt(req.user, req.query.attempt)).attempt.id;
  const data = await loadIncidents(exam, attemptId);
  const format = String(req.query.format || 'json');
  if (format !== 'json') await act(req, 'report.export', 'exam', exam.id, { kind: 'incidents', format, attempt: attemptId });
  const name = `incidents-exam-${exam.id}`;
  if (format === 'xml') {
    const out = xml.incidentReportToXml(exam, data);
    await xml.validate(out, 'incident-report'); // never emit a document that violates our own schema
    return res.type('application/xml').attachment(`${name}.xml`).send(out);
  }
  if (format === 'csv') {
    const rows = [['student_no', 'name', 'ip', 'user_agent', 'attempt_status', 'suspicion', 'event_time', 'event_type', 'severity', 'weight', 'detail']];
    for (const a of data) {
      if (!a.events.length) rows.push([a.student_no, a.full_name, a.ip, a.user_agent, a.status, a.suspicion]);
      for (const e of a.events) rows.push([a.student_no, a.full_name, a.ip, a.user_agent, a.status, a.suspicion, e.created_at, e.type, e.severity, e.weight, e.detail]);
    }
    return res.type('text/csv').attachment(`${name}.csv`).send(csv.stringify(rows));
  }
  if (format === 'pdf') {
    res.type('application/pdf').attachment(`${name}.pdf`);
    return incidentPdf(res, exam, data);
  }
  res.json(data.map(({ layout, seed, token_jti, fp_hash, ...rest }) => rest));
}));

module.exports = router;
