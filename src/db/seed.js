// Demo data for testing the Admin, Professor and Student workflows. Safe to re-run.
// Production: creates only the admin account (random password printed once) and requires ALLOW_SEED=true.
const bcrypt = require('bcryptjs');
const db = require('./index');
const migrate = require('./migrate');
const config = require('../config');
const password = require('../lib/password');
const crypto = require('crypto');

const DAY = 86400000;

async function seed() {
  await migrate();
  if (config.isProd && process.env.ALLOW_SEED !== 'true') throw new Error('Refusing to seed in production without ALLOW_SEED=true');
  const adminPw = process.env.SEED_ADMIN_PASSWORD || (config.isProd ? crypto.randomBytes(9).toString('base64url') : 'Admin#12345');
  const profPw = process.env.SEED_PROF_PASSWORD || 'Prof#123456';
  const studentPw = process.env.SEED_STUDENT_PASSWORD || 'Student#123';
  const h = (p) => bcrypt.hash(p, config.bcryptRounds);

  const upsertUser = async (role, email, name, pw) => (await db.query(
    `INSERT INTO users(role, email, full_name, password_hash) VALUES ($1,$2,$3,$4)
     ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name RETURNING id`, [role, email, name, await h(pw)]))[0].id;

  await upsertUser('admin', 'admin@atlas.test', 'System Administrator', adminPw);
  if (config.isProd) {
    console.log(`\nSeed complete (production).\n  Admin: admin@atlas.test / ${adminPw}\n  Change this password after the first sign in.\n`);
    return;
  }

  const prof1 = await upsertUser('professor', 'prof@atlas.test', 'Prof. Ada Reyes', profPw);
  const prof2 = await upsertUser('professor', 'prof2@atlas.test', 'Prof. Ben Torres', profPw);

  const term = (await db.query(
    `INSERT INTO terms(name, academic_year, start_date, end_date) VALUES ('AY 2025-2026 Term 2','2025-2026','2026-01-05','2026-05-30')
     ON CONFLICT (name) DO UPDATE SET academic_year = EXCLUDED.academic_year,
       start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date RETURNING id`))[0].id;
  const course = async (code, title) => (await db.query(
    `INSERT INTO courses(code, title) VALUES ($1,$2) ON CONFLICT (code) DO UPDATE SET title = EXCLUDED.title RETURNING id`, [code, title]))[0].id;

  const it108CourseId = await course('IT 108', 'Information Assurance and Security');
  const oldCsCourse = await db.one("SELECT id FROM courses WHERE code='CS301'");
  if (oldCsCourse) {
    await db.query("UPDATE sections SET course_id=$1, join_code=CASE WHEN join_code='CS301A' THEN $3 ELSE join_code END WHERE course_id=$2", [it108CourseId, oldCsCourse.id, 'IT108A']);
    await db.query('DELETE FROM courses WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM sections WHERE course_id=$1)', [oldCsCourse.id]);
  }
  await db.query("UPDATE sections SET join_code='IT108A' WHERE course_id=$1 AND name='BSIT 3D'", [it108CourseId]);
  await db.query("UPDATE exams SET title='IT 108 Quiz 1: Security Fundamentals' WHERE title='CS301 Quiz 1: Security Fundamentals'");
  await db.query("UPDATE exams SET title='IT 108 Midterm Examination' WHERE title='CS301 Midterm Examination'");
  const section = async (courseId, name, prof, joinCode) => (await db.query(
    `INSERT INTO sections(term_id, course_id, name, professor_id, join_code) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (term_id, course_id, name) DO UPDATE SET professor_id = EXCLUDED.professor_id, join_code = EXCLUDED.join_code RETURNING id`,
    [term, courseId, name, prof, joinCode]))[0].id;

  const secA = await section(await course('IT 108', 'Information Assurance and Security'), 'BSIT 3D', prof1, 'IT108A');
  const secB = await section(await course('IT107', 'Computer Programming'), 'BSIT 3D', prof2, 'IT107B');

  const people = [['2024-0001', 'Juan Dela Cruz'], ['2024-0002', 'Maria Santos'], ['2024-0003', 'Pedro Penduko'], ['2024-0004', 'Ana Villanueva'], ['2024-0005', 'Luis Garcia']];
  const pwHash = await password.hash(studentPw);
  for (const [no, name] of people) {
    const sid = (await db.query(
      `INSERT INTO students(student_no, full_name, password_hash) VALUES ($1,$2,$3)
       ON CONFLICT (lower(student_no)) DO UPDATE SET full_name = EXCLUDED.full_name, password_hash = EXCLUDED.password_hash, failed_logins = 0, locked_until = NULL
       RETURNING id`, [no, name, pwHash]))[0].id;
    await db.query(`INSERT INTO enrollments(student_id, section_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [sid, secA]);
  }

  const mc = (topic, difficulty, prompt, opts, ans) => ['multiple_choice', topic, difficulty, prompt, 1, opts.map((t, i) => ({ id: `o${i + 1}`, text: t })), `o${ans + 1}`];
  const QUESTIONS = [
    mc('CIA', 'easy', 'Which property of the CIA triad ensures data is not disclosed to unauthorized parties?', ['Integrity', 'Confidentiality', 'Availability', 'Non-repudiation'], 1),
    mc('CIA', 'easy', 'A DDoS attack primarily targets which CIA property?', ['Confidentiality', 'Integrity', 'Availability', 'Authenticity'], 2),
    mc('Crypto', 'medium', 'Which algorithm is designed for password hashing?', ['SHA-1', 'MD5', 'bcrypt', 'AES-ECB'], 2),
    mc('Web', 'medium', 'Which cookie attribute prevents JavaScript from reading a cookie?', ['Secure', 'HttpOnly', 'SameSite', 'Path'], 1),
    mc('Web', 'hard', 'Which control best prevents SQL injection?', ['Input length limits', 'Client-side validation', 'Parameterized queries', 'Hiding error pages'], 2),
    ['true_false', 'Crypto', 'easy', 'Hashing is a reversible operation.', 1, [{ id: 'true', text: 'True' }, { id: 'false', text: 'False' }], false],
    ['true_false', 'Web', 'medium', 'HTTPS protects data in transit between browser and server.', 1, [{ id: 'true', text: 'True' }, { id: 'false', text: 'False' }], true],
    ['identification', 'CIA', 'easy', 'What does the "A" in the CIA triad stand for?', 1, [], ['Availability']],
    ['identification', 'Web', 'medium', 'What does XSS stand for?', 1, [], ['Cross-Site Scripting', 'Cross Site Scripting']],
    ['short_answer', 'Crypto', 'hard', 'Name the standard that defines TOTP one-time passwords (RFC number).', 2, [], ['RFC 6238', '6238']],
  ];

  async function makeExam(owner, sectionId, { title, topic, instructions, start, end, minutes, picks }) {
    if (await db.one('SELECT 1 FROM exams WHERE owner_id = $1 AND title = $2', [owner, title])) return;
    const ids = [];
    for (const i of picks) {
      const [type, qtopic, diff, prompt, pts, opts, ans] = QUESTIONS[i];
      ids.push((await db.query(
        `INSERT INTO questions(owner_id,type,topic,difficulty,prompt,points,options,answer) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [owner, type, qtopic, diff, prompt, pts, JSON.stringify(opts), JSON.stringify(ans)]))[0].id);
    }
    const exam = (await db.query(
      `INSERT INTO exams(owner_id, section_id, title, topic, instructions, start_at, end_at, duration_min, passing_score, max_tab_switches, max_suspicion,
         auto_action, status, published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,60,3,100,'submit','published', now() - interval '2 days') RETURNING id`,
      [owner, sectionId, title, topic, instructions, start, end, minutes]))[0].id;
    for (let i = 0; i < ids.length; i++) await db.query(
      'INSERT INTO exam_questions(exam_id, question_id, position) VALUES ($1,$2,$3)', [exam, ids[i], i]);
  }

  const now = Date.now();
  await makeExam(prof1, secA, { title: 'IT 108 Quiz 1: Security Fundamentals', topic: 'Quizzes', instructions: 'Answer all questions. Do not leave fullscreen.',
    start: new Date(now - 3600000), end: new Date(now + 14 * DAY), minutes: 30, picks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] });
  await makeExam(prof1, secA, { title: 'IT 108 Midterm Examination', topic: 'Midterm', instructions: 'Closed book. Your session is monitored.',
    start: new Date(now + 2 * DAY), end: new Date(now + 2 * DAY + 3 * 3600000), minutes: 60, picks: [0, 2, 4, 6, 8, 9] });
  await makeExam(prof2, secB, { title: 'IT107 Quiz 1: Programming Basics', topic: 'Quizzes', instructions: 'Short quiz. Answer everything.',
    start: new Date(now - 3600000), end: new Date(now + 10 * DAY), minutes: 20, picks: [5, 6, 7, 8] });

  console.log('\nSeed complete.');
  console.log(`  Admin:      admin@atlas.test  / ${adminPw}`);
  console.log(`  Professors: prof@atlas.test, prof2@atlas.test / ${profPw}`);
  console.log(`  Students:   2024-0001 .. 2024-0005 / ${studentPw}   (e.g. 2024-0001 = Juan Dela Cruz)`);
  console.log('  Join code for a second class (try the + button): IT107B\n');
}

module.exports = seed;
if (require.main === module) seed().then(() => db.close()).catch((e) => { console.error(e); process.exit(1); });
