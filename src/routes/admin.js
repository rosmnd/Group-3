const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const audit = require('../services/audit');
const rules = require('../services/rules');
const xml = require('../lib/xml');
const csv = require('../lib/csv');
const password = require('../lib/password');
const { ApiError, wrap, parse, bad, notFound, conflict } = require('../lib/errors');
const { staffAuth, requireRole, clientIp } = require('../middleware/auth');

router.use(staffAuth, requireRole('admin'));

const id = (req) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n < 1) throw bad('Invalid id');
  return n;
};
const act = (req, action, entity, entityId, detail) => audit.log(req.user, action, entity, entityId, detail, clientIp(req));

// ---------- Generic CRUD over whitelisted columns ----------
function crud(path, table, schema, { list, entity = table }) {
  const cols = Object.keys(schema.shape);
  router.get(`/${path}`, wrap(async (req, res) => res.json(await db.query(list.sql, list.params ? list.params(req) : []))));
  router.post(`/${path}`, wrap(async (req, res) => {
    const b = parse(schema, req.body);
    const row = (await db.query(
      `INSERT INTO ${table}(${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`,
      cols.map((c) => b[c] ?? null)))[0];
    await act(req, `${entity}.create`, entity, row.id, b);
    res.status(201).json(row);
  }));
  router.put(`/${path}/:id`, wrap(async (req, res) => {
    const b = parse(schema, req.body);
    const rows = await db.query(
      `UPDATE ${table} SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${cols.length + 1} RETURNING id`,
      [...cols.map((c) => b[c] ?? null), id(req)]);
    if (!rows.length) throw notFound();
    await act(req, `${entity}.update`, entity, id(req), b);
    res.json({ ok: true });
  }));
  router.delete(`/${path}/:id`, wrap(async (req, res) => {
    const rows = await db.query(`DELETE FROM ${table} WHERE id = $1 RETURNING id`, [id(req)]);
    if (!rows.length) throw notFound();
    await act(req, `${entity}.delete`, entity, id(req), {});
    res.json({ ok: true });
  }));
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
const name = z.string().trim().min(1).max(120);

const termSchema = z.object({
  name,
  academic_year: z.string().trim().min(4).max(20).nullable().optional(),
  start_date: date,
  end_date: date,
});
router.get('/terms', wrap(async (req, res) => {
  const ay = req.query.academicYear ? String(req.query.academicYear).trim() : null;
  res.json(await db.query(
    `SELECT * FROM terms WHERE ($1::text IS NULL OR academic_year = $1)
     ORDER BY start_date DESC NULLS LAST, id DESC`,
    [ay]));
}));
router.post('/terms', wrap(async (req, res) => {
  const b = parse(termSchema, req.body);
  const row = (await db.query(
    `INSERT INTO terms(name, academic_year, start_date, end_date) VALUES ($1,$2,$3,$4) RETURNING id`,
    [b.name, b.academic_year || null, b.start_date ?? null, b.end_date ?? null]))[0];
  await act(req, 'term.create', 'term', row.id, b);
  res.status(201).json(row);
}));
router.put('/terms/:id', wrap(async (req, res) => {
  const b = parse(termSchema, req.body);
  const rows = await db.query(
    `UPDATE terms SET name=$2, academic_year=$3, start_date=$4, end_date=$5 WHERE id=$1 RETURNING id`,
    [id(req), b.name, b.academic_year || null, b.start_date ?? null, b.end_date ?? null]);
  if (!rows.length) throw notFound();
  await act(req, 'term.update', 'term', id(req), b);
  res.json({ ok: true });
}));
router.delete('/terms/:id', wrap(async (req, res) => {
  const rows = await db.query('DELETE FROM terms WHERE id=$1 RETURNING id', [id(req)]);
  if (!rows.length) throw notFound();
  await act(req, 'term.delete', 'term', id(req), {});
  res.json({ ok: true });
}));

crud('courses', 'courses', z.object({ code: z.string().trim().min(1).max(20), title: name }),
  { list: { sql: 'SELECT * FROM courses ORDER BY code' }, entity: 'course' });

crud('sections', 'sections', z.object({
  term_id: z.number().int(), course_id: z.number().int(), name: z.string().trim().min(1).max(40),
  professor_id: z.number().int().nullable().optional(),
}), {
  entity: 'section',
  list: {
    sql: `SELECT s.*, t.name AS term_name, t.academic_year, c.code AS course_code, c.title AS course_title, u.full_name AS professor_name,
                 (SELECT count(*)::int FROM enrollments en WHERE en.section_id = s.id) AS student_count
          FROM sections s JOIN terms t ON t.id = s.term_id JOIN courses c ON c.id = s.course_id
          LEFT JOIN users u ON u.id = s.professor_id ORDER BY t.start_date DESC NULLS LAST, c.code, s.name`,
  },
});

// ---------- Student accounts & enrollment ----------
// Students are people with accounts; sections are joined through the enrollments table.
const studentNo = z.string().trim().min(1).max(40);
const MAX_NEW_ACCOUNTS = 1000;

async function assertEnrollmentAllowed(studentId, sectionId) {
  if (await db.one('SELECT 1 FROM enrollments WHERE student_id=$1 AND section_id=$2', [studentId, sectionId])) return;
  const target = await db.one(
    `SELECT s.course_id, COALESCE(t.academic_year, t.id::text) AS academic_year
     FROM sections s JOIN terms t ON t.id=s.term_id WHERE s.id=$1`,
    [sectionId]);
  if (!target) throw notFound('Section not found');
  const duplicate = await db.one(
    `SELECT s.id, s.name
     FROM enrollments e JOIN sections s ON s.id=e.section_id JOIN terms t ON t.id=s.term_id
     WHERE e.student_id=$1 AND s.course_id=$2
       AND COALESCE(t.academic_year,t.id::text)=$3
       AND s.id<>$4
     LIMIT 1`,
    [studentId, target.course_id, target.academic_year, sectionId]);
  if (duplicate) throw conflict('This student is already enrolled in the same subject for the same academic year.');
}

router.get('/students', wrap(async (req, res) => {
  res.json(await db.query(
    `SELECT s.id, s.student_no, s.full_name, s.active, (s.password_hash IS NOT NULL) AS has_password, s.last_login,
            (SELECT string_agg(c.code || ' ' || sec.name, ', ' ORDER BY c.code) FROM enrollments e
               JOIN sections sec ON sec.id = e.section_id JOIN courses c ON c.id = sec.course_id WHERE e.student_id = s.id) AS section_names
     FROM students s
     WHERE ($1::int IS NULL OR EXISTS (SELECT 1 FROM enrollments e WHERE e.student_id = s.id AND e.section_id = $1))
       AND ($2::text IS NULL OR s.full_name ILIKE $2 OR s.student_no ILIKE $2)
      AND ($3::text IS NULL OR EXISTS (
        SELECT 1 FROM enrollments ae JOIN sections ase ON ase.id=ae.section_id JOIN terms at ON at.id=ase.term_id
        WHERE ae.student_id=s.id AND at.academic_year=$3
      ))
     ORDER BY s.full_name LIMIT 2000`,
    [req.query.section_id ? Number(req.query.section_id) || null : null,
     req.query.q ? `%${String(req.query.q).replace(/[%_\\]/g, '\\$&').slice(0, 60)}%` : null,
     req.query.academicYear ? String(req.query.academicYear) : null]));
}));

router.post('/students', wrap(async (req, res) => {
  const b = parse(z.object({
    student_no: studentNo, full_name: name, section_id: z.number().int().nullable().optional(), password: z.string().min(8).max(200).optional(),
  }), req.body);
  let row = await db.one('SELECT id FROM students WHERE lower(student_no) = lower($1)', [b.student_no]);
  let generated = null, existed = !!row;
  if (!row) {
    generated = b.password ? null : password.generate();
    row = (await db.query('INSERT INTO students(student_no, full_name, password_hash) VALUES ($1,$2,$3) RETURNING id',
      [b.student_no, b.full_name, await password.hash(b.password || generated)]))[0];
    await act(req, 'student.create', 'student', row.id, { student_no: b.student_no });
  }
  if (b.section_id) {
    await assertEnrollmentAllowed(row.id, b.section_id);
    await db.query('INSERT INTO enrollments(student_id, section_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [row.id, b.section_id]);
    await act(req, 'student.enroll', 'student', row.id, { section_id: b.section_id });
  }
  res.status(existed ? 200 : 201).json({ id: row.id, existed, password: generated });
}));

router.put('/students/:id', wrap(async (req, res) => {
  const b = parse(z.object({
    full_name: name, active: z.boolean(), password: z.string().min(8).max(200).optional(), generate_password: z.boolean().optional(),
  }), req.body);
  const sid = id(req);
  const pwd = b.password || (b.generate_password ? password.generate() : null);
  const hash = pwd ? await password.hash(pwd) : null;
  const rows = await db.query(
    `UPDATE students SET full_name = $2, active = $3, password_hash = COALESCE($4, password_hash),
       token_version = token_version + CASE WHEN $4::text IS NOT NULL OR NOT $3 THEN 1 ELSE 0 END, failed_logins = 0, locked_until = NULL
     WHERE id = $1 RETURNING id`, [sid, b.full_name, b.active, hash]);
  if (!rows.length) throw notFound();
  await act(req, 'student.update', 'student', sid, { active: b.active, passwordReset: !!pwd });
  res.json({ ok: true, password: b.generate_password ? pwd : null });
}));

router.delete('/students/:id', wrap(async (req, res) => {
  const rows = await db.query('DELETE FROM students WHERE id = $1 RETURNING student_no', [id(req)]);
  if (!rows.length) throw notFound();
  await act(req, 'student.delete', 'student', id(req), { student_no: rows[0].student_no });
  res.json({ ok: true });
}));

router.delete('/sections/:sid/students/:id', wrap(async (req, res) => {
  const rows = await db.query('DELETE FROM enrollments WHERE section_id = $1 AND student_id = $2 RETURNING student_id', [Number(req.params.sid), id(req)]);
  if (!rows.length) throw notFound();
  await act(req, 'student.unenroll', 'student', id(req), { section_id: Number(req.params.sid) });
  res.json({ ok: true });
}));

router.post('/sections/:id/reset-code', wrap(async (req, res) => {
  const rows = await db.query(
    `UPDATE sections SET join_code = upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7)) WHERE id = $1 RETURNING join_code`, [id(req)]);
  if (!rows.length) throw notFound();
  await act(req, 'section.reset_join_code', 'section', id(req), {});
  res.json(rows[0]);
}));

router.post('/sections/:id/join-state', wrap(async (req, res) => {
  const b = parse(z.object({ open: z.boolean() }), req.body);
  const rows = await db.query(
    `UPDATE sections SET join_open=$2, join_closed_at=CASE WHEN $2 THEN NULL ELSE now() END,
     join_closed_by=CASE WHEN $2 THEN NULL ELSE $3::int END
     WHERE id=$1 RETURNING join_open, join_closed_at`,
    [id(req), b.open, req.user.id]);
  if (!rows.length) throw notFound();
  await act(req, b.open ? 'section.join_opened' : 'section.join_closed', 'section', id(req), { open: b.open });
  res.json(rows[0]);
}));

// ---------- Bulk roster import (CSV or XML): creates accounts for new students, enrolls everyone ----------
router.post('/sections/:id/roster/import', wrap(async (req, res) => {
  const b = parse(z.object({ format: z.enum(['csv', 'xml']), data: z.string().min(1).max(2 * 1024 * 1024) }), req.body);
  const sectionId = id(req);
  if (!(await db.one('SELECT 1 FROM sections WHERE id = $1', [sectionId]))) throw notFound('Section not found');
  let list;
  if (b.format === 'xml') list = await xml.rosterFromXml(b.data);
  else {
    list = csv.parseObjects(b.data).map((r) => ({
      student_no: r.student_no || r.student_id || r.id || '', full_name: r.full_name || r.name || '',
    }));
  }
  if (list.length > 5000) throw bad('Too many rows (max 5000)');
  const seen = new Set(), valid = [], errors = [];
  list.forEach((r, i) => {
    const no = String(r.student_no).trim(), nm = String(r.full_name).trim();
    if (!no || !nm || no.length > 40 || nm.length > 120) errors.push(`Row ${i + 1}: invalid student number or name`);
    else if (seen.has(no.toLowerCase())) errors.push(`Row ${i + 1}: duplicate student number ${no}`);
    else { seen.add(no.toLowerCase()); valid.push([no, nm]); }
  });
  if (errors.length) throw bad('Roster has invalid rows', errors.slice(0, 20));

  const known = new Map((await db.query('SELECT id, lower(student_no) AS k FROM students WHERE lower(student_no) = ANY($1::text[])',
    [valid.map(([no]) => no.toLowerCase())])).map((r) => [r.k, r.id]));
  const fresh = valid.filter(([no]) => !known.has(no.toLowerCase()));
  if (fresh.length > MAX_NEW_ACCOUNTS) throw bad(`Too many new accounts in one import (${fresh.length}). Split the file into batches of ${MAX_NEW_ACCOUNTS}.`);
  const created = fresh.map(([no, nm]) => ({ student_no: no, full_name: nm, password: password.generate() }));
  for (let i = 0; i < created.length; i += 8) { // hash in small parallel batches (scrypt runs on the thread pool)
    await Promise.all(created.slice(i, i + 8).map(async (s) => { s.hash = await password.hash(s.password); }));
  }
  for (const [no] of valid) {
    const sid = known.get(no.toLowerCase());
    if (sid) await assertEnrollmentAllowed(sid, sectionId);
  }
  let ids = null;
  await db.tx(async (t) => {
    for (let i = 0; i < created.length; i += 200) {
      const chunk = created.slice(i, i + 200), params = [];
      const vals = chunk.map((s) => { params.push(s.student_no, s.full_name, s.hash); return `($${params.length - 2}, $${params.length - 1}, $${params.length})`; });
      const rows = await t.query(`INSERT INTO students(student_no, full_name, password_hash) VALUES ${vals.join(',')} RETURNING id, lower(student_no) AS k`, params);
      rows.forEach((r) => known.set(r.k, r.id));
    }
    ids = valid.map(([no]) => known.get(no.toLowerCase()));
    const names = valid.map(([, nm]) => nm);
    await t.query('UPDATE students s SET full_name = v.nm FROM (SELECT unnest($1::int[]) AS sid, unnest($2::text[]) AS nm) v WHERE s.id = v.sid', [ids, names]);
    await t.query('INSERT INTO enrollments(student_id, section_id) SELECT unnest($1::int[]), $2 ON CONFLICT DO NOTHING', [ids, sectionId]);
  });
  await act(req, 'roster.import', 'section', sectionId, { format: b.format, rows: valid.length, new_accounts: created.length });
  res.json({ imported: valid.length, created: created.map(({ student_no, full_name, password: p }) => ({ student_no, full_name, password: p })) });
}));

// ---------- Staff accounts ----------
router.get('/users', wrap(async (req, res) => res.json(await db.query(
  `SELECT id, role, email, full_name, active, totp_enabled, locked_until, created_at FROM users ORDER BY role, full_name`))));

const pw = z.string().min(10).max(200);
router.post('/users', wrap(async (req, res) => {
  const b = parse(z.object({ email: z.string().email().max(200), full_name: name, password: pw, role: z.enum(['professor', 'admin']).default('professor') }), req.body);
  const row = (await db.query(
    `INSERT INTO users(role, email, full_name, password_hash) VALUES ($1, lower($2), $3, $4) RETURNING id`,
    [b.role, b.email, b.full_name, await bcrypt.hash(b.password, config.bcryptRounds)]))[0];
  await act(req, 'user.create', 'user', row.id, { email: b.email, role: b.role });
  res.status(201).json(row);
}));

router.put('/users/:id', wrap(async (req, res) => {
  const b = parse(z.object({ full_name: name, active: z.boolean(), password: pw.optional(), reset_2fa: z.boolean().optional() }), req.body);
  const uid = id(req);
  if (uid === req.user.id && !b.active) throw bad('You cannot deactivate your own account');
  const hash = b.password ? await bcrypt.hash(b.password, config.bcryptRounds) : null;
  const rows = await db.query(
    `UPDATE users SET full_name = $2, active = $3,
       password_hash = COALESCE($4, password_hash),
       token_version = token_version + CASE WHEN $4::text IS NOT NULL OR NOT $3 OR $5 THEN 1 ELSE 0 END,
       totp_enabled = CASE WHEN $5 THEN FALSE ELSE totp_enabled END,
       totp_secret = CASE WHEN $5 THEN NULL ELSE totp_secret END,
       failed_logins = 0, locked_until = NULL
     WHERE id = $1 RETURNING id`, [uid, b.full_name, b.active, hash, !!b.reset_2fa]);
  if (!rows.length) throw notFound();
  await act(req, 'user.update', 'user', uid, { active: b.active, passwordChanged: !!b.password, reset2fa: !!b.reset_2fa });
  res.json({ ok: true });
}));

// ---------- Security policy (XML) ----------
router.get('/security-rules', wrap(async (req, res) => res.json({ xml: await rules.getXml() })));
router.put('/security-rules', wrap(async (req, res) => {
  const { xml: text } = parse(z.object({ xml: z.string().min(1).max(200000) }), req.body);
  await rules.save(text);
  await act(req, 'security_rules.update', 'settings', 'security_rules_xml', { bytes: text.length });
  res.json({ ok: true });
}));

// ---------- Audit log ----------
router.get('/audit', wrap(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const before = Number(req.query.before) || 2147483647;
  res.json(await db.query(
    'SELECT id, actor_id, actor_role, action, entity, entity_id, detail, ip, created_at, hash FROM audit_logs WHERE id < $1 ORDER BY id DESC LIMIT $2', [before, limit]));
}));
router.get('/audit/verify', wrap(async (req, res) => res.json(await audit.verifyChain())));
router.get('/audit/export', wrap(async (req, res) => {
  const rows = await db.query('SELECT * FROM audit_logs ORDER BY id');
  const chain = await audit.verifyChain();
  await act(req, 'audit.export', 'audit_logs', null, { format: req.query.format || 'xml', rows: rows.length });
  if (req.query.format === 'csv') {
    res.type('text/csv').attachment('atlas-audit.csv').send(csv.stringify([
      ['id', 'at', 'actor_id', 'actor_role', 'action', 'entity', 'entity_id', 'ip', 'detail', 'hash'],
      ...rows.map((r) => [r.id, r.created_at, r.actor_id, r.actor_role, r.action, r.entity, r.entity_id, r.ip, r.detail, r.hash])]));
  } else {
    res.type('application/xml').attachment('atlas-audit.xml').send(xml.auditToXml(rows, chain.valid));
  }
}));

router.get('/stats', wrap(async (req, res) => res.json(await db.one(
  `SELECT (SELECT count(*)::int FROM users WHERE role='professor') AS professors,
          (SELECT count(*)::int FROM students) AS students, (SELECT count(*)::int FROM sections) AS sections,
          (SELECT count(*)::int FROM exams) AS exams,
          (SELECT count(*)::int FROM attempts WHERE status='in_progress') AS live_attempts`))));

module.exports = router;
