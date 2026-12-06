// Student passwords: scrypt (memory-hard, runs on the libuv thread pool so logins during an
// exam-start burst do not block the event loop). Staff passwords use bcrypt (see routes/auth.js).
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const N = 2 ** 15, R = 8, P = 1, KEYLEN = 32;
const OPTS = { N, r: R, p: P, maxmem: 96 * 1024 * 1024 };

async function hash(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, KEYLEN, OPTS);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

async function verify(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt, key] = parts;
  const expected = Buffer.from(key, 'base64url');
  const got = await scrypt(String(password), Buffer.from(salt, 'base64url'), expected.length,
    { N: Number(n), r: Number(r), p: Number(p), maxmem: 96 * 1024 * 1024 });
  return crypto.timingSafeEqual(got, expected);
}

// Readable initial password: 12 chars from an unambiguous alphabet.
const ALPHA = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generate(len = 12) {
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHA[crypto.randomInt(ALPHA.length)];
  return s;
}

let dummy;
// Burn the same CPU for unknown accounts so response time does not reveal which IDs exist.
async function dummyVerify(password) {
  dummy ||= await hash('atlas-dummy');
  await verify(password, dummy);
}

module.exports = { hash, verify, generate, dummyVerify };
