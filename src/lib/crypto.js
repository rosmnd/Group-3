const crypto = require('crypto');
const config = require('../config');

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const hmac = (key, s) => crypto.createHmac('sha256', key).update(String(s)).digest('hex');
const randomId = (bytes = 16) => crypto.randomBytes(bytes).toString('hex');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// AES-256-GCM for secrets at rest (e.g. TOTP seeds). Format: iv.tag.ciphertext (base64url)
function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', config.dataKey, iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.');
}
function decrypt(blob) {
  const [iv, tag, ct] = blob.split('.').map((s) => Buffer.from(s, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', config.dataKey, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

// Unambiguous alphabet (no 0/O/1/I).
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(prefix = 'EX', len = 5) {
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHA[crypto.randomInt(ALPHA.length)];
  const p = String(prefix).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'EX';
  return `${p}-${s}`;
}

const normName = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const normCode = (s) => String(s || '').trim().toUpperCase();

module.exports = { sha256, hmac, randomId, safeEqual, encrypt, decrypt, randomCode, normName, normCode, uuid: () => crypto.randomUUID() };
