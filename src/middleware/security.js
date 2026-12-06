const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const config = require('../config');
const { ApiError } = require('../lib/errors');

const helmetMw = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  hsts: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  referrerPolicy: { policy: 'no-referrer' },
});

// Redirect to HTTPS when running behind a TLS-terminating proxy (Render, Vercel, etc.).
function forceHttps(req, res, next) {
  if (!config.isProd || req.secure || req.path === '/healthz') return next();
  return res.redirect(308, `https://${req.get('host')}${req.originalUrl}`);
}

// Reject cross-origin state-changing requests (defense in depth on top of SameSite=Strict + CSRF token).
function originCheck(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const o = req.get('origin');
  if (o && new URL(o).host !== req.get('host')) return next(new ApiError(403, 'Cross-origin request blocked'));
  next();
}

const limiter = (windowMs, max, message, extra = {}) => rateLimit({
  windowMs, max, standardHeaders: true, legacyHeaders: false, ...extra,
  handler: (req, res, next) => next(new ApiError(429, message)),
});

module.exports = {
  helmetMw, forceHttps, originCheck,
  apiLimiter: limiter(60000, 600, 'Too many requests'),
  loginLimiter: limiter(15 * 60000, 30, 'Too many login attempts. Try again later.'),
  // Classrooms often share one NAT address: count only failures, per IP+student, with a generous per-IP ceiling.
  enterLimiter: limiter(5 * 60000, 8, 'Too many failed entry attempts for this student. Try again in a few minutes.', {
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.studentNo || '').toLowerCase().slice(0, 40)}`,
  }),
  // Guessing class join codes: failures only, per signed-in student.
  joinLimiter: limiter(10 * 60000, 10, 'Too many wrong class codes. Try again in a few minutes.', {
    skipSuccessfulRequests: true, keyGenerator: (req) => `join|${req.account?.id}`,
  }),
  enterIpLimiter: limiter(5 * 60000, 300, 'Too many failed entry attempts from this network.', { skipSuccessfulRequests: true }),
};
