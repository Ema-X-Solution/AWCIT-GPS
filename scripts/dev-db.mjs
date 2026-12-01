// Starts a throwaway local PostgreSQL (no Docker needed) for development and tests.
// Usage: node scripts/dev-db.mjs   (keeps running; Ctrl+C to stop)
import EmbeddedPostgres from 'embedded-postgres';
import { rmSync } from 'node:fs';

const dir = new URL('../.local/pgdata', import.meta.url).pathname;
const port = Number(process.env.DEV_DB_PORT ?? 5433);
rmSync(dir, { recursive: true, force: true });
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'awcit', password: 'awcit', port, persistent: false });
await pg.initialise();
await pg.start();
await pg.createDatabase('awcit');
console.log(`READY postgresql://awcit:awcit@localhost:${port}/awcit`);
process.on('SIGINT', async () => { await pg.stop(); process.exit(0); });
process.on('SIGTERM', async () => { await pg.stop(); process.exit(0); });
setInterval(() => {}, 1 << 30);
