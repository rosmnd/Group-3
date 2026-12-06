const router = require('express').Router();
const { z } = require('zod');
const db = require('../db');
const audit = require('../services/audit');
const attempts = require('../services/attempts');
const monitor = require('../services/monitor');
const xml = require('../lib/xml');
const { normalizeQuestion } = require('../lib/questionModel');
const { randomCode } = require('../lib/crypto');
const { wrap, parse, bad, notFound, conflict, forbidden } = require('../lib/errors');
const { staffAuth, requireRole, clientIp } = require('../middleware/auth');
const { intParam, loadExam, loadAttempt, assertSection } = require('../middleware/access');

router.use(staffAuth, requireRole('professor', 'admin'));
const act = (req, action, entity, entityId, detail) => audit.log(req.user, action, entity, entityId, detail, clientIp(req));
const isAdmin = (req) => req.user.role === 'admin';

// ---------- Sections ----------
router.get('/sections', wrap(async (req, res) => res.json(await db.query(
  `SELECT s.id, s.name, s.join_code, s.professor_id, u.full_name AS professor_name, t.name AS term_name, c.code AS course_code, c.title AS course_title,
          (SELECT count(*)::int FROM enrollments en WHERE en.section_id = s.id) AS student_count
   FROM sections s JOIN terms t ON t.id = s.term_id JOIN courses c ON c.id = s.course_id LEFT JOIN users u ON u.id = s.professor_id
   WHERE ($1 OR s.professor_id = $2) ORDER BY t.start_date DESC NULLS LAST, c.code, s.name`, [isAdmin(req), req.user.id]))));

router.get('/sections/:id/students', wrap(async (req, res) => {
  await assertSection(req.user, req.params.id);
  res.json(await db.query('SELECT st.id, st.student_no, st.full_name FROM enrollments en JOIN students st ON st.id = en.student_id WHERE en.section_id = $1 ORDER BY st.full_name', [req.params.id]));
}));

router.post('/sections/:id/reset-code', wrap(async (req, res) => {
  const s = await assertSection(req.user, req.params.id);
  const rows = await db.query(
    "UPDATE sections SET join_code = upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7)) WHERE id = $1 RETURNING join_code", [s.id]);
  await act(req, 'section.reset_join_code', 'section', s.id, {});
  res.json(rows[0]);
}));

// ---------- Question bank ----------
const qInput = z.object({
  type: z.string(), topic: z.string().max(60).optional(), difficulty: z.string().optional(), prompt: z.string().max(4000),
  points: z.number().optional(), options: z.array(z.object({ id: z.string().max(20).optional(), text: z.string().max(1000) })).max(10).optional(),
  answer: z.any(),
});

const questionOwnerClause = (req) => (isAdmin(req) ? ['TRUE', []] : ['owner_id = $1', [req.user.id]]);

router.get('/questions', wrap(async (req, res) => {
  const [clause, params] = questionOwnerClause(req);
  const where = [clause];
  for (const f of ['topic', 'difficulty', 'type']) if (req.query[f]) { params.push(String(req.query[f])); where.push(`${f} = $${params.length}`); }
  if (req.query.q) { params.push(`%${String(req.query.q).replace(/[%_\\]/g, '\\$&').slice(0, 80)}%`); where.push(`prompt ILIKE $${params.length}`); }
  res.json(await db.query(`SELECT * FROM questions WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 1000`, params));
}));

async function assertQuestionEditable(req, qid) {
  const q = await db.one('SELECT * FROM questions WHERE id = $1', [qid]);
  if (!q) throw notFound('Question not found');
  if (!isAdmin(req) && q.owner_id !== req.user.id) throw forbidden('Not your question');
  const used = await db.one(
    `SELECT 1 FROM exam_questions eq JOIN attempts a ON a.exam_id = eq.exam_id WHERE eq.question_id = $1 LIMIT 1`, [qid]);
  return { q, locked: !!used };
}

const insertQuestion = (t, ownerId, q) => t.query(
  `INSERT INTO questions(owner_id, type, topic, difficulty, prompt, points, options, answer) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
  [ownerId, q.type, q.topic, q.difficulty, q.prompt, q.points, JSON.stringify(q.options), JSON.stringify(q.answer)]);

router.post('/questions', wrap(async (req, res) => {
  const q = normalizeQuestion(parse(qInput, req.body));
  const row = (await insertQuestion(db, req.user.id, q))[0];
  await act(req, 'question.create', 'question', row.id, { type: q.type, topic: q.topic });
  res.status(201).json(row);
}));

router.put('/questions/:id', wrap(async (req, res) => {
  const qid = intParam(req.params.id);
  const { locked } = await assertQuestionEditable(req, qid);
  if (locked) throw conflict('This question is used by an exam that already has attempts');
  const q = normalizeQuestion(parse(qInput, req.body));
  await db.query(
    `UPDATE questions SET type=$2, topic=$3, difficulty=$4, prompt=$5, points=$6, options=$7, answer=$8 WHERE id=$1`,
    [qid, q.type, q.topic, q.difficulty, q.prompt, q.points, JSON.stringify(q.options), JSON.stringify(q.answer)]);
  await act(req, 'question.update', 'question', qid, {});
  res.json({ ok: true });
}));

router.delete('/questions/:id', wrap(async (req, res) => {
  const qid = intParam(req.params.id);
  const { locked } = await assertQuestionEditable(req, qid);
  if (locked) throw conflict('This question is used by an exam that already has attempts');
  await db.query('DELETE FROM questions WHERE id = $1', [qid]); // FK RESTRICT blocks if still on an exam
  await act(req, 'question.delete', 'question', qid, {});
  res.json({ ok: true });
}));

router.get('/questions/export', wrap(async (req, res) => {
  const [clause, params] = questionOwnerClause(req);
  const where = [clause];
  for (const f of ['topic', 'difficulty']) if (req.query[f]) { params.push(String(req.query[f])); where.push(`${f} = $${params.length}`); }
  const qs = await db.query(`SELECT * FROM questions WHERE ${where.join(' AND ')} ORDER BY id`, params);
  await act(req, 'question.export', 'question_bank', null, { count: qs.length });
  res.type('application/xml').attachment('atlas-question-bank.xml').send(xml.questionBankToXml(qs));
}));

router.post('/questions/import', wrap(async (req, res) => {
  const { xml: text } = parse(z.object({ xml: z.string().min(1).max(2 * 1024 * 1024) }), req.body);
  const qs = await xml.questionBankFromXml(text);
  await db.tx(async (t) => { for (const q of qs) await insertQuestion(t, req.user.id, q); });
  await act(req, 'question.import_xml', 'question_bank', null, { count: qs.length });
  res.status(201).json({ imported: qs.length });
}));

router.get('/topics', wrap(async (req, res) => {
  const [clause, params] = questionOwnerClause(req);
  res.json((await db.query(`SELECT DISTINCT topic FROM questions WHERE ${clause} ORDER BY topic`, params)).map((r) => r.topic));
}));

// ---------- Exams ----------
const examFields = z.object({
  title: z.string().trim().min(1).max(200), instructions: z.string().max(8000).default(''), topic: z.string().trim().max(60).nullish(),
  start_at: z.coerce.date(), end_at: z.coerce.date(),
  duration_min: z.number().int().min(1).max(600), passing_score: z.number().min(0).max(100),
  max_tab_switches: z.number().int().min(0).max(100), max_suspicion: z.number().int().min(1).max(10000),
  auto_action: z.enum(['none', 'lock', 'submit']), shuffle_questions: z.boolean(), shuffle_options: z.boolean(),
});
const examInput = examFields.extend({ section_id: z.number().int(), question_ids: z.array(z.number().int()).max(500).default([]) })
  .refine((e) => e.end_at > e.start_at, { message: 'End must be after start', path: ['end_at'] });

async function setExamQuestions(t, req, examId, ids) {
  const uniq = [...new Set(ids)];
  if (uniq.length) {
    const ok = await t.query(
      `SELECT count(*)::int AS n FROM questions WHERE id = ANY($1::int[]) AND ($2 OR owner_id = $3)`, [uniq, isAdmin(req), req.user.id]);
    if (ok[0].n !== uniq.length) throw bad('One or more questions were not found');
  }
  await t.query('DELETE FROM exam_questions WHERE exam_id = $1', [examId]);
  for (let i = 0; i < uniq.length; i++) await t.query('INSERT INTO exam_questions(exam_id, question_id, position) VALUES ($1,$2,$3)', [examId, uniq[i], i]);
}

router.get('/exams', wrap(async (req, res) => res.json(await db.query(
  `SELECT e.id, e.title, e.status, e.topic, e.published_at, e.created_at, e.start_at, e.end_at, e.duration_min, e.section_id, e.owner_id,
          s.name AS section_name, c.code AS course_code,
          (SELECT count(*)::int FROM exam_questions eq WHERE eq.exam_id = e.id) AS question_count,
          (SELECT count(*)::int FROM attempts a WHERE a.exam_id = e.id) AS attempt_count,
          (SELECT count(*)::int FROM attempts a WHERE a.exam_id = e.id AND a.status = 'in_progress') AS live_count,
          (SELECT count(*)::int FROM attempts a WHERE a.exam_id = e.id AND a.status = 'submitted') AS submitted_count
   FROM exams e JOIN sections s ON s.id = e.section_id JOIN courses c ON c.id = s.course_id
   WHERE ($1 OR e.owner_id = $2) ORDER BY e.start_at DESC`, [isAdmin(req), req.user.id]))));

router.post('/exams', wrap(async (req, res) => {
  const b = parse(examInput, req.body);
  await assertSection(req.user, b.section_id);
  const id = await db.tx(async (t) => {
    const row = (await t.query(
      `INSERT INTO exams(owner_id, section_id, title, instructions, start_at, end_at, duration_min, passing_score,
         max_tab_switches, max_suspicion, auto_action, shuffle_questions, shuffle_options, topic)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [req.user.id, b.section_id, b.title, b.instructions, b.start_at, b.end_at, b.duration_min, b.passing_score,
        b.max_tab_switches, b.max_suspicion, b.auto_action, b.shuffle_questions, b.shuffle_options, b.topic || null]))[0];
    await setExamQuestions(t, req, row.id, b.question_ids);
    return row.id;
  });
  await act(req, 'exam.create', 'exam', id, { title: b.title, section_id: b.section_id });
  res.status(201).json({ id });
}));

router.get('/exams/:id', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  e.question_ids = (await db.query('SELECT question_id FROM exam_questions WHERE exam_id = $1 ORDER BY position', [e.id])).map((r) => r.question_id);
  e.attempt_count = (await db.one('SELECT count(*)::int AS n FROM attempts WHERE exam_id = $1', [e.id])).n;
  res.json(e);
}));

router.put('/exams/:id', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  const b = parse(examInput, req.body);
  await assertSection(req.user, b.section_id);
  const hasAttempts = !!(await db.one('SELECT 1 FROM attempts WHERE exam_id = $1 LIMIT 1', [e.id]));
  if (hasAttempts) {
    const cur = (await db.query('SELECT question_id FROM exam_questions WHERE exam_id = $1', [e.id])).map((r) => r.question_id).sort();
    const nxt = [...new Set(b.question_ids)].sort();
    if (b.section_id !== e.section_id || cur.join() !== nxt.join()) throw conflict('Section and questions are locked once students have started');
  }
  await db.tx(async (t) => {
    await t.query(
      `UPDATE exams SET section_id=$2, title=$3, instructions=$4, start_at=$5, end_at=$6, duration_min=$7, passing_score=$8,
         max_tab_switches=$9, max_suspicion=$10, auto_action=$11, shuffle_questions=$12, shuffle_options=$13, topic=$14 WHERE id=$1`,
      [e.id, b.section_id, b.title, b.instructions, b.start_at, b.end_at, b.duration_min, b.passing_score,
        b.max_tab_switches, b.max_suspicion, b.auto_action, b.shuffle_questions, b.shuffle_options, b.topic || null]);
    if (!hasAttempts) await setExamQuestions(t, req, e.id, b.question_ids);
  });
  await act(req, 'exam.update', 'exam', e.id, { title: b.title });
  res.json({ ok: true });
}));

router.post('/exams/:id/publish', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  const { published } = parse(z.object({ published: z.boolean() }), req.body);
  if (published && !(await db.one('SELECT 1 FROM exam_questions WHERE exam_id = $1 LIMIT 1', [e.id]))) throw bad('Add questions before publishing');
  await db.query('UPDATE exams SET status = $2, published_at = CASE WHEN $3 THEN COALESCE(published_at, now()) ELSE published_at END WHERE id = $1', [e.id, published ? 'published' : 'draft', published]);
  await act(req, published ? 'exam.publish' : 'exam.unpublish', 'exam', e.id, {});
  res.json({ ok: true });
}));

router.delete('/exams/:id', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  if (await db.one('SELECT 1 FROM attempts WHERE exam_id = $1 LIMIT 1', [e.id])) throw conflict('Exams with attempts cannot be deleted (audit retention)');
  await db.query('DELETE FROM exams WHERE id = $1', [e.id]);
  await act(req, 'exam.delete', 'exam', e.id, { title: e.title });
  res.json({ ok: true });
}));

router.get('/exams/:id/export', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  const qs = await attempts.getExamQuestions(e.id);
  await act(req, 'exam.export_xml', 'exam', e.id, {});
  res.type('application/xml').attachment(`atlas-exam-${e.id}.xml`).send(xml.examToXml(e, qs));
}));

router.post('/exams-import', wrap(async (req, res) => {
  const b = parse(z.object({ section_id: z.number().int(), xml: z.string().min(1).max(2 * 1024 * 1024) }), req.body);
  await assertSection(req.user, b.section_id);
  const { exam, questions } = await xml.examFromXml(b.xml);
  if (exam.end_at <= exam.start_at) throw bad('Schedule end must be after start');
  const parsed = parse(examFields, { ...exam });
  const id = await db.tx(async (t) => {
    const row = (await t.query(
      `INSERT INTO exams(owner_id, section_id, title, instructions, start_at, end_at, duration_min, passing_score,
         max_tab_switches, max_suspicion, auto_action, shuffle_questions, shuffle_options)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [req.user.id, b.section_id, parsed.title, parsed.instructions, parsed.start_at, parsed.end_at, parsed.duration_min, parsed.passing_score,
        parsed.max_tab_switches, parsed.max_suspicion, parsed.auto_action, parsed.shuffle_questions, parsed.shuffle_options]))[0];
    for (let i = 0; i < questions.length; i++) {
      const qid = (await insertQuestion(t, req.user.id, questions[i]))[0].id;
      await t.query('INSERT INTO exam_questions(exam_id, question_id, position) VALUES ($1,$2,$3)', [row.id, qid, i]);
    }
    return row.id;
  });
  await act(req, 'exam.import_xml', 'exam', id, { questions: questions.length });
  res.status(201).json({ id, questions: questions.length });
}));

// ---------- Class / exam codes ----------
router.get('/exams/:id/codes', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  res.json(await db.query('SELECT id, code, expires_at, revoked, created_at FROM exam_codes WHERE exam_id = $1 ORDER BY id DESC', [e.id]));
}));

router.post('/exams/:id/codes', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  if (e.status !== 'published') throw bad('Publish the exam before generating a code');
  const b = parse(z.object({ valid_minutes: z.number().int().min(1).max(60 * 24 * 14).optional() }), req.body || {});
  const sec = await db.one('SELECT c.code FROM sections s JOIN courses c ON c.id = s.course_id WHERE s.id = $1', [e.section_id]);
  // Codes are time-bound: never valid past the exam window.
  const cap = new Date(e.end_at).getTime();
  const expires = new Date(Math.min(cap, b.valid_minutes ? Date.now() + b.valid_minutes * 60000 : cap));
  if (expires <= new Date()) throw bad('The exam window has already closed');
  for (let i = 0; i < 5; i++) {
    const code = randomCode(sec.code);
    const row = (await db.query(
      `INSERT INTO exam_codes(exam_id, code, expires_at, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT (code) DO NOTHING RETURNING id, code, expires_at`,
      [e.id, code, expires, req.user.id]))[0];
    if (row) {
      await act(req, 'code.generate', 'exam', e.id, { code: row.code, expires_at: row.expires_at });
      return res.status(201).json(row);
    }
  }
  throw new Error('Could not allocate a unique code');
}));

router.post('/exams/:id/codes/:codeId/revoke', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  const rows = await db.query('UPDATE exam_codes SET revoked = TRUE WHERE id = $1 AND exam_id = $2 RETURNING code', [intParam(req.params.codeId), e.id]);
  if (!rows.length) throw notFound();
  await act(req, 'code.revoke', 'exam', e.id, { code: rows[0].code });
  res.json({ ok: true });
}));

// ---------- Live proctoring ----------
router.get('/exams/:id/live', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  res.json(await monitor.snapshot(e));
}));

router.post('/attempts/:aid/:action', wrap(async (req, res) => {
  const action = req.params.action;
  if (!['release', 'lock', 'unlock', 'submit'].includes(action)) throw notFound();
  const { attempt: a } = await loadAttempt(req.user, req.params.aid);
  const { note } = parse(z.object({ note: z.string().max(300).optional() }), req.body || {});
  if (action === 'release') {
    // Clears the session binding so the student can sign in again from another browser.
    if (a.status === 'submitted') throw conflict('Already submitted');
    await db.query('UPDATE attempts SET token_jti = NULL WHERE id = $1', [a.id]);
  } else if (action === 'lock') {
    if (!(await attempts.lock(a.id, 'locked_by_proctor'))) throw conflict('Attempt is not in progress');
  } else if (action === 'unlock') {
    const r = await db.query(
      `UPDATE attempts SET status='in_progress', submit_reason=NULL WHERE id=$1 AND status='locked' AND deadline_at > now() RETURNING id`, [a.id]);
    if (!r.length) throw conflict('Attempt cannot be unlocked');
    require('../ws/hub').toAttempt(a.id, { t: 'unlocked' });
  } else if (!(await attempts.finalize(a.id, 'submitted_by_proctor'))) throw conflict('Attempt is not active');
  await act(req, `attempt.${action}`, 'attempt', a.id, { exam_id: a.exam_id, note });
  require('../ws/hub').broadcast(a.exam_id, { t: 'refresh' });
  res.json({ ok: true });
}));

module.exports = router;
