require('dotenv').config({ quiet: true });
const crypto = require('crypto');

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function secret(name) {
  const v = env[name];
  if (v && v.length >= 32) return v;
  if (isProd) throw new Error(`${name} must be set (min 32 chars) in production`);
  // Dev only: stable per-process fallback; sessions reset on restart.
  return crypto.createHash('sha256').update(`dev-${name}`).digest('hex');
}

const rawDatabaseUrl = env.DATABASE_URL || '';
const databaseUrl = rawDatabaseUrl.includes('USER:PASSWORD@HOST/DBNAME')
  ? ''
  : rawDatabaseUrl;
if (isProd && !databaseUrl) throw new Error('DATABASE_URL (PostgreSQL) is required in production');

module.exports = {
  isProd,
  port: env.PORT === undefined ? 3000 : Number(env.PORT),
  appUrl: env.APP_URL || `http://localhost:${env.PORT || 3000}`,
  databaseUrl,
  pgliteDir: env.PGLITE_DIR || './data/pglite',
  jwtSecret: secret('JWT_SECRET'),
  dataKey: crypto.createHash('sha256').update(secret('DATA_ENCRYPTION_KEY')).digest(), // 32 bytes
  seedSecret: secret('SEED_SECRET'),
  trustProxy: env.TRUST_PROXY ? Number(env.TRUST_PROXY) : 0,
  staffSessionHours: Number(env.STAFF_SESSION_HOURS) || 8,
  bcryptRounds: Number(env.BCRYPT_ROUNDS) || 12,
  cookieSecure: isProd || env.COOKIE_SECURE === 'true',
};
