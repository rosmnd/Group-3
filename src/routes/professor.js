const router = require('express').Router();
const { z } = require('zod');
const db = require('../db');
const audit = require('../services/audit');
const attempts = require('../services/attempts');
const monitor = require('../services/monitor');
const rules = require('../services/rules');
const xml = require('../lib/xml');
const csv = require('../lib/csv');
const { normalizeQuestion } = require('../lib/questionModel');
const { randomCode } = require('../lib/crypto');
const { wrap, parse, bad, notFound, conflict, forbidden } = require('../lib/errors');
const { staffAuth, requireRole, clientIp } = require('../middleware/auth');
const { intParam, loadExam, loadAttempt, assertSection } = require('../middleware/access');

router.use(staffAuth, requireRole('professor', 'admin'));
const act = (req, action, entity, entityId, detail) => audit.log(req.user, action, entity, entityId, detail, clientIp(req));
const isAdmin = (req) => req.user.role === 'admin';

// ---------- Step 3: scoped dashboard and analytics ----------
router.get('/dashboard/summary', wrap(async (req, res) => {
  const ay = req.query.academicYear ? String(req.query.academicYear) : null;
  const sid = req.query.sectionId ? intParam(req.query.sectionId, 'sectionId') : null;
  if (sid) await assertSection(req.user, sid);

  const scopeParams = [isAdmin(req), req.user.id, ay, sid];
  const flagThreshold = (await rules.get()).scoring.flagThreshold;
  const sections = await db.one(
    `SELECT count(*)::int AS n FROM sections s JOIN terms t ON t.id=s.term_id
     WHERE ($1 OR s.professor_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR s.id=$4)`,
    scopeParams);
  const exams = await db.one(
    `SELECT count(*)::int AS n FROM exams e JOIN sections s ON s.id=e.section_id JOIN terms t ON t.id=s.term_id
     WHERE ($1 OR e.owner_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR e.section_id=$4)`,
    scopeParams);
  const students = await db.one(
    `SELECT count(DISTINCT en.student_id)::int AS n
     FROM enrollments en JOIN sections s ON s.id=en.section_id JOIN terms t ON t.id=s.term_id
     WHERE ($1 OR s.professor_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR s.id=$4)`,
    scopeParams);
  const attempts = await db.one(
    `SELECT count(*) FILTER (WHERE a.status='in_progress')::int AS active,
            count(*) FILTER (WHERE a.suspicion >= $5
              OR a.submit_reason IN ('max_tab_switches_exceeded','suspicion_threshold_exceeded'))::int AS flagged,
            count(*) FILTER (WHERE a.status='locked')::int AS locked,
            count(*) FILTER (WHERE a.status='submitted')::int AS submitted
     FROM attempts a JOIN exams e ON e.id=a.exam_id JOIN sections s ON s.id=e.section_id JOIN terms t ON t.id=s.term_id
     WHERE ($1 OR e.owner_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR e.section_id=$4)`,
    [...scopeParams, flagThreshold]);
  const savedExams = await db.query(
    `SELECT e.id,e.title,e.status,e.topic,e.section_id,s.name AS section_name,c.code AS course_code,t.academic_year,
            e.score_release_status,e.score_released_at
     FROM exams e JOIN sections s ON s.id=e.section_id JOIN terms t ON t.id=s.term_id JOIN courses c ON c.id=s.course_id
     WHERE ($1 OR e.owner_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR e.section_id=$4)
     ORDER BY e.created_at DESC LIMIT 100`,
    scopeParams);
  const enrolledStudents = await db.query(
    `SELECT DISTINCT st.id,st.student_no,st.full_name,s.id AS section_id,s.name AS section_name,
            c.code AS course_code,t.academic_year
     FROM enrollments en JOIN students st ON st.id=en.student_id
     JOIN sections s ON s.id=en.section_id JOIN terms t ON t.id=s.term_id JOIN courses c ON c.id=s.course_id
     WHERE ($1 OR s.professor_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR s.id=$4)
     ORDER BY st.full_name LIMIT 500`,
    scopeParams);
  res.json({
    filters: { academicYear: ay, sectionId: sid },
    summary: { totalExams: exams.n, activeSections: sections.n, enrolledStudents: students.n,
      activeAttempts: attempts.active, flaggedAttempts: attempts.flagged, lockedAttempts: attempts.locked,
      submittedAttempts: attempts.submitted },
    savedExams,
    enrolledStudents,
  });
}));

router.get('/analytics/flags', wrap(async (req, res) => {
  const ay = req.query.academicYear ? String(req.query.academicYear) : null;
  const sid = req.query.sectionId ? intParam(req.query.sectionId, 'sectionId') : null;
  if (sid) await assertSection(req.user, sid);
  const params = [isAdmin(req), req.user.id, ay, sid];
  const flagThreshold = (await rules.get()).scoring.flagThreshold;
  const analyticsParams = [...params, flagThreshold];
  const summary = await db.one(
    `SELECT count(DISTINCT a.id)::int AS total_attempts,
            count(DISTINCT a.id) FILTER (WHERE a.suspicion >= $5
              OR a.submit_reason IN ('max_tab_switches_exceeded','suspicion_threshold_exceeded'))::int AS flagged_attempts,
            count(DISTINCT a.id) FILTER (WHERE a.status='locked')::int AS locked_attempts,
            count(DISTINCT a.id) FILTER (WHERE a.status='submitted')::int AS submitted_attempts
     FROM sections s JOIN terms t ON t.id=s.term_id
     LEFT JOIN exams e ON e.section_id=s.id AND ($1 OR e.owner_id=$2)
     LEFT JOIN attempts a ON a.exam_id=e.id
     WHERE ($1 OR s.professor_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR s.id=$4)`,
    analyticsParams);
  const byAcademicYear = await db.query(
    `SELECT t.academic_year,t.name AS term_name,
            count(DISTINCT a.id)::int AS total_attempts,
            count(DISTINCT a.id) FILTER (WHERE a.suspicion >= $5
              OR a.submit_reason IN ('max_tab_switches_exceeded','suspicion_threshold_exceeded'))::int AS flagged_attempts,
            count(DISTINCT a.id) FILTER (WHERE a.status='locked')::int AS locked_attempts
     FROM sections s JOIN terms t ON t.id=s.term_id
     LEFT JOIN exams e ON e.section_id=s.id AND ($1 OR e.owner_id=$2)
     LEFT JOIN attempts a ON a.exam_id=e.id
     WHERE ($1 OR s.professor_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR s.id=$4)
     GROUP BY t.academic_year,t.name ORDER BY t.academic_year,t.name`,
    analyticsParams);
  const bySection = await db.query(
    `SELECT s.id AS section_id,s.name AS section_name,c.code AS course_code,
            t.academic_year,t.name AS term_name,
            count(DISTINCT a.id)::int AS total_attempts,
            count(DISTINCT a.id) FILTER (WHERE a.suspicion >= $5
              OR a.submit_reason IN ('max_tab_switches_exceeded','suspicion_threshold_exceeded'))::int AS flagged,
            count(DISTINCT a.id) FILTER (WHERE a.status='locked')::int AS locked,
            count(DISTINCT a.id) FILTER (WHERE a.status='submitted')::int AS submitted
     FROM sections s JOIN terms t ON t.id=s.term_id JOIN courses c ON c.id=s.course_id
     LEFT JOIN exams e ON e.section_id=s.id AND ($1 OR e.owner_id=$2)
     LEFT JOIN attempts a ON a.exam_id=e.id
     WHERE ($1 OR s.professor_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR s.id=$4)
     GROUP BY s.id,s.name,c.code,t.academic_year,t.name ORDER BY t.academic_year,s.name`,
    analyticsParams);
  const incidents = await db.query(
    `SELECT ev.severity,count(*)::int AS count
     FROM events ev JOIN attempts a ON a.id=ev.attempt_id JOIN exams e ON e.id=a.exam_id
     JOIN sections s ON s.id=e.section_id JOIN terms t ON t.id=s.term_id
     WHERE ($1 OR e.owner_id=$2) AND ($3::text IS NULL OR t.academic_year=$3)
       AND ($4::int IS NULL OR e.section_id=$4)
     GROUP BY ev.severity ORDER BY ev.severity`,
    params);
  res.json({ filters: { academicYear: ay, sectionId: sid }, flagThreshold, summary, byAcademicYear, bySection, incidents });
}));

// ---------- Sections ----------
router.get('/sections', wrap(async (req, res) => res.json(await db.query(
  `SELECT s.id, s.name, s.join_code, s.join_open, s.join_closed_at, s.professor_id, s.theme_color, s.background_pattern,
          u.full_name AS professor_name, t.name AS term_name, t.academic_year, t.end_date, c.code AS course_code, c.title AS course_title,
          (SELECT count(*)::int FROM enrollments en WHERE en.section_id = s.id) AS student_count
   FROM sections s JOIN terms t ON t.id = s.term_id JOIN courses c ON c.id = s.course_id LEFT JOIN users u ON u.id = s.professor_id
   WHERE ($1 OR s.professor_id = $2)
     AND ($3::text IS NULL OR t.academic_year = $3)
     AND ($4::int IS NULL OR s.id = $4)
   ORDER BY t.start_date DESC NULLS LAST, c.code, s.name`,
  [isAdmin(req), req.user.id, req.query.academicYear ? String(req.query.academicYear) : null,
   req.query.sectionId ? Number(req.query.sectionId) || null : null]))));

router.get('/terms', wrap(async (req, res) => res.json(await db.query(
  'SELECT id,name,academic_year,start_date,end_date FROM terms ORDER BY start_date DESC NULLS LAST, id DESC'))));

router.get('/courses', wrap(async (req, res) => res.json(await db.query(
  'SELECT id,code,title FROM courses ORDER BY code,title'))));

router.post('/courses', requireRole('professor'), wrap(async (req, res) => {
  const b = parse(z.object({
    code: z.string().trim().min(1).max(20),
    title: z.string().trim().min(1).max(120),
  }), req.body);
  if (await db.one('SELECT 1 FROM courses WHERE lower(code)=lower($1)', [b.code])) {
    throw conflict('A course with this code already exists');
  }
  const row = (await db.query(
    'INSERT INTO courses(code,title) VALUES ($1,$2) RETURNING id,code,title',
    [b.code, b.title]))[0];
  await act(req, 'course.create', 'course', row.id, b);
  res.status(201).json(row);
}));

router.post('/sections', wrap(async (req, res) => {
  const b = parse(z.object({
   term_id: z.number().int(),
   course_id: z.number().int().optional(),
   new_course_code: z.string().trim().max(20).optional(),
   new_course_title: z.string().trim().max(120).optional(),
   name: z.string().trim().min(1).max(40),
   theme_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#51aeb6'),
   background_pattern: z.enum(['grid','mesh','rings','waves']).default('grid'),
  }), req.body);
  if (!(await db.one('SELECT 1 FROM terms WHERE id=$1', [b.term_id]))) throw notFound('Term not found');
  let courseId = b.course_id;
  if (courseId) {
    if (!(await db.one('SELECT 1 FROM courses WHERE id=$1', [courseId]))) throw notFound('Course not found');
  } else {
    if (!b.new_course_code || !b.new_course_title) throw bad('Provide an existing course or a new course code and title');
    const existing = await db.one('SELECT id FROM courses WHERE lower(code)=lower($1)', [b.new_course_code]);
    if (existing) courseId = existing.id;
    else courseId = (await db.query(
      'INSERT INTO courses(code,title) VALUES ($1,$2) RETURNING id',
      [b.new_course_code,b.new_course_title]))[0].id;
  }
  const row = (await db.query(
   `INSERT INTO sections(term_id,course_id,name,professor_id,join_open,theme_color,background_pattern)
    VALUES ($1,$2,$3,$4,true,$5,$6)
    RETURNING id,name,term_id,course_id,professor_id,theme_color,background_pattern`,
   [b.term_id,courseId,b.name,req.user.id,b.theme_color,b.background_pattern]))[0];
  await act(req, 'section.create', 'section', row.id, { name: row.name, term_id: row.term_id, course_id: courseId });
  res.status(201).json(row);
}));

router.put('/sections/:id/appearance', wrap(async (req, res) => {
  const s = await assertSection(req.user, req.params.id);
  const b = parse(z.object({
    theme_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    background_pattern: z.enum(['grid','mesh','rings','waves']),
  }), req.body);
  const row = (await db.query(
    'UPDATE sections SET theme_color=$2,background_pattern=$3 WHERE id=$1 RETURNING theme_color,background_pattern',
    [s.id,b.theme_color,b.background_pattern]))[0];
  await act(req, 'section.appearance.update', 'section', s.id, row);
  res.json(row);
}));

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

router.post('/sections/:id/join-state', wrap(async (req, res) => {
  const s = await assertSection(req.user, req.params.id);
  const b = parse(z.object({ open: z.boolean() }), req.body);
  const rows = await db.query(
    `UPDATE sections SET join_open=$2, join_closed_at=CASE WHEN $2 THEN NULL ELSE now() END,
     join_closed_by=CASE WHEN $2 THEN NULL ELSE $3::int END
     WHERE id=$1 RETURNING id, join_open, join_closed_at`,
    [s.id, b.open, req.user.id]);
  await act(req, b.open ? 'section.join_opened' : 'section.join_closed', 'section', s.id, { open: b.open });
  res.json(rows[0]);
}));

// ---------- Question bank ----------
const qInput = z.object({
  type: z.string(), topic: z.string().max(60).optional(), difficulty: z.string().optional(), prompt: z.string().max(4000),
  points: z.number().optional(), options: z.array(z.object({ id: z.string().max(20).optional(), text: z.string().max(1000) })).max(10).optional(),
  answer: z.any(), explanation: z.string().max(4000).optional(), possibleAnswers: z.array(z.string().max(500)).max(20).optional(),
  matchMode: z.enum(['case_sensitive', 'case_insensitive', 'uppercase', 'lowercase']).optional(), sentenceMode: z.boolean().optional(),
  config: z.record(z.string(), z.any()).optional(),
  rows: z.array(z.object({ id: z.string().max(30).optional(), text: z.string().max(1000) })).max(30).optional(),
  columns: z.array(z.object({ id: z.string().max(30).optional(), text: z.string().max(1000) })).max(30).optional(),
  language: z.string().max(30).optional(), starterCode: z.string().max(10000).optional(), sentenceLimit: z.number().int().min(0).max(100).optional(), wordLimit: z.number().int().min(0).max(10000).optional(),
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
  `INSERT INTO questions(owner_id, type, topic, difficulty, prompt, points, options, answer, explanation, config)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
  [ownerId, q.type, q.topic, q.difficulty, q.prompt, q.points, JSON.stringify(q.options),
    JSON.stringify(q.answer), q.explanation, JSON.stringify(q.config)]);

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
    `UPDATE questions SET type=$2, topic=$3, difficulty=$4, prompt=$5, points=$6, options=$7, answer=$8, explanation=$9, config=$10 WHERE id=$1`,
    [qid, q.type, q.topic, q.difficulty, q.prompt, q.points, JSON.stringify(q.options),
      JSON.stringify(q.answer), q.explanation, JSON.stringify(q.config)]);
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
  score_release_mode: z.enum(['manual','automatic_after_submission']).default('manual'),
});
async function setExamQuestions(t, req, examId, ids, questionParts = {}, defaultPart = 'I.') {
  const uniq = [...new Set(ids)];
  if (uniq.length) {
    const ok = await t.query(
      `SELECT count(*)::int AS n FROM questions WHERE id = ANY($1::int[]) AND ($2 OR owner_id = $3)`, [uniq, isAdmin(req), req.user.id]);
    if (ok[0].n !== uniq.length) throw bad('One or more questions were not found');
  }
  await t.query('DELETE FROM exam_questions WHERE exam_id = $1', [examId]);
  for (let i = 0; i < uniq.length; i++) {
    const part = questionParts[String(uniq[i])] || defaultPart;
    await t.query('INSERT INTO exam_questions(exam_id, question_id, position, part) VALUES ($1,$2,$3,$4)', [examId, uniq[i], i, part]);
  }
}

const examInput = examFields.extend({
  section_id: z.number().int(),
  question_ids: z.array(z.number().int()).max(500).default([]),
  question_parts: z.record(z.string(), z.string().trim().min(1).max(80)).default({}),
  parts: z.array(z.string().trim().min(1).max(80)).min(1).max(100).default(['I.']),
})
  .refine((e) => e.end_at > e.start_at, { message: 'End must be after start', path: ['end_at'] })
  .refine((e) => new Set(e.parts).size === e.parts.length, { message: 'Exam part names must be unique', path: ['parts'] })
  .refine((e) => e.question_ids.every((qid) => e.parts.includes(e.question_parts[String(qid)] || e.parts[0])),
    { message: 'Every question must belong to a listed exam part', path: ['question_parts'] });

router.get('/exams', wrap(async (req, res) => res.json(await db.query(
  `SELECT e.id, e.title, e.status, e.topic, e.published_at, e.created_at, e.start_at, e.end_at, e.duration_min, e.section_id, e.owner_id,
          s.name AS section_name, c.code AS course_code, c.title AS course_title, t.academic_year,
          (SELECT count(*)::int FROM exam_questions eq WHERE eq.exam_id = e.id) AS question_count,
          (SELECT count(*)::int FROM attempts a WHERE a.exam_id = e.id) AS attempt_count,
          (SELECT count(*)::int FROM attempts a WHERE a.exam_id = e.id AND a.status = 'in_progress') AS live_count,
          (SELECT count(*)::int FROM attempts a WHERE a.exam_id = e.id AND a.status = 'submitted') AS submitted_count
   FROM exams e JOIN sections s ON s.id = e.section_id JOIN terms t ON t.id=s.term_id JOIN courses c ON c.id = s.course_id
   WHERE ($1 OR e.owner_id = $2)
     AND ($3::text IS NULL OR t.academic_year=$3)
     AND ($4::int IS NULL OR e.section_id=$4)
   ORDER BY e.start_at DESC`,
  [isAdmin(req), req.user.id, req.query.academicYear ? String(req.query.academicYear) : null,
   req.query.sectionId ? Number(req.query.sectionId) || null : null]))));

router.post('/exams', wrap(async (req, res) => {
  const b = parse(examInput, req.body);
  await assertSection(req.user, b.section_id);
  const id = await db.tx(async (t) => {
    const row = (await t.query(
      `INSERT INTO exams(owner_id, section_id, title, instructions, start_at, end_at, duration_min, passing_score,
         max_tab_switches, max_suspicion, auto_action, shuffle_questions, shuffle_options, topic, score_release_mode)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
      [req.user.id, b.section_id, b.title, b.instructions, b.start_at, b.end_at, b.duration_min, b.passing_score,
        b.max_tab_switches, b.max_suspicion, b.auto_action, b.shuffle_questions, b.shuffle_options, b.topic || null,
        b.score_release_mode]))[0];
    await t.query('UPDATE exams SET parts=$2 WHERE id=$1', [row.id, JSON.stringify(b.parts)]);
    await setExamQuestions(t, req, row.id, b.question_ids, b.question_parts, b.parts[0]);
    return row.id;
  });
  await act(req, 'exam.create', 'exam', id, { title: b.title, section_id: b.section_id });
  res.status(201).json({ id });
}));

router.get('/exams/:id', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  const examQuestions = await db.query('SELECT question_id, part FROM exam_questions WHERE exam_id = $1 ORDER BY position', [e.id]);
  e.question_ids = examQuestions.map((r) => r.question_id);
  e.question_parts = Object.fromEntries(examQuestions.map((r) => [r.question_id, r.part]));
  e.parts = Array.isArray(e.parts) && e.parts.length ? e.parts : ['I.'];
  e.attempt_count = (await db.one('SELECT count(*)::int AS n FROM attempts WHERE exam_id = $1', [e.id])).n;
  res.json(e);
}));

router.put('/exams/:id', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  const b = parse(examInput, req.body);
  await assertSection(req.user, b.section_id);
  const hasAttempts = !!(await db.one('SELECT 1 FROM attempts WHERE exam_id = $1 LIMIT 1', [e.id]));
  if (hasAttempts) {
    const cur = (await db.query('SELECT question_id, part FROM exam_questions WHERE exam_id = $1', [e.id]));
    const nxt = [...new Set(b.question_ids)].sort();
    const currentIds = cur.map((r) => r.question_id).sort();
    const currentParts = Object.fromEntries(cur.map((r) => [r.question_id, r.part]));
    const nextParts = Object.fromEntries(nxt.map((qid) => [qid, b.question_parts[String(qid)] || 'I.']));
    const changedQuestionParts = nxt.some((qid) => currentParts[qid] !== nextParts[qid]);
    if (b.section_id !== e.section_id || currentIds.join() !== nxt.join() || changedQuestionParts ||
      JSON.stringify(e.parts || ['I.']) !== JSON.stringify(b.parts)) {
      throw conflict('Section, parts, and questions are locked once students have started');
    }
  }
  await db.tx(async (t) => {
    await t.query(
      `UPDATE exams SET section_id=$2, title=$3, instructions=$4, start_at=$5, end_at=$6, duration_min=$7, passing_score=$8,
         max_tab_switches=$9, max_suspicion=$10, auto_action=$11, shuffle_questions=$12, shuffle_options=$13, topic=$14, parts=$15,
         score_release_mode=$16 WHERE id=$1`,
      [e.id, b.section_id, b.title, b.instructions, b.start_at, b.end_at, b.duration_min, b.passing_score,
        b.max_tab_switches, b.max_suspicion, b.auto_action, b.shuffle_questions, b.shuffle_options, b.topic || null,
        JSON.stringify(b.parts), b.score_release_mode]);
    if (!hasAttempts) await setExamQuestions(t, req, e.id, b.question_ids, b.question_parts, b.parts[0]);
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

// ---------- Professor-scoped audit log ----------
router.get('/audit', wrap(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const before = Number(req.query.before) || 2147483647;
  const ay = req.query.academicYear ? String(req.query.academicYear) : null;
  const sid = req.query.sectionId ? intParam(req.query.sectionId, 'sectionId') : null;
  if (sid) await assertSection(req.user, sid);
  const params = [before, limit];
  if (isAdmin(req)) {
    return res.json(await db.query(
      `SELECT id,actor_id,actor_role,action,entity,entity_id,detail,ip,created_at,hash
       FROM audit_logs WHERE id<$1 ORDER BY id DESC LIMIT $2`, params));
  }
  res.json(await db.query(
    `WITH owned_sections AS (
       SELECT s.id,s.term_id FROM sections s WHERE s.professor_id=$3
     ), owned_exams AS (
       SELECT e.id,e.section_id
       FROM exams e JOIN sections s ON s.id=e.section_id
       WHERE e.owner_id=$3 AND s.professor_id=$3
     ), scoped_targets AS (
       SELECT al.id,s.id AS section_id
       FROM audit_logs al JOIN owned_sections s
         ON (al.entity='section' AND al.entity_id=s.id::text)
           OR al.detail->>'section_id'=s.id::text
       WHERE al.id<$1
       UNION
       SELECT al.id,e.section_id
       FROM audit_logs al JOIN owned_exams e
         ON (al.entity='exam' AND al.entity_id=e.id::text)
           OR al.detail->>'exam_id'=e.id::text
       WHERE al.id<$1
       UNION
       SELECT al.id,e.section_id
       FROM audit_logs al
       JOIN attempts at ON (al.entity='attempt' AND al.entity_id=at.id::text)
         OR al.detail->>'attempt_id'=at.id::text
       JOIN owned_exams e ON e.id=at.exam_id
       WHERE al.id<$1
       UNION
       SELECT al.id,s.id AS section_id
       FROM audit_logs al
       JOIN students st ON (al.entity='student' AND al.entity_id=st.id::text)
         OR al.detail->>'student_id'=st.id::text
       JOIN enrollments en ON en.student_id=st.id
       JOIN owned_sections s ON s.id=en.section_id
       WHERE al.id<$1
         AND (al.detail->>'section_id' IS NULL OR al.detail->>'section_id'=s.id::text)
     )
     SELECT al.id,al.actor_id,al.actor_role,al.action,al.entity,al.entity_id,al.detail,al.ip,al.created_at,al.hash
     FROM audit_logs al
     WHERE al.id<$1
       AND (al.actor_id=$3 OR EXISTS (SELECT 1 FROM scoped_targets st WHERE st.id=al.id))
       AND ($4::text IS NULL OR al.detail->>'academic_year'=$4::text
         OR EXISTS (
           SELECT 1 FROM scoped_targets st
           JOIN sections s ON s.id=st.section_id
           JOIN terms t ON t.id=s.term_id
           WHERE st.id=al.id AND t.academic_year=$4
         ))
       AND ($5::int IS NULL OR EXISTS (
         SELECT 1 FROM scoped_targets st WHERE st.id=al.id AND st.section_id=$5
       ))
     ORDER BY al.id DESC LIMIT $2`,
    [before, limit, req.user.id, ay, sid]));
}));

// ---------- Editable templated exam upload ----------
function templateQuestion(raw, index) {
  const type = String(raw.type || raw.question_type || 'multiple_choice').trim();
  const prompt = raw.prompt || raw.question || '';
  const explanation = raw.explanation || raw.rationale || '';
  const points = Number(raw.points ?? 1);
  const topic = raw.topic || 'Imported';
  const difficulty = raw.difficulty || 'medium';
  if (type === 'multiple_choice') {
    let options = [];
    if (Array.isArray(raw.options)) options = raw.options;
    else if (typeof raw.options === 'string') options = raw.options.split('|').map((text, i) => ({ id: `o${i+1}`, text: text.trim() })).filter((o) => o.text);
    const answer = raw.answer || raw.correctAnswer || raw.correct_answer || '';
    const ans = typeof answer === 'number' ? options[answer]?.id : options.find((o) => o.text === answer)?.id || answer;
    return normalizeQuestion({ type, prompt, points, topic, difficulty, options, answer: ans, explanation });
  }
  if (type === 'true_false') {
    const answer = String(raw.answer ?? raw.correctAnswer ?? 'true').toLowerCase() === 'true';
    return normalizeQuestion({ type, prompt, points, topic, difficulty, answer, explanation });
  }
  if (type === 'identification') {
    return normalizeQuestion({
      type, prompt, points, topic, difficulty, explanation,
      answer: raw.answer || raw.correctAnswer || '',
      possibleAnswers: String(raw.possibleAnswers || raw.alternate_answers || '').split('|').filter(Boolean),
      matchMode: raw.matchMode || raw.caseMode || 'case_insensitive',
      sentenceMode: raw.sentenceMode === true || String(raw.sentenceMode).toLowerCase() === 'true',
    });
  }
  if (type === 'paragraph') {
    return normalizeQuestion({
      type, prompt, points, topic, difficulty, explanation,
      answer: [], config: {
        sentenceLimit: Number(raw.sentenceLimit ?? raw.sentence_limit ?? 0),
        wordLimit: Number(raw.wordLimit ?? raw.word_limit ?? 0),
      },
    });
  }
  if (type === 'grid') {
    const rows = Array.isArray(raw.rows) ? raw.rows : String(raw.rows || '').split('|').filter(Boolean).map((text,i) => ({id:`r${i+1}`,text}));
    const columns = Array.isArray(raw.columns) ? raw.columns : String(raw.columns || '').split('|').filter(Boolean).map((text,i) => ({id:`c${i+1}`,text}));
    let answer = raw.answer || {};
    if (typeof answer === 'string') { try { answer = JSON.parse(answer); } catch { answer = {}; } }
    return normalizeQuestion({ type, prompt, points, topic, difficulty, explanation, config:{rows,columns}, answer });
  }
  if (type === 'matching') {
    const left = Array.isArray(raw.left) ? raw.left : String(raw.left || '').split('|').filter(Boolean).map((text,i)=>({id:`l${i+1}`,text}));
    const right = Array.isArray(raw.right) ? raw.right : String(raw.right || '').split('|').filter(Boolean).map((text,i)=>({id:`r${i+1}`,text}));
    let answer = raw.answer || {};
    if (typeof answer === 'string') { try { answer=JSON.parse(answer); } catch { answer={}; } }
    return normalizeQuestion({ type,prompt,points,topic,difficulty,explanation,config:{left,right},answer });
  }
  if (type === 'fill_blanks' || type === 'enumeration') {
    const answer = String(raw.answer || raw.correctAnswer || '').split('|').filter(Boolean);
    return normalizeQuestion({ type,prompt,points,topic,difficulty,explanation,answer });
  }
  if (type === 'ordering') {
    const answer = String(raw.answer || raw.correctOrder || '').split('|').filter(Boolean);
    return normalizeQuestion({ type,prompt,points,topic,difficulty,explanation,answer });
  }
  if (type === 'coding') {
    return normalizeQuestion({ type, prompt, points, topic, difficulty, explanation,
      language: raw.language || 'python', starterCode: raw.starterCode || '',
      answer: String(raw.answer || raw.expectedCode || '').trim() ? [raw.answer || raw.expectedCode] : [] });
  }
  if (type === 'flowchart') {
    let answer = raw.answer || {}, config = raw.config || {};
    if (typeof answer === 'string') { try { answer = JSON.parse(answer); } catch { answer = {}; } }
    if (typeof config === 'string') { try { config = JSON.parse(config); } catch { config = {}; } }
    return normalizeQuestion({ type, prompt, points, topic, difficulty, explanation, config, answer });
  }
  return normalizeQuestion({ type:'short_answer', prompt, points, topic, difficulty, explanation,
    answer: String(raw.answer || raw.correctAnswer || '').split('|').filter(Boolean) });
}

router.post('/templates/extract', wrap(async (req, res) => {
  const b = parse(z.object({
    format: z.enum(['json','csv','text','xml']).default('json'),
    data: z.string().min(1).max(2*1024*1024),
  }), req.body);
  let raw = [];
  if (b.format === 'json') {
    let parsed;
    try { parsed = JSON.parse(b.data); } catch { throw bad('Template JSON is invalid'); }
    raw = Array.isArray(parsed) ? parsed : parsed.questions;
    if (!Array.isArray(raw)) throw bad('Template JSON must contain a questions array');
  } else if (b.format === 'csv') {
    raw = csv.parseObjects(b.data);
  } else if (b.format === 'xml') {
    const result = await xml.questionBankFromXml(b.data);
    raw = result;
  } else {
    raw = b.data.split(/\n\s*\n/).map((block, i) => {
      const lines = block.split(/\n/).map((x) => x.trim()).filter(Boolean);
      return { prompt: lines[0] || `Question ${i+1}`, answer: lines.slice(1).join(' ') };
    }).filter((x) => x.prompt);
  }
  if (raw.length > 500) throw bad('Template contains too many questions (max 500)');
  const questions = raw.map(templateQuestion);
  res.json({ extracted: questions.length, questions });
}));

router.post('/templates/save', wrap(async (req, res) => {
  const b = parse(z.object({
    section_id: z.number().int().nullable().optional(),
    create_exam: z.boolean().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    instructions: z.string().max(8000).optional(),
    start_at: z.coerce.date().optional(),
    end_at: z.coerce.date().optional(),
    duration_min: z.number().int().min(1).max(600).optional(),
    passing_score: z.number().min(0).max(100).optional(),
    questions: z.array(z.record(z.string(), z.any())).min(1).max(500),
  }), req.body);
  if (b.section_id) await assertSection(req.user, b.section_id);
  const normalized = b.questions.map(templateQuestion);
  const id = await db.tx(async (t) => {
    const qids = [];
    for (const q of normalized) {
      const row = (await insertQuestion(t, req.user.id, q))[0];
      qids.push(row.id);
    }
    if (!b.create_exam) return null;
    if (!b.section_id || !b.title || !b.start_at || !b.end_at) throw bad('Exam save requires section, title, start and end');
    if (b.end_at <= b.start_at) throw bad('End must be after start');
    const exam = (await t.query(
      `INSERT INTO exams(owner_id,section_id,title,instructions,start_at,end_at,duration_min,passing_score,
        max_tab_switches,max_suspicion,auto_action,shuffle_questions,shuffle_options,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,3,100,'submit',true,true,'draft') RETURNING id`,
      [req.user.id,b.section_id,b.title,b.instructions||'',b.start_at,b.end_at,b.duration_min||30,b.passing_score||60]))[0];
    for (let i=0;i<qids.length;i++) await t.query('INSERT INTO exam_questions(exam_id,question_id,position) VALUES($1,$2,$3)',[exam.id,qids[i],i]);
    return exam.id;
  });
  await act(req, b.create_exam ? 'exam.template_import' : 'question.template_import', b.create_exam?'exam':'question_bank', id, {count:normalized.length});
  res.status(201).json({ examId:id, imported:normalized.length });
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

router.post('/exams/:id/release-scores', wrap(async (req, res) => {
  const e = await loadExam(req.user, req.params.id);
  const b = parse(z.object({ resend: z.boolean().optional() }), req.body || {});
  const submitted = await db.query(
    `SELECT id FROM attempts WHERE exam_id=$1 AND status='submitted'`,
    [e.id]);
  await db.tx(async (t) => {
    await t.query(
      `UPDATE exams SET score_release_status='released',score_released_at=now(),score_released_by=$2 WHERE id=$1`,
      [e.id,req.user.id]);
    await t.query(
      `UPDATE attempts SET score_release_status='released',score_released_at=now(),score_released_by=$2,
       score_release_count=score_release_count+1
       WHERE exam_id=$1 AND status='submitted'`,
      [e.id,req.user.id]);
  });
  await act(req,b.resend?'score.resend':'score.release','exam',e.id,{attempts:submitted.length,resend:!!b.resend});
  res.json({ released:submitted.length,resend:!!b.resend });
}));

router.post('/exams/:id/resend-scores', wrap(async (req, res) => {
  req.body = { resend:true };
  const e = await loadExam(req.user, req.params.id);
  const submitted = await db.query(`SELECT id FROM attempts WHERE exam_id=$1 AND status='submitted'`,[e.id]);
  await db.tx(async (t) => {
    await t.query(`UPDATE exams SET score_release_status='released',score_released_at=now(),score_released_by=$2 WHERE id=$1`,[e.id,req.user.id]);
    await t.query(`UPDATE attempts SET score_release_status='released',score_released_at=now(),score_released_by=$2,score_release_count=score_release_count+1 WHERE exam_id=$1 AND status='submitted'`,[e.id,req.user.id]);
  });
  await act(req,'score.resend','exam',e.id,{attempts:submitted.length,resend:true});
  res.json({ released:submitted.length,resend:true });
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
