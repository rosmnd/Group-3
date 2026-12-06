const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');
const rules = require('../services/rules');
const monitor = require('../services/monitor');
const attempts = require('../services/attempts');
const { ApiError, forbidden, wrap } = require('../lib/errors');
const { randomId, safeEqual, sha256 } = require('../lib/crypto');

const STAFF_COOKIE = 'atlas_staff';
const STUDENT_COOKIE = 'atlas_exam';

const cookieOpts = (maxAgeMs) => ({
  httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: '/', maxAge: maxAgeMs,
});

const clientIp = (req) => req.ip || req.socket?.remoteAddress || '';
const fingerprint = (req) => sha256(req.get('user-agent') || '');

// ---- Staff (admin/professor) ----
function issueStaffSession(res, user) {
  const csrf = randomId(16);
  const token = jwt.sign({ uid: user.id, role: user.role, tv: user.token_version, csrf }, config.jwtSecret,
    { expiresIn: `${config.staffSessionHours}h`, algorithm: 'HS256' });
  res.cookie(STAFF_COOKIE, token, cookieOpts(config.staffSessionHours * 3600000));
  return csrf;
}

async function loadStaff(token) {
  const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  const u = await db.one('SELECT id, role, email, full_name, active, token_version, totp_enabled FROM users WHERE id = $1', [p.uid]);
  if (!u || !u.active || u.token_version !== p.tv) throw new ApiError(401, 'Session expired');
  return { user: u, csrf: p.csrf };
}

const staffAuth = wrap(async (req, res, next) => {
  const t = req.cookies[STAFF_COOKIE];
  if (!t) throw new ApiError(401, 'Not signed in');
  try {
    const { user, csrf } = await loadStaff(t);
    req.user = user;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !safeEqual(req.get('x-csrf-token') || '', csrf)) throw forbidden('CSRF token invalid');
    req.csrf = csrf;
    next();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(401, 'Session expired');
  }
});

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : next(forbidden('Insufficient role'));

// ---- Student account session (portal). Separate from the per-exam attempt session below. ----
const ACCOUNT_COOKIE = 'atlas_student';

function issueAccountSession(res, student) {
  const csrf = randomId(16);
  const token = jwt.sign({ sid: student.id, tv: student.token_version, csrf }, config.jwtSecret, { expiresIn: '12h', algorithm: 'HS256' });
  res.cookie(ACCOUNT_COOKIE, token, cookieOpts(12 * 3600000));
  return csrf;
}

const accountAuth = wrap(async (req, res, next) => {
  const t = req.cookies[ACCOUNT_COOKIE];
  if (!t) throw new ApiError(401, 'Not signed in');
  let p;
  try { p = jwt.verify(t, config.jwtSecret, { algorithms: ['HS256'] }); } catch { throw new ApiError(401, 'Session expired'); }
  const s = await db.one('SELECT id, student_no, full_name, active, token_version FROM students WHERE id = $1', [p.sid]);
  if (!s || !s.active || s.token_version !== p.tv) throw new ApiError(401, 'Session expired');
  if (!['GET', 'HEAD'].includes(req.method) && !safeEqual(req.get('x-csrf-token') || '', p.csrf)) throw forbidden('CSRF token invalid');
  req.account = s;
  req.csrf = p.csrf;
  next();
});

// ---- Student exam session ----
function issueStudentSession(res, attempt, jti) {
  const csrf = randomId(16);
  const token = jwt.sign({ aid: attempt.id, jti, csrf }, config.jwtSecret, { expiresIn: '12h', algorithm: 'HS256' });
  res.cookie(STUDENT_COOKIE, token, cookieOpts(12 * 3600000));
  return csrf;
}

// Verifies the token, single-use binding (jti), and browser/IP fingerprint. Used by REST and WS.
async function resolveStudent(token, ip, ua) {
  let p;
  try { p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }); } catch { throw new ApiError(401, 'Session expired'); }
  let a = await db.one('SELECT * FROM attempts WHERE id = $1', [p.aid]);
  if (!a || a.token_jti !== p.jti) throw new ApiError(401, 'This session is no longer valid');
  const r = await rules.get();
  if (r.session.bindUserAgent && a.fp_hash !== sha256(ua || '')) throw new ApiError(403, 'Browser fingerprint mismatch');
  if (r.session.bindIp && a.ip !== ip) {
    await monitor.recordEvent(a, 'ip_change', { from: a.ip, to: ip }, ip);
    throw new ApiError(403, 'Network address changed. Ask your proctor to release your session.');
  }
  a = await attempts.enforceDeadline(a);
  return { attempt: a, csrf: p.csrf };
}

const studentAuth = wrap(async (req, res, next) => {
  const t = req.cookies[STUDENT_COOKIE];
  if (!t) throw new ApiError(401, 'No exam session');
  const { attempt, csrf } = await resolveStudent(t, clientIp(req), req.get('user-agent'));
  if (!['GET', 'HEAD'].includes(req.method) && !safeEqual(req.get('x-csrf-token') || '', csrf)) throw forbidden('CSRF token invalid');
  req.attempt = attempt;
  req.csrf = csrf;
  next();
});

module.exports = {
  STAFF_COOKIE, STUDENT_COOKIE, ACCOUNT_COOKIE, issueAccountSession, accountAuth, cookieOpts, clientIp, fingerprint,
  issueStaffSession, loadStaff, staffAuth, requireRole, issueStudentSession, resolveStudent, studentAuth,
};
