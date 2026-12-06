const fs = require('fs');
const path = require('path');
const db = require('./index');

async function migrate() {
  await db.init();
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const dir = path.join(__dirname, 'migrations');
  const done = new Set((await db.query('SELECT name FROM schema_migrations')).map((r) => r.name));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await db.tx(async (t) => {
      await t.exec(sql);
      await t.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    });
    console.log('applied', f);
  }
}

module.exports = migrate;
if (require.main === module) migrate().then(() => db.close()).catch((e) => { console.error(e); process.exit(1); });
