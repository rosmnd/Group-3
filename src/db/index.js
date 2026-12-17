// Database adapter. PostgreSQL (pg) when DATABASE_URL is set, otherwise an embedded
// PostgreSQL (PGlite) so the app runs locally with zero setup. Same SQL either way.
const config = require('../config');

let impl;

async function init() {
  if (impl) return impl;
  if (config.databaseUrl) {
    const { Pool, types } = require('pg');
    types.setTypeParser(20, (v) => Number(v));   // int8
    types.setTypeParser(1082, (v) => v);         // date as 'YYYY-MM-DD' (no timezone shift)
    types.setTypeParser(1700, (v) => Number(v)); // numeric
    const pool = new Pool({
      connectionString: config.databaseUrl,
      max: Number(process.env.PG_POOL_MAX) || 10,
      ssl: /localhost|127\.0\.0\.1/.test(config.databaseUrl) ? false : { rejectUnauthorized: true },
    });
    impl = {
      kind: 'pg',
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      tx: async (fn) => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const r = await fn({ query: async (s, p) => (await c.query(s, p)).rows, exec: async (s) => { await c.query(s); } });
          await c.query('COMMIT');
          return r;
        } catch (e) {
          await c.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          c.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    const fs = require('fs');
    const path = require('path');
    let dir = process.env.PGLITE_MEMORY === 'true' ? undefined : config.pgliteDir;
    if (dir) {
      dir = path.resolve(dir);
      fs.mkdirSync(path.dirname(dir), { recursive: true });
    }
    let db;
    try {
      db = new PGlite(dir);
      await db.waitReady;
    } catch (error) {
      if (!dir) throw error;
      console.warn(`PGlite: persistent database failed to initialize (${error.message}); using memory`);
      db = new PGlite();
      await db.waitReady;
    }
    const P = { parsers: { 1700: (v) => Number(v) } };
    const norm = (rows) => rows.map((r) => {
      for (const k in r) if (typeof r[k] === 'bigint') r[k] = Number(r[k]);
      return r;
    });
    impl = {
      kind: 'pglite',
      query: async (sql, params) => norm((await db.query(sql, params, P)).rows),
      tx: (fn) => db.transaction((t) => fn({ query: async (s, p) => norm((await t.query(s, p, P)).rows), exec: async (s) => { await t.exec(s); } })),
      close: () => db.close(),
    };
  }
  return impl;
}

const api = {
  init,
  query: (sql, params = []) => impl.query(sql, params),
  one: async (sql, params = []) => (await impl.query(sql, params))[0] || null,
  tx: (fn) => impl.tx(fn),
  close: () => impl && impl.close(),
  get kind() { return impl && impl.kind; },
};
module.exports = api;
