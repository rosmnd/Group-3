// Object-level authorization: professors only touch their own exams/questions; admins see everything.
const db = require('../db');
const { forbidden, notFound, bad } = require('../lib/errors');

const intParam = (v, name = 'id') => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw bad(`Invalid ${name}`);
  return n;
};

async function loadExam(user, examId) {
  const e = await db.one('SELECT * FROM exams WHERE id = $1', [intParam(examId)]);
  if (!e) throw notFound('Exam not found');
  if (user.role !== 'admin' && e.owner_id !== user.id) throw forbidden('Not your exam');
  return e;
}

async function loadAttempt(user, attemptId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(attemptId))) throw bad('Invalid attempt id');
  const a = await db.one('SELECT * FROM attempts WHERE id = $1', [attemptId]);
  if (!a) throw notFound('Attempt not found');
  const exam = await loadExam(user, a.exam_id);
  return { attempt: a, exam };
}

// Professors may only use sections they are assigned to.
async function assertSection(user, sectionId) {
  const s = await db.one(
    `SELECT s.*, c.code AS course_code FROM sections s JOIN courses c ON c.id = s.course_id WHERE s.id = $1`, [intParam(sectionId, 'section')]);
  if (!s) throw notFound('Section not found');
  if (user.role !== 'admin' && s.professor_id !== user.id) throw forbidden('You are not assigned to this section');
  return s;
}

module.exports = { intParam, loadExam, loadAttempt, assertSection };
