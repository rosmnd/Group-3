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
    const items = layout.map((l, i) => {
      const q = byId.get(l.q);
      const opts = new Map(q.options.map((o) => [o.id, o.text]));
      let body = '', ans = '';
      if (q.type === 'multiple_choice' || q.type === 'true_false') {
        body = '<ol class="opts">' + l.o.map((oid, k) => `<li><span class="box"></span>${String.fromCharCode(65 + k)}. ${esc(opts.get(oid))}</li>`).join('') + '</ol>';
        const k = l.o.indexOf(String(q.answer));
        ans = `${String.fromCharCode(65 + k)}. ${esc(opts.get(String(q.answer)))}`;
      } else {
        body = '<div class="line"></div>' + (q.type === 'short_answer' ? '<div class="line"></div><div class="line"></div>' : '');
        ans = q.answer.map(esc).join(' / ');
      }
      return key
        ? `<li class="item"><b>${i + 1}.</b> ${ans} <span class="pts">(${q.points} pt)</span></li>`
        : `<li class="item"><div class="q">${esc(q.prompt)} <span class="pts">(${q.points} pt)</span></div>${body}</li>`;
    }).join('');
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
            a.suspicion, a.tab_switches, a.submitted_at, a.submit_reason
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
