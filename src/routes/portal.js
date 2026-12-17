// Student portal API (Classroom-style): account login, classes, join by class code, classwork, exam start.
const router = require('express').Router();
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const audit = require('../services/audit');
const attempts = require('../services/attempts');
const password = require('../lib/password');
const { ApiError, wrap, parse, notFound, conflict, forbidden, bad } = require('../lib/errors');
const {
  ACCOUNT_COOKIE, STUDENT_COOKIE, cookieOpts, clientIp, fingerprint, issueAccountSession, accountAuth, issueStudentSession,
} = require('../middleware/auth');
const { enterLimiter, enterIpLimiter, joinLimiter } = require('../middleware/security');

const MAX_FAILS = 5, LOCK_MIN = 15;
const me = (s) => ({ id: s.id, studentNo: s.student_no, fullName: s.full_name });

// ---------- Session ----------
router.post('/login', enterIpLimiter, enterLimiter, wrap(async (req, res) => {
  const b = parse(z.object({ studentNo: z.string().trim().min(1).max(40), password: z.string().min(1).max(200) }), req.body);
  const s = await db.one('SELECT * FROM students WHERE lower(student_no) = lower($1)', [b.studentNo]);
  if (s?.locked_until && new Date(s.locked_until) > new Date()) throw new ApiError(429, 'Account temporarily locked. Try again later.');
  let ok = false;
  if (s?.password_hash && s.active) ok = await password.verify(b.password, s.password_hash);
  else await password.dummyVerify(b.password);
  if (!ok) {
    if (s) {
      const lock = s.failed_logins + 1 >= MAX_FAILS;
      await db.query('UPDATE students SET failed_logins = $2, locked_until = $3 WHERE id = $1',
        [s.id, lock ? 0 : s.failed_logins + 1, lock ? new Date(Date.now() + LOCK_MIN * 60000) : null]);
    }
    throw new ApiError(401, 'Incorrect student ID or password');
  }
  await db.query('UPDATE students SET failed_logins = 0, locked_until = NULL, last_login = now() WHERE id = $1', [s.id]);
  const csrf = issueAccountSession(res, s);
  res.json({ student: me(s), csrf });
}));

router.post('/logout', (req, res) => { res.clearCookie(ACCOUNT_COOKIE, cookieOpts()); res.json({ ok: true }); });

router.use(accountAuth);

router.get('/me', (req, res) => res.json({ student: me(req.account), csrf: req.csrf }));

router.post('/password', wrap(async (req, res) => {
  const b = parse(z.object({ current: z.string().max(200), next: z.string().min(8).max(200) }), req.body);
  const s = await db.one('SELECT * FROM students WHERE id = $1', [req.account.id]);
  if (!(await password.verify(b.current, s.password_hash))) throw new ApiError(401, 'Current password is incorrect');
  await db.query('UPDATE students SET password_hash = $2, token_version = token_version + 1 WHERE id = $1', [s.id, await password.hash(b.next)]);
  res.clearCookie(ACCOUNT_COOKIE, cookieOpts());
  res.json({ ok: true });
}));

// ---------- Classes ----------
const CLASS_SQL = `
  SELECT s.id, s.name AS section, s.join_open, c.code AS course_code, c.title AS course_title, t.name AS term_name, t.academic_year,
         u.full_name AS professor_name, en.source
  FROM enrollments en JOIN sections s ON s.id = en.section_id JOIN courses c ON c.id = s.course_id
  JOIN terms t ON t.id = s.term_id LEFT JOIN users u ON u.id = s.professor_id`;

async function classFor(studentId, sectionId) {
  const c = await db.one(`${CLASS_SQL} WHERE en.student_id = $1 AND s.id = $2`, [studentId, sectionId]);
  if (!c) throw notFound('Class not found');
  return c;
}
const idParam = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw bad('Invalid id'); return n; };

router.get('/classes', wrap(async (req, res) => {
  res.json(await db.query(`${CLASS_SQL} WHERE en.student_id = $1 ORDER BY c.title, s.name`, [req.account.id]));
}));

router.post('/join', joinLimiter, wrap(async (req, res) => {
  const { code } = parse(z.object({ code: z.string().trim().min(3).max(20) }), req.body);
  const sec = await db.one(
    `SELECT s.id, s.join_open, s.course_id, COALESCE(t.academic_year,t.id::text) AS academic_year
     FROM sections s JOIN terms t ON t.id=s.term_id WHERE s.join_code=$1`,
    [code.toUpperCase().replace(/\s|-/g, '')]);
  if (!sec) throw notFound('Class not found. Check the code with your professor.');
  const exact = await db.one(
    'SELECT 1 FROM enrollments WHERE student_id=$1 AND section_id=$2',
    [req.account.id, sec.id]);
  if (!exact && !sec.join_open) throw forbidden('This class is closed and is not accepting new student joins.');
  if (!exact) {
    const duplicate = await db.one(
      `SELECT s.id, s.name
       FROM enrollments e JOIN sections s ON s.id=e.section_id JOIN terms t ON t.id=s.term_id
       WHERE e.student_id=$1 AND s.course_id=$2
         AND COALESCE(t.academic_year,t.id::text)=$3
         AND s.id<>$4 LIMIT 1`,
      [req.account.id, sec.course_id, sec.academic_year, sec.id]);
    if (duplicate) throw conflict('You are already enrolled in the same subject for this academic year. Choose a different subject or academic year.');
  }
  const ins = await db.query(
    `INSERT INTO enrollments(student_id, section_id, source) VALUES ($1,$2,'join') ON CONFLICT DO NOTHING RETURNING section_id`, [req.account.id, sec.id]);
  if (ins.length) await audit.log({ id: req.account.id, role: 'student' }, 'class.join', 'section', sec.id, { student_no: req.account.student_no }, clientIp(req));
  res.status(ins.length ? 201 : 200).json({ joined: !!ins.length, class: await classFor(req.account.id, sec.id) });
}));

router.delete('/classes/:id', wrap(async (req, res) => {
  const sid = idParam(req.params.id);
  const c = await classFor(req.account.id, sid);
  if (c.source !== 'join') throw conflict('This class was assigned by your administrator and cannot be removed.');
  if (await db.one('SELECT 1 FROM attempts a JOIN exams e ON e.id = a.exam_id WHERE a.student_id = $1 AND e.section_id = $2 LIMIT 1', [req.account.id, sid])) {
    throw conflict('You have exam attempts in this class, so it cannot be removed.');
  }
  await db.query('DELETE FROM enrollments WHERE student_id = $1 AND section_id = $2', [req.account.id, sid]);
  res.json({ ok: true });
}));

router.get('/classes/:id', wrap(async (req, res) => res.json(await classFor(req.account.id, idParam(req.params.id)))));

router.get('/classes/:id/people', wrap(async (req, res) => {
  const sid = idParam(req.params.id);
  const c = await classFor(req.account.id, sid);
  const mates = await db.query(
    `SELECT s.id, s.full_name FROM enrollments en JOIN students s ON s.id = en.student_id WHERE en.section_id = $1 AND s.active ORDER BY s.full_name`, [sid]);
  res.json({ teachers: c.professor_name ? [{ name: c.professor_name }] : [], students: mates.map((m) => ({ name: m.full_name, me: m.id === req.account.id })) });
}));

// ---------- Classwork ----------
function workStatus(x, now = Date.now()) {
  if (x.attempt_status === 'submitted') return 'submitted';
  if (x.attempt_status === 'in_progress' || x.attempt_status === 'locked') return 'in_progress';
  if (now < new Date(x.start_at).getTime()) return 'upcoming';
  if (now >= new Date(x.end_at).getTime()) return 'missed';
  return 'assigned';
}

const WORK_SQL = `
  SELECT e.id, e.title, e.topic, e.section_id, e.published_at, e.start_at, e.end_at, e.duration_min,
         a.status AS attempt_status, a.submitted_at, a.score_released_at, a.score_release_status,
         c.title AS course_title, c.code AS course_code, s.name AS section, u.full_name AS professor_name
  FROM exams e JOIN enrollments en ON en.section_id = e.section_id AND en.student_id = $1
  JOIN sections s ON s.id = e.section_id JOIN courses c ON c.id = s.course_id LEFT JOIN users u ON u.id = s.professor_id
  LEFT JOIN attempts a ON a.exam_id = e.id AND a.student_id = $1
  WHERE e.status = 'published' AND ($2::int IS NULL OR e.section_id = $2)
  ORDER BY e.published_at DESC NULLS LAST, e.id DESC`;
const shapeWork = (rows) => rows.map((x) => ({ ...x, status: workStatus(x) }));

router.get('/classes/:id/work', wrap(async (req, res) => {
  const sid = idParam(req.params.id);
  await classFor(req.account.id, sid);
  res.json(shapeWork(await db.query(WORK_SQL, [req.account.id, sid])));
}));

// Everything across all classes: powers Due soon, To-do and Calendar.
router.get('/work', wrap(async (req, res) => res.json(shapeWork(await db.query(WORK_SQL, [req.account.id, null])))));

// ---------- Exam details & start ----------
async function examFor(student, examId) {
  const e = await db.one(
    `SELECT e.*, c.title AS course_title, s.name AS section, u.full_name AS professor_name
     FROM exams e JOIN enrollments en ON en.section_id = e.section_id AND en.student_id = $1
     JOIN sections s ON s.id = e.section_id JOIN courses c ON c.id = s.course_id LEFT JOIN users u ON u.id = s.professor_id
     WHERE e.id = $2 AND e.status = 'published'`, [student.id, examId]);
  if (!e) throw notFound('Exam not found');
  return e;
}

router.get('/exams/:id', wrap(async (req, res) => {
  const e = await examFor(req.account, idParam(req.params.id));
  const a = await db.one(
    `SELECT status,submitted_at,score_released_at,score_release_status,score,score_override,max_score
     FROM attempts WHERE exam_id=$1 AND student_id=$2`,
    [e.id, req.account.id]);
  const status = workStatus({ ...e, attempt_status: a?.status });
  const released = !!a?.score_released_at;
  res.json({
    id: e.id, title: e.title, instructions: e.instructions, topic: e.topic, published_at: e.published_at, start_at: e.start_at, end_at: e.end_at,
    duration_min: e.duration_min, max_tab_switches: e.max_tab_switches, auto_action: e.auto_action, section_id: e.section_id,
    course_title: e.course_title, section: e.section, professor_name: e.professor_name, status, submitted_at: a?.submitted_at || null,
    scoreReleased: released, scoreReleaseStatus: released ? 'released' : 'draft',
    ...(released ? {
      score: a?.score_override != null ? a.score_override : a?.score,
      maxScore: a?.max_score || null,
    } : {}),
    requiresCode: status === 'assigned' && (await attempts.activeCodes(e.id)).length > 0,
  });
}));

function resumeFrom(req) {
  try {
    const p = jwt.verify(req.cookies[STUDENT_COOKIE], config.jwtSecret, { algorithms: ['HS256'] });
    return { attemptId: p.aid, jti: p.jti };
  } catch { return null; }
}

// Creates (or resumes) the monitored exam session, then the client navigates to /exam.html.
router.post('/exams/:id/start', wrap(async (req, res) => {
  const { code } = parse(z.object({ code: z.string().trim().max(30).optional() }), req.body || {});
  const e = await examFor(req.account, idParam(req.params.id));
  const { attempt, jti } = await attempts.enter({
    examId: e.id, student: req.account, code, ip: clientIp(req), userAgent: req.get('user-agent') || '', fpHash: fingerprint(req), resume: resumeFrom(req),
  });
  issueStudentSession(res, attempt, jti);
  res.json({ ok: true });
}));

module.exports = router;
