// Append-only audit trail. Each row hashes the previous row (tamper evident), and a DB
// trigger rejects UPDATE/DELETE.
const db = require('../db');
const { sha256 } = require('../lib/crypto');

const GENESIS = '0'.repeat(64);

// jsonb does not preserve key order, so hash a canonical (sorted-key) form.
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);

const rowHash = (prev, r) =>
  sha256([prev, r.actor_id ?? '', r.actor_role ?? '', r.action, r.entity ?? '', r.entity_id ?? '', JSON.stringify(canon(r.detail)), r.created_at].join('|'));

async function log(actor, action, entity, entityId, detail = {}, ip = null) {
  const r = {
    actor_id: actor?.id ?? null, actor_role: actor?.role ?? 'system', action, entity: entity ?? null,
    entity_id: entityId == null ? null : String(entityId), detail, created_at: new Date().toISOString(),
  };
  await db.tx(async (t) => {
    await t.query('SELECT pg_advisory_xact_lock(7771)'); // serialize chain writers
    const last = (await t.query('SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1'))[0];
    const prev = last ? last.hash : GENESIS;
    await t.query(
      `INSERT INTO audit_logs(actor_id, actor_role, action, entity, entity_id, detail, ip, created_at, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [r.actor_id, r.actor_role, action, r.entity, r.entity_id, JSON.stringify(detail), ip, r.created_at, prev, rowHash(prev, r)]);
  });
}

// Recompute the whole chain. Returns {valid, brokenAt}.
async function verifyChain() {
  const rows = await db.query('SELECT * FROM audit_logs ORDER BY id');
  let prev = GENESIS;
  for (const r of rows) {
    const created = new Date(r.created_at).toISOString();
    if (r.prev_hash !== prev || r.hash !== rowHash(prev, { ...r, created_at: created })) return { valid: false, brokenAt: r.id };
    prev = r.hash;
  }
  return { valid: true, brokenAt: null };
}

module.exports = { log, verifyChain };
