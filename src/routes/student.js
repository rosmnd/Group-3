const router = require('express').Router();
const { z } = require('zod');
const attempts = require('../services/attempts');
const monitor = require('../services/monitor');
const { wrap, parse } = require('../lib/errors');
const db = require('../db');
const { ApiError } = require('../lib/errors');
const { clientIp, accountAuth, studentAuth } = require('../middleware/auth');

// Read-only released-attempt review for the signed-in student account.
// This intentionally does not require or create an active exam session.
router.get('/review/:examId', accountAuth, wrap(async (req, res) => {
  const examId = Number(req.params.examId);
  if (!Number.isInteger(examId) || examId < 1) throw new ApiError(400, 'Invalid exam');
  const attempt = await db.one(
    `SELECT a.* FROM attempts a
     JOIN exams e ON e.id=a.exam_id
     JOIN enrollments en ON en.section_id=e.section_id AND en.student_id=$1
     WHERE a.exam_id=$2 AND a.student_id=$1
       AND e.status='published' AND a.status='submitted'`,
    [req.account.id, examId]);
  if (!attempt) throw new ApiError(404, 'Submitted attempt not found');
  if (!attempt.score_released_at) throw new ApiError(403, 'Score has not been released');
  res.json({ csrf: req.csrf, ...(await attempts.getState(attempt)) });
}));

router.get('/state', studentAuth, wrap(async (req, res) => {
  res.json({ csrf: req.csrf, ...(await attempts.getState(req.attempt)) });
}));

// Student explicitly begins (fullscreen is requested by this user gesture on the client).
router.post('/start', studentAuth, wrap(async (req, res) => {
  const a = await attempts.start(req.attempt);
  res.json(await attempts.getState(a));
}));

router.put('/answers', studentAuth, wrap(async (req, res) => {
  const { answers } = parse(z.object({ answers: z.array(z.object({ q: z.number(), v: z.any(), seq: z.number() })).max(100) }), req.body);
  const r = await attempts.saveAnswers(req.attempt, answers);
  res.json({ ...r, remainingMs: attempts.remainingMs(req.attempt), serverNow: Date.now() });
}));

// REST fallback for telemetry when the WebSocket is unavailable.
router.post('/events', studentAuth, wrap(async (req, res) => {
  const { events } = parse(z.object({
    events: z.array(z.object({ type: z.string().max(40), detail: z.record(z.string(), z.any()).optional() })).max(30),
  }), req.body);
  let last = null;
  for (const e of events) last = (await monitor.recordEvent(req.attempt, e.type, e.detail, clientIp(req))) || last;
  res.json({ result: last, remainingMs: attempts.remainingMs(req.attempt) });
}));

router.post('/heartbeat', studentAuth, wrap(async (req, res) => {
  await attempts.heartbeat(req.attempt, req.body?.active);
  res.json({ status: req.attempt.status, remainingMs: attempts.remainingMs(req.attempt), serverNow: Date.now() });
}));

router.post('/submit', studentAuth, wrap(async (req, res) => {
  if (req.attempt.status === 'in_progress' || req.attempt.status === 'locked') await attempts.finalize(req.attempt.id, 'submitted_by_student');
  res.json({ ok: true });
}));

module.exports = router;
