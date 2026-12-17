import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';

/**
 * The import, run against a real PostgreSQL.
 *
 * The migration and the import are the two things a browser cannot prove: 2 192 rows linked to the
 * protocols that exist, 24 rows left unlinked because they name a group rather than a protocol, and a
 * curated row that keeps its notes when the published list names the same device. Every assertion
 * here is a count taken from the database afterwards, not from the script's own report.
 *
 * The suite clears only the rows it created (source `traccar-devices`, plus the one curated row it
 * inserts), so it can run next to the other suites.
 */
const run = process.env.AWCIT_TEST_DATABASE_URL || process.env.DATABASE_URL ? describe : describe.skip;
const repoRoot = path.resolve(__dirname, '../../..');

run('the device catalog import', () => {
  const prisma: PrismaClient = createTestPrisma();
  const script = path.join(repoRoot, 'scripts/db/import-device-catalog.mjs');
  const dbUrl = process.env.DATABASE_URL!;

  const runImport = (extra: string[] = []) =>
    JSON.parse(
      execFileSync(process.execPath, [script, '--db', dbUrl, ...extra], { cwd: repoRoot, encoding: 'utf8' }),
    );

  const syncProtocols = path.join(repoRoot, 'scripts/db/sync-protocols.mjs');

  beforeAll(async () => {
    // The order a deployment runs in: the registry is projected into `protocols` and `device_models`
    // first, then the published list is imported on top of it. Without the first step there is no
    // protocol for a published row to link to, and the test would be measuring an empty table.
    execFileSync(process.execPath, [syncProtocols, '--db', dbUrl, '--apply'], { cwd: repoRoot, encoding: 'utf8' });
    await prisma.deviceModelCatalog.deleteMany({ where: { source: 'traccar-devices' } });
    // A note on a curated row, so the adoption path has something to lose if it overwrote instead,
    // and a cleared source url so adoption is genuinely pending whatever another suite did first.
    await prisma.deviceModelCatalog.updateMany({
      where: { source: 'overlay' },
      data: { sourceUrl: null },
    });
    await prisma.deviceModelCatalog.updateMany({
      where: { source: 'overlay', catalogKey: 'teltonika fmb920|teltonika' },
      data: { notes: 'seen on a client device' },
    });
  }, 180000);

  afterAll(async () => {
    await prisma.deviceModelCatalog.deleteMany({ where: { source: 'traccar-devices' } });
    await prisma.deviceModelCatalog.updateMany({
      where: { source: 'overlay', catalogKey: 'teltonika fmb920|teltonika' },
      data: { notes: null, sourceUrl: null },
    });
    await prisma.$disconnect();
  }, 120000);

  it('writes the published list once, and writes nothing the second time', async () => {
    const first = runImport(['--apply']);
    expect(first.mode).toBe('apply');
    expect(first.publishedRows).toBe(2192);
    // Technically eligible: every row whose protocol this repository ships a tested manifest for -
    // teltonika, gt06 and gl200. That is 300, and it is not the number the activation screen shows:
    // a model is available only while an operator has its protocol switched on.
    expect(first.registrableRows).toBe(300);
    expect(first.rowsWithoutProtocol).toBe(24);
    // The six curated models are the same six devices the published list names, so they are adopted
    // rather than inserted twice.
    expect(first.toInsert).toBe(2186);
    expect(first.toAdopt).toBe(6);

    const second = runImport(['--apply']);
    expect(second.toInsert).toBe(0);
    expect(second.toUpdate).toBe(0);
    expect(second.toAdopt).toBe(0);
    expect(second.unchanged).toBe(2192);
  }, 180000);

  it('leaves every published row in the database, linked where a protocol exists', async () => {
    // 2 192 published rows, of which the six the registry names by hand keep source `overlay`: they
    // are the same six devices the published list prints, so they were adopted rather than duplicated.
    const imported = await prisma.deviceModelCatalog.count({ where: { source: 'traccar-devices' } });
    const curated = await prisma.deviceModelCatalog.count({ where: { source: 'overlay' } });
    expect(imported).toBe(2186);
    expect(curated).toBe(6);
    expect(imported + curated).toBe(2192);

    const unlinked = await prisma.deviceModelCatalog.count({ where: { source: 'traccar-devices', protocolId: null } });
    expect(unlinked).toBe(24);

    // The published protocols are the protocols table's, not a copy: a row links only to a row that
    // exists. Anything else would be a link to nothing.
    const dangling = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM device_models m
      LEFT JOIN protocols p ON p.id = m.protocol_id
      WHERE m.source = 'traccar-devices' AND m.protocol_id IS NOT NULL AND p.id IS NULL`;
    expect(Number(dangling[0].count)).toBe(0);

    // Every row, whatever wrote it: the six adopted ones are the same six published devices, and the
    // count the screen shows is about models that can be registered, not about who wrote the row.
    const registrable = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM device_models m
      JOIN protocols p ON p.id = m.protocol_id
      WHERE p.lifecycle IN ('enabled', 'tested', 'verified')`;
    expect(Number(registrable[0].count)).toBe(300);

    // The number the activation screen filters on: eligible AND switched on. gl200 is suspended in
    // this database (the column's default), so its 100 models are eligible and not available.
    const available = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM device_models m
      JOIN protocols p ON p.id = m.protocol_id
      WHERE p.lifecycle IN ('enabled', 'tested', 'verified') AND p.operational_status = 'active'`;
    expect(Number(available[0].count)).toBe(200);
    const gl200 = await prisma.$queryRaw<{ lifecycle: string; operational_status: string; models: bigint }[]>`
      SELECT p.lifecycle, p.operational_status, count(*)::bigint AS models FROM device_models m
      JOIN protocols p ON p.id = m.protocol_id
      WHERE p.id = 'gl200' GROUP BY 1, 2`;
    expect(gl200.map((r) => [r.lifecycle, r.operational_status, Number(r.models)])).toEqual([['tested', 'suspended', 100]]);
  }, 120000);

  it('survives an interrupted import: a rerun writes only what is missing', async () => {
    // An import that stops half way leaves the database with part of the list. The rerun has to find
    // the rest and write nothing twice, which is what makes the deploy step safe to run again.
    const removed = await prisma.$executeRaw`
      DELETE FROM device_models WHERE id IN (
        SELECT id FROM device_models WHERE source = 'traccar-devices' ORDER BY catalog_key LIMIT 100
      )`;
    expect(Number(removed)).toBe(100);

    // The check reports the gap as a failure, so a release cannot pass on a partial catalog.
    let checkStatus = 0;
    try {
      runImport(['--check']);
    } catch (error) {
      checkStatus = (error as { status?: number }).status ?? 0;
    }
    expect(checkStatus).not.toBe(0);

    const rerun = runImport(['--apply']);
    expect(rerun.toInsert).toBe(100);
    expect(rerun.unchanged).toBe(2092);
    expect(await prisma.deviceModelCatalog.count({ where: { source: 'traccar-devices' } })).toBe(2186);
    expect(await prisma.deviceModelCatalog.count({ where: { source: 'overlay' } })).toBe(6);

    // And now the check is clean, which is what the deploy step requires before the slot switch.
    const clean = runImport(['--check']);
    expect(clean.toInsert + clean.toUpdate + clean.toAdopt).toBe(0);
  }, 180000);

  it('keeps the curated row, its notes and its source', async () => {
    const row = await prisma.deviceModelCatalog.findUnique({ where: { catalogKey: 'teltonika fmb920|teltonika' } });
    expect(row).toMatchObject({ source: 'overlay', notes: 'seen on a client device', protocolId: 'teltonika' });
    // Only the facts the published list adds were filled in.
    expect(row?.sourceUrl).toBe('https://www.traccar.org/devices/');
  });

  it('never stores a manufacturer it could not source', async () => {
    // A306 is published and no company in the curated table claims it: the row is there, the company
    // is empty, and nothing was derived from the name.
    const row = await prisma.deviceModelCatalog.findFirst({ where: { displayName: 'A306', source: 'traccar-devices' } });
    expect(row).not.toBeNull();
    expect(row?.manufacturer).toBeNull();
    expect(row?.model).toBe('A306');
  });
});
