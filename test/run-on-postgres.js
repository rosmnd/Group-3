// Runs the API test suite against a real PostgreSQL server (via the `pg` driver), not PGlite.
// Starts a throwaway local server using the embedded-postgres dev dependency. Run: npm run test:pg
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

(async () => {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-pg-'));
  const port = 54000 + Math.floor(Math.random() * 900);
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'atlas-test', port, persistent: false, onLog: () => {}, onError: () => {} });
  let code = 1;
  try {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('atlas_test');
    const url = `postgresql://postgres:atlas-test@localhost:${port}/atlas_test`;
    console.log(`PostgreSQL ready on port ${port}; running tests through the pg driver...`);
    code = await new Promise((resolve) => {
      const p = spawn(process.execPath, ['--test', 'test/e2e.test.js'], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
      p.on('exit', (c) => resolve(c ?? 1));
    });
  } catch (e) {
    console.error(e);
  } finally {
    await pg.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(code);
})();
