// Deterministic seeded shuffling. Seed = HMAC(server secret, attemptId): unpredictable to
// students, reproducible by the server for grading and for printed papers.
const { hmac } = require('./crypto');
const config = require('../config');

const makeSeed = (sessionId) => hmac(config.seedSecret, `seed:${sessionId}`);

function prng(seedHex) {
  // mulberry32 seeded from the first 32 bits of the hex seed
  let a = parseInt(seedHex.slice(0, 8), 16) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

module.exports = { makeSeed, prng, shuffle };
