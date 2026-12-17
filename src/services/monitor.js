// Behavioral monitoring: event scoring, enforcement and the live proctor snapshot.
const db = require('../db');
const hub = require('../ws/hub');
const rules = require('./rules');
const attempts = require('./attempts');

const buckets = new Map(); // attemptId -> {n, resetAt}  (flood guard: 120 events/min/attempt)
function allow(id) {
  const now = Date.now();
  let b = buckets.get(id);
  if (!b || b.resetAt < now) buckets.set(id, (b = { n: 0, resetAt: now + 60000 }));
  return ++b.n <= 120;
}

const clip = (v, n) => String(v ?? '').slice(0, n);
const STATUS_LABELS = {
  online: 'Online / Active',
  idle: 'Idle',
  offline: 'Offline',
  flagged: 'Flagged / Caught',
  locked: 'Locked',
  submitted: 'Completed / Submitted',
  joined: 'Joined',
  not_started: 'Not Started',
};
const statusLabel = (status) => STATUS_LABELS[status] || String(status || 'Unknown');
const RULE_BREACH_REASONS = new Set(['max_tab_switches_exceeded', 'suspicion_threshold_exceeded']);
const isFlagged = (row, r) => Number(row.suspicion || 0) >= r.scoring.flagThreshold ||
  RULE_BREACH_REASONS.has(row.submit_reason);

function cleanDetail(d) {
  d = d && typeof d === 'object' ? d : {};
  const out = {};
  if (Number.isFinite(Number(d.durationMs))) out.durationMs = Math.max(0, Math.min(Number(d.durationMs), 86400000));
  if (d.key) out.key = clip(d.key, 40);
  if (d.from) out.from = clip(d.from, 64);
  if (d.to) out.to = clip(d.to, 64);
  if (d.note) out.note = clip(d.note, 120);
  return out;
}

// Records one event for an in-progress attempt. Returns what the student UI should show.
async function recordEvent(a, rawType, rawDetail, ip) {
  if (a.status !== 'in_progress' || !allow(a.id)) return null;
  const r = await rules.get();
  const detail = cleanDetail(rawDetail);
  let type = clip(rawType, 40);
  const isTab = type === 'tab_switch' || type.startsWith('tab_switch_');
  if (type === 'tab_switch') type = (detail.durationMs || 0) > r.scoring.longTabSwitchMs ? 'tab_switch_long' : 'tab_switch_short';
  const rule = r.events[type];
  if (!rule) return null;

  await db.query(`INSERT INTO events(attempt_id, type, severity, weight, detail, ip) VALUES ($1,$2,$3,$4,$5,$6)`,
    [a.id, type, rule.severity, rule.weight, JSON.stringify(detail), ip]);
  const upd = (await db.query(
    `UPDATE attempts SET suspicion = suspicion + $2, tab_switches = tab_switches + $3
     WHERE id = $1 AND status = 'in_progress' RETURNING suspicion, tab_switches, exam_id, student_id`,
    [a.id, rule.weight, isTab ? 1 : 0]))[0];
  if (!upd) return null;

  const exam = await db.one('SELECT max_tab_switches, max_suspicion, auto_action FROM exams WHERE id = $1', [a.exam_id]);
  let status = 'in_progress', enforced = null;
  const overTabs = upd.tab_switches > exam.max_tab_switches;
  const overScore = upd.suspicion >= exam.max_suspicion;
  if (exam.auto_action !== 'none' && (overTabs || overScore)) {
    const reason = overTabs ? 'max_tab_switches_exceeded' : 'suspicion_threshold_exceeded';
    if (exam.auto_action === 'submit') { await attempts.finalize(a.id, reason); status = 'submitted'; }
    else { await attempts.lock(a.id, reason); status = 'locked'; }
    enforced = reason;
  }

  const stu = await db.one('SELECT student_no, full_name FROM students WHERE id = $1', [a.student_id]);
  hub.broadcast(a.exam_id, {
    t: 'event', attemptId: a.id, studentNo: stu.student_no, name: stu.full_name, type, severity: rule.severity,
    weight: rule.weight, at: new Date().toISOString(), suspicion: upd.suspicion, status, enforced,
  });
  return {
    type, severity: rule.severity, message: rule.message, suspicion: upd.suspicion, tabSwitches: upd.tab_switches,
    tabSwitchesLeft: Math.max(0, exam.max_tab_switches - upd.tab_switches), status, enforced,
  };
}

function computeStatus(row, r, now = Date.now()) {
  if (!row.attempt_id) return 'not_started';
  if (row.status === 'submitted') return 'submitted';
  if (row.status === 'locked') return 'locked';
  if (row.status === 'ready') return 'joined';
  if (row.suspicion >= r.scoring.flagThreshold) return 'flagged';
  if (!row.last_seen || now - new Date(row.last_seen).getTime() > r.session.offlineSeconds * 1000) return 'offline';
  if (!row.last_active || now - new Date(row.last_active).getTime() > r.session.idleSeconds * 1000) return 'idle';
  return 'online';
}

async function snapshot(exam) {
  const r = await rules.get();
  const now = Date.now();
  const total = (await db.one('SELECT count(*)::int AS n FROM exam_questions WHERE exam_id = $1', [exam.id])).n;
  const rows = await db.query(
    `SELECT s.id AS student_id, s.student_no, s.full_name, a.id AS attempt_id, a.status, a.suspicion, a.tab_switches,
            a.started_at, a.deadline_at, a.submitted_at, a.last_seen, a.last_active, a.ip, a.submit_reason,
            (SELECT count(*)::int FROM answers an WHERE an.attempt_id = a.id AND COALESCE(an.response->>'v','') <> '') AS answered
     FROM enrollments en JOIN students s ON s.id = en.student_id LEFT JOIN attempts a ON a.student_id = s.id AND a.exam_id = $1
     WHERE en.section_id = $2 ORDER BY s.full_name`, [exam.id, exam.section_id]);
  const students = rows.map((x) => {
    const status = computeStatus(x, r, now);
    return {
      studentId: x.student_id, studentNo: x.student_no, name: x.full_name, attemptId: x.attempt_id,
      status, statusLabel: statusLabel(status),
      flagged: isFlagged(x, r),
      attemptStatus: x.status || null, suspicion: x.suspicion || 0, tabSwitches: x.tab_switches || 0,
      progress: total && x.answered ? Math.round((x.answered / total) * 100) : 0, answered: x.answered || 0, totalQuestions: total,
      elapsedSec: x.started_at ? Math.round(((x.submitted_at ? new Date(x.submitted_at).getTime() : now) - new Date(x.started_at).getTime()) / 1000) : 0,
      remainingMs: x.status === 'in_progress' ? attempts.remainingMs(x, now) : null,
      ip: x.ip, reason: x.submit_reason, sessionHeld: !!x.attempt_id && x.status !== 'submitted',
    };
  });
  const ev = await db.query(
    `SELECT e.id, e.type, e.severity, e.weight, e.created_at AS at, a.id AS attempt_id, s.student_no, s.full_name AS name
     FROM events e JOIN attempts a ON a.id = e.attempt_id JOIN students s ON s.id = a.student_id
     WHERE a.exam_id = $1 ORDER BY e.id DESC LIMIT 50`, [exam.id]);
  const counts = students.reduce((m, s) => ((m[s.status] = (m[s.status] || 0) + 1), m), {});
  return { serverNow: now, flagThreshold: r.scoring.flagThreshold, exam: { id: exam.id, title: exam.title, section_id: exam.section_id }, counts, students, events: ev };
}

module.exports = { recordEvent, snapshot, computeStatus, statusLabel, isFlagged };
