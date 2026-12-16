// One projection before the suite runs, and a refusal if the database is not disposable.
//
// Registration, replay, linking and the device listeners all read the operational switch. A suite
// running against a database whose `protocols` table has never been provisioned would refuse every
// registration (the switch is fail-closed) and defer every device, which is the right production
// answer and a useless test fixture. This runs the same sync the
// deployment runs, once, after checking the database is disposable.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

module.exports = async () => {
  const url = process.env.AWCIT_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) return; // every suite skips itself when no database is configured
  const parsed = new URL(url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) || parsed.search || !/_test$/.test(parsed.pathname)) {
    throw new Error('refusing to provision: the database is not a disposable local test database');
  }
  const repoRoot = path.resolve(__dirname, '../../..');
  execFileSync(process.execPath, [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', url, '--apply'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
};
