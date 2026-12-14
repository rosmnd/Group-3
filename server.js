const http = require('http');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const config = require('./src/config');
const db = require('./src/db');
const migrate = require('./src/db/migrate');
const security = require('./src/middleware/security');
const attempts = require('./src/services/attempts');
const wsServer = require('./src/ws/server');
const { ApiError } = require('./src/lib/errors');

function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(security.forceHttps, security.helmetMw, compression());
  app.get('/healthz', (req, res) => res.json({ ok: true }));

  app.use(express.json({ limit: '3mb' }));
  app.use(cookieParser());
  app.use('/api', security.originCheck, (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  // Staff routes get a general rate limit; student exam traffic is bursty and shares NAT addresses,
  // so it is protected by session binding instead.
  app.use('/api/auth', security.apiLimiter, require('./src/routes/auth'));
  app.use('/api/admin', security.apiLimiter, require('./src/routes/admin'));
  app.use('/api/professor', security.apiLimiter, require('./src/routes/professor'), require('./src/routes/reports'));
  app.use('/api/portal', require('./src/routes/portal'));
  app.use('/api/student', require('./src/routes/student'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  app.get('/login.html', (req, res) => res.redirect('/login'));
  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: config.isProd ? '1h' : 0 }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || 500, message = err.message, details = err.details;
    if (err.type === 'entity.too.large') { status = 413; message = 'Request too large'; }
    else if (err.type === 'entity.parse.failed') { status = 400; message = 'Malformed JSON'; }
    else if (err.code === '23505') { status = 409; message = 'A record with these values already exists'; }
    else if (err.code === '23503') { status = 409; message = 'Record is referenced by other data or a referenced record does not exist'; }
    else if (err.code === '23514' || err.code === '22P02' || err.code === '22007') { status = 400; message = 'Invalid value'; }
    else if (!(err instanceof ApiError)) { status = 500; message = 'Internal server error'; details = undefined; }
    if (status >= 500) console.error(err);
    res.status(status).json({ error: message, details });
  });
  return app;
}

async function start() {
  await migrate();
  const app = buildApp();
  const server = http.createServer(app);
  wsServer.attach(server, { trustProxy: config.trustProxy > 0 });
  const sweeper = setInterval(() => attempts.sweepExpired().catch((e) => console.error('sweep', e.message)), 5000);
  await new Promise((resolve) => server.listen(config.port, resolve));
  console.log(`ATLAS listening on port ${server.address().port} (db: ${db.kind})`);
  const shutdown = () => { clearInterval(sweeper); server.close(() => db.close()); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}

module.exports = { buildApp, start };
if (require.main === module) start().catch((e) => { console.error(e); process.exit(1); });
