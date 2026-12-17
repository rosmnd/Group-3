// Student exam lifecycle: entry (class code + roster verification), randomized layout,
// autosave, server-authoritative timing, submission and grading.
const db = require('../db');
const hub = require('../ws/hub');
const rules = require('./rules');
const { ApiError, bad, conflict } = require('../lib/errors');
const { uuid, randomId, normCode } = require('../lib/crypto');
const { makeSeed, prng, shuffle } = require('../lib/rng');
const { gradeResponse, validateParagraph } = require('../lib/questionModel');

// ---------- Randomization ----------
// Pure + deterministic: same (questions, seed) always yields the same layout.
function buildLayout(exam, questions, seed) {
  const rand = prng(seed);
  const ids = questions.map((q) => q.id);
  const order = exam.shuffle_questions ? shuffle(ids, rand) : ids;
  const byId = new Map(questions.map((q) => [q.id, q]));
  return order.map((id) => {
    const q = byId.get(id);
    const optIds = q.options.map((o) => o.id);
    // true/false keeps its natural True/False order
    return { q: id, o: q.type === 'multiple_choice' && exam.shuffle_options ? shuffle(optIds, rand) : optIds };
  });
}

const getExamQuestions = (examId) => db.query(
  `SELECT q.*, eq.part AS exam_part FROM exam_questions eq JOIN questions q ON q.id = eq.question_id
   WHERE eq.exam_id = $1 ORDER BY eq.position, q.id`, [examId]);

// Student-safe view: never includes `answer`.
function viewForStudent(layout, questions) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  return layout.map((l) => {
    const q = byId.get(l.q);
    const opts = new Map(q.options.map((o) => [o.id, o.text]));
    const safeConfig = q.type === 'grid'
      ? { rows: q.config?.rows || [], columns: q.config?.columns || [] }
      : q.type === 'matching'
        ? { left: q.config?.left || [], right: q.config?.right || [] }
      : q.type === 'ordering'
        ? { items: (q.config?.items || []).slice() }
      : q.type === 'paragraph'
        ? { sentenceLimit: q.config?.sentenceLimit || 0, wordLimit: q.config?.wordLimit || 0 }
        : q.type === 'coding'
            ? { language: q.config?.language || 'python', customLanguageName: q.config?.customLanguageName || '', starterCode: q.config?.starterCode || '' }
          : q.type === 'flowchart'
            ? { nodes: q.config?.nodes || [], edges: q.config?.edges || [] }
            : q.type === 'identification'
              ? { matchMode: q.config?.matchMode || 'case_insensitive', sentenceMode: !!q.config?.sentenceMode }
              : {};
    return { id: q.id, type: q.type, prompt: q.prompt, points: q.points, part: q.exam_part || 'I.',
      options: l.o.map((id) => ({ id, text: opts.get(id) })),
      config: safeConfig };
  });
}

// ---------- Entry ----------
// Active (non-revoked, unexpired) access codes for an exam. When any exist, students must enter one.
const activeCodes = (examId) => db.query(
  'SELECT id, code FROM exam_codes WHERE exam_id = $1 AND NOT revoked AND expires_at > now()', [examId]);

// `student` is the signed-in account. `resume` ({attemptId, jti}) comes from an existing exam
// cookie in this browser, which lets the same browser continue without a proctor release.
async function enter({ examId, student, code, ip, userAgent, fpHash, resume }) {
  const c = await db.one('SELECT * FROM exams WHERE id = $1', [examId]);
  const now = new Date();
  if (!c || c.status !== 'published') throw new ApiError(404, 'Exam not found');
  if (!(await db.one('SELECT 1 FROM enrollments WHERE student_id = $1 AND section_id = $2', [student.id, c.section_id]))) {
    throw new ApiError(403, 'You are not enrolled in this class');
  }
  const prior = await db.one('SELECT * FROM attempts WHERE exam_id = $1 AND student_id = $2', [c.id, student.id]);
  if (prior?.status === 'submitted') throw conflict('This exam was already submitted');
  if (prior && resume && resume.attemptId === prior.id && prior.token_jti && resume.jti === prior.token_jti) {
    return { attempt: prior, student, jti: prior.token_jti, resumed: true };
  }
  if (now < new Date(c.start_at)) throw new ApiError(403, `This exam opens at ${new Date(c.start_at).toISOString()}`);
  if (now >= new Date(c.end_at)) throw new ApiError(403, 'This exam window has closed');

  let codeId = null;
  const codes = await activeCodes(c.id);
  if (codes.length) {
    const hit = codes.find((x) => x.code === normCode(code));
    if (!hit) throw new ApiError(401, 'Enter the exam access code from your proctor');
    codeId = hit.id;
  }
  const jti = randomId(16);
  const id = uuid();
  const base = [c.id, student.id, codeId];

  const ins = await db.query(
    `INSERT INTO attempts(id, exam_id, student_id, code_id, seed, token_jti, fp_hash, ip, user_agent, last_seen)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
     ON CONFLICT (exam_id, student_id) DO NOTHING RETURNING *`,
    [id, base[0], base[1], base[2], makeSeed(id), jti, fpHash, ip, String(userAgent).slice(0, 400)]);
  let attempt = ins[0];

  if (!attempt) {
    const ex = await db.one('SELECT * FROM attempts WHERE exam_id = $1 AND student_id = $2', [c.id, student.id]);
    if (ex.status === 'submitted') throw conflict('This exam was already submitted');
    // Atomic claim: only succeeds when the previous session was released by a proctor.
    attempt = (await db.query(
      `UPDATE attempts SET token_jti = $2, fp_hash = $3, ip = $4, user_agent = $5, last_seen = now()
       WHERE id = $1 AND token_jti IS NULL AND status <> 'submitted' RETURNING *`,
      [ex.id, jti, fpHash, ip, String(userAgent).slice(0, 400)]))[0];
    if (!attempt) throw conflict('This student already has an active session. Ask your proctor to release it.');
  }
  hub.broadcast(c.id, { t: 'refresh' });
  return { attempt, student, jti };
}

// ---------- Timing ----------
const remainingMs = (a, now = Date.now()) => (a.deadline_at ? Math.max(0, new Date(a.deadline_at).getTime() - now) : null);

// Enforce server-side deadline on every touch. Returns the (possibly finalized) attempt.
async function enforceDeadline(a) {
  if (a.status === 'in_progress' && remainingMs(a) === 0) {
    const f = await finalize(a.id, 'time_expired');
    return f || (await db.one('SELECT * FROM attempts WHERE id = $1', [a.id]));
  }
  return a;
}

async function start(a) {
  if (a.status !== 'ready') return a;
  const exam = await db.one('SELECT * FROM exams WHERE id = $1', [a.exam_id]);
  const now = new Date();
  if (now >= new Date(exam.end_at)) throw new ApiError(403, 'This exam window has closed');
  const questions = await getExamQuestions(exam.id);
  if (!questions.length) throw bad('This exam has no questions');
  const layout = buildLayout(exam, questions, a.seed);
  const deadline = new Date(Math.min(now.getTime() + exam.duration_min * 60000, new Date(exam.end_at).getTime()));
  const row = (await db.query(
    `UPDATE attempts SET status='in_progress', started_at=$2, deadline_at=$3, layout=$4, last_seen=$2, last_active=$2
     WHERE id=$1 AND status='ready' RETURNING *`, [a.id, now, deadline, JSON.stringify(layout)]))[0];
  hub.broadcast(a.exam_id, { t: 'refresh' });
  return row || db.one('SELECT * FROM attempts WHERE id = $1', [a.id]);
}

// ---------- State ----------
async function getState(a) {
  const exam = await db.one('SELECT * FROM exams WHERE id = $1', [a.exam_id]);
  const student = await db.one('SELECT student_no, full_name FROM students WHERE id = $1', [a.student_id]);
  const r = await rules.get();
  const out = {
    status: a.status, serverNow: Date.now(), remainingMs: remainingMs(a),
    exam: { title: exam.title, instructions: exam.instructions, durationMin: exam.duration_min, maxTabSwitches: exam.max_tab_switches, autoAction: exam.auto_action,
      scoreReleaseMode: exam.score_release_mode || 'manual' },
    student: { studentNo: student.student_no, fullName: student.full_name },
    suspicion: a.suspicion, tabSwitches: a.tab_switches, flagThreshold: r.scoring.flagThreshold,
    reason: a.submit_reason,
  };
  if (a.status === 'in_progress') {
    const questions = await getExamQuestions(exam.id);
    out.questions = viewForStudent(a.layout, questions);
    const ans = await db.query('SELECT question_id, response FROM answers WHERE attempt_id = $1', [a.id]);
    out.answers = Object.fromEntries(ans.map((x) => [x.question_id, x.response?.v ?? null]));
  }
  if (a.status === 'submitted' && !a.score_released_at) {
    out.scoreReleased = false;
  }
  if (a.status === 'submitted' && a.score_released_at) {
    out.scoreReleased = true;
    out.scoreReleasedAt = a.score_released_at;
    out.score = a.score != null ? Number(a.score) : null;
    out.maxScore = a.max_score != null ? Number(a.max_score) : null;
    out.scoreOverride = a.score_override != null ? Number(a.score_override) : null;
    const questions = await getExamQuestions(a.exam_id);
    const ans = await db.query(
      `SELECT question_id, response, is_correct, awarded FROM answers WHERE attempt_id=$1`,
      [a.id]);
    const byAnswer = new Map(ans.map((x) => [x.question_id, x]));
    out.review = questions.map((q) => ({
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      points: q.points,
      answer: q.answer,
      explanation: q.explanation || '',
      response: byAnswer.get(q.id)?.response?.v ?? null,
      isCorrect: byAnswer.get(q.id)?.is_correct ?? false,
      awarded: byAnswer.get(q.id)?.awarded ?? 0,
    }));
  }
  return out;
}

// ---------- Autosave ----------
async function saveAnswers(a, items) {
  if (a.status !== 'in_progress') throw conflict(`Exam is ${a.status}`);
  if (!Array.isArray(items) || items.length > 100) throw bad('Invalid answers payload');
  const layoutQ = new Map(a.layout.map((l) => [l.q, l]));
  const questions = new Map((await getExamQuestions(a.exam_id)).map((q) => [q.id, q]));
  const maxSeq = Date.now() + 86400000;
  const vals = [], params = [a.id];
  for (const it of items) {
    const l = layoutQ.get(Number(it.q));
    if (!l) continue;
    const q = questions.get(l.q);
    let v = it.v == null ? null : it.v;
    if (typeof v === 'string' && v.length > (q.type === 'paragraph' ? 20000 : q.type === 'coding' ? 10000 : 2000)) {
      throw bad('Answer exceeds the allowed length');
    }
    if ((q.type === 'multiple_choice' || q.type === 'true_false') && v !== null && !l.o.includes(v)) continue;
    if (q.type === 'paragraph' && v !== null) validateParagraph(q, String(v));
    if (q.type === 'grid' && v !== null) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const allowedRows = new Set((q.config?.rows || []).map((r) => r.id));
      const allowedColumns = new Set((q.config?.columns || []).map((c) => c.id));
      let valid = Object.keys(v).every((id) => allowedRows.has(id));
      for (const row of q.config?.rows || []) {
        const selected = v[row.id];
        if (selected != null && (!Array.isArray(selected) || selected.some((id) => !allowedColumns.has(id)))) valid = false;
      }
      if (!valid) continue;
    }
    if (q.type === 'matching' && v !== null) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const left = new Set((q.config?.left || []).map((x) => typeof x === 'string' ? x : x.id));
      const right = new Set((q.config?.right || []).map((x) => typeof x === 'string' ? x : x.id));
      if (!Object.entries(v).every(([leftId, rightId]) => left.has(leftId) && right.has(rightId))) continue;
    }
    if (q.type === 'ordering' && v !== null) {
      const allowed = q.config?.items || [];
      if (!Array.isArray(v) || v.length !== allowed.length || v.some((item) => !allowed.includes(item))) continue;
    }
    const seq = Number(it.seq);
    if (!Number.isFinite(seq) || seq <= 0 || seq > maxSeq) continue; // replay / tamper guard
    params.push(l.q, JSON.stringify({ v }), Math.floor(seq));
    const n = params.length;
    vals.push(`($1, $${n - 2}, $${n - 1}::jsonb, $${n}, now())`);
  }
  if (vals.length) {
    await db.query(
      `INSERT INTO answers(attempt_id, question_id, response, seq, saved_at) VALUES ${vals.join(',')}
       ON CONFLICT (attempt_id, question_id) DO UPDATE SET response = EXCLUDED.response, seq = EXCLUDED.seq, saved_at = now()
       WHERE answers.seq < EXCLUDED.seq`, params);
  }
  await db.query(`UPDATE attempts SET last_seen = now(), last_active = now() WHERE id = $1`, [a.id]);
  hub.broadcast(a.exam_id, { t: 'progress', attemptId: a.id });
  return { saved: vals.length };
}

async function heartbeat(a, active) {
  await db.query(
    `UPDATE attempts SET last_seen = now(), last_active = CASE WHEN $2 THEN now() ELSE last_active END WHERE id = $1`, [a.id, !!active]);
}

// ---------- Finalization & grading ----------
async function grade(attemptId) {
  const a = await db.one('SELECT * FROM attempts WHERE id = $1', [attemptId]);
  const questions = await getExamQuestions(a.exam_id);
  const ans = new Map((await db.query('SELECT question_id, response FROM answers WHERE attempt_id = $1', [attemptId])).map((x) => [x.question_id, x.response]));
  let score = 0, max = 0;
  const qids = [], corrects = [], awards = [];
  for (const q of questions) {
    max += Number(q.points);
    if (!ans.has(q.id)) continue;
    const g = gradeResponse(q, ans.get(q.id));
    score += g.awarded;
    qids.push(q.id); corrects.push(g.correct); awards.push(g.awarded);
  }
  if (qids.length) {
    await db.query(
      `UPDATE answers a SET is_correct = v.c, awarded = v.p
       FROM (SELECT unnest($2::int[]) AS qid, unnest($3::boolean[]) AS c, unnest($4::numeric[]) AS p) v
       WHERE a.attempt_id = $1 AND a.question_id = v.qid`, [attemptId, qids, corrects, awards]);
  }
  await db.query('UPDATE attempts SET score = $2, max_score = $3 WHERE id = $1', [attemptId, score, max]);
  return { score, max };
}

// Atomic: only one concurrent caller wins the transition and performs grading.
async function finalize(attemptId, reason) {
  const row = (await db.query(
    `UPDATE attempts SET status='submitted', submitted_at=now(), submit_reason=$2
     WHERE id=$1 AND status IN ('in_progress','locked') RETURNING *`, [attemptId, reason]))[0];
  if (!row) return null;
  await grade(attemptId);
  const exam = await db.one('SELECT score_release_mode FROM exams WHERE id=$1', [row.exam_id]);
  if (exam?.score_release_mode === 'automatic_after_submission') {
    await db.tx(async (t) => {
      await t.query(
        `UPDATE exams SET score_release_status='released',score_released_at=now()
         WHERE id=$1`,
        [row.exam_id]);
      await t.query(
        `UPDATE attempts SET score_release_status='released',score_released_at=now(),
         score_release_count=score_release_count+1
         WHERE id=$1 AND status='submitted'`,
        [attemptId]);
    });
  }
  hub.toAttempt(attemptId, { t: 'submitted', reason });
  hub.broadcast(row.exam_id, { t: 'refresh' });
  return row;
}

async function lock(attemptId, reason) {
  const row = (await db.query(
    `UPDATE attempts SET status='locked', submit_reason=$2 WHERE id=$1 AND status='in_progress' RETURNING *`, [attemptId, reason]))[0];
  if (row) {
    hub.toAttempt(attemptId, { t: 'locked', reason });
    hub.broadcast(row.exam_id, { t: 'refresh' });
  }
  return row;
}

// Background sweep: submits every attempt whose server deadline has passed.
async function sweepExpired() {
  const rows = await db.query(`SELECT id FROM attempts WHERE status = 'in_progress' AND deadline_at <= now()`);
  for (const r of rows) await finalize(r.id, 'time_expired');
  return rows.length;
}

module.exports = {
  buildLayout, getExamQuestions, viewForStudent, activeCodes, enter, enforceDeadline, start, getState,
  saveAnswers, heartbeat, grade, finalize, lock, sweepExpired, remainingMs,
};
