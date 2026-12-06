// RFC 6238 TOTP (SHA-1, 6 digits, 30s) without external dependencies.
const crypto = require('crypto');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(buf) {
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function unbase32(s) {
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
const generateSecret = () => base32(crypto.randomBytes(20));

function code(secret, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
function verify(secret, token, now = Date.now()) {
  if (!/^\d{6}$/.test(String(token))) return false;
  const c = Math.floor(now / 30000);
  for (const d of [-1, 0, 1]) if (code(secret, c + d) === String(token)) return true;
  return false;
}
const otpauthUri = (secret, email) =>
  `otpauth://totp/ATLAS:${encodeURIComponent(email)}?secret=${secret}&issuer=ATLAS&digits=6&period=30`;

module.exports = { generateSecret, verify, otpauthUri, code };
