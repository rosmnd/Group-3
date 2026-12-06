const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const audit = require('../services/audit');
const totp = require('../lib/totp');
const { encrypt, decrypt } = require('../lib/crypto');
const { ApiError, wrap, parse, bad } = require('../lib/errors');
const { STAFF_COOKIE, cookieOpts, clientIp, issueStaffSession, staffAuth } = require('../middleware/auth');
const { loginLimiter } = require('../middleware/security');

const DUMMY_HASH = bcrypt.hashSync('atlas-dummy-password', 4);
const MAX_FAILS = 5, LOCK_MIN = 15;

const publicUser = (u) => ({ id: u.id, role: u.role, email: u.email, fullName: u.full_name, totpEnabled: u.totp_enabled });

router.post('/login', loginLimiter, wrap(async (req, res) => {
  const b = parse(z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200), totp: z.string().max(10).optional() }), req.body);
  const u = await db.one('SELECT * FROM users WHERE lower(email) = lower($1)', [b.email]);
  const ip = clientIp(req);
  if (u?.locked_until && new Date(u.locked_until) > new Date()) throw new ApiError(429, 'Account temporarily locked. Try again later.');
  const ok = await bcrypt.compare(b.password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok || !u.active) {
    if (u) {
      const lock = u.failed_logins + 1 >= MAX_FAILS;
      await db.query('UPDATE users SET failed_logins = $2, locked_until = $3 WHERE id = $1',
        [u.id, lock ? 0 : u.failed_logins + 1, lock ? new Date(Date.now() + LOCK_MIN * 60000) : null]);
      await audit.log({ id: u.id, role: u.role }, 'auth.login_failed', 'user', u.id, {}, ip);
    }
    throw new ApiError(401, 'Invalid email or password');
  }
  if (u.totp_enabled) {
    if (!b.totp) return res.status(401).json({ error: 'Authentication code required', needTotp: true });
    if (!totp.verify(decrypt(u.totp_secret), b.totp)) throw new ApiError(401, 'Invalid authentication code');
  }
  await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [u.id]);
  const csrf = issueStaffSession(res, u);
  await audit.log(u, 'auth.login', 'user', u.id, {}, ip);
  res.json({ user: publicUser(u), csrf });
}));

router.post('/logout', staffAuth, wrap(async (req, res) => {
  res.clearCookie(STAFF_COOKIE, cookieOpts());
  res.json({ ok: true });
}));

router.post('/logout-all', staffAuth, wrap(async (req, res) => {
  await db.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [req.user.id]);
  res.clearCookie(STAFF_COOKIE, cookieOpts());
  res.json({ ok: true });
}));

router.get('/me', staffAuth, (req, res) => res.json({ user: publicUser(req.user), csrf: req.csrf }));

router.post('/password', staffAuth, wrap(async (req, res) => {
  const b = parse(z.object({ current: z.string().max(200), next: z.string().min(10).max(200) }), req.body);
  const u = await db.one('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(b.current, u.password_hash))) throw new ApiError(401, 'Current password is incorrect');
  await db.query('UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1',
    [u.id, await bcrypt.hash(b.next, config.bcryptRounds)]);
  await audit.log(req.user, 'auth.password_changed', 'user', u.id, {}, clientIp(req));
  res.clearCookie(STAFF_COOKIE, cookieOpts());
  res.json({ ok: true });
}));

// ---- Optional 2FA (TOTP) ----
router.post('/2fa/setup', staffAuth, wrap(async (req, res) => {
  const u = await db.one('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (u.totp_enabled) throw bad('2FA is already enabled');
  const secret = totp.generateSecret();
  await db.query('UPDATE users SET totp_secret = $2 WHERE id = $1', [u.id, encrypt(secret)]);
  res.json({ secret, otpauth: totp.otpauthUri(secret, u.email) });
}));

router.post('/2fa/enable', staffAuth, wrap(async (req, res) => {
  const { code } = parse(z.object({ code: z.string().length(6) }), req.body);
  const u = await db.one('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (!u.totp_secret || !totp.verify(decrypt(u.totp_secret), code)) throw bad('Invalid code');
  await db.query('UPDATE users SET totp_enabled = TRUE WHERE id = $1', [u.id]);
  await audit.log(req.user, 'auth.2fa_enabled', 'user', u.id, {}, clientIp(req));
  res.json({ ok: true });
}));

router.post('/2fa/disable', staffAuth, wrap(async (req, res) => {
  const { password } = parse(z.object({ password: z.string().max(200) }), req.body);
  const u = await db.one('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(password, u.password_hash))) throw new ApiError(401, 'Password is incorrect');
  await db.query('UPDATE users SET totp_enabled = FALSE, totp_secret = NULL WHERE id = $1', [u.id]);
  await audit.log(req.user, 'auth.2fa_disabled', 'user', u.id, {}, clientIp(req));
  res.json({ ok: true });
}));

module.exports = router;
