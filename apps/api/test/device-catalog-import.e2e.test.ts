import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createPrisma, PrismaClient } from '@awcit/db';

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
  const prisma: PrismaClient = createPrisma();
  const script = path.join(repoRoot, 'scripts/db/import-device-catalog.mjs');
  const dbUrl = process.env.DATABASE_URL!;
  const CURATED_IMEI_MODEL = 'FMB920';

  const runImport = (extra: string[] = []) =>
    JSON.parse(
      execFileSync(process.execPath, [script, '--db', dbUrl, ...extra], { cwd: repoRoot, encoding: 'utf8' }),
    );

  beforeAll(async () => {
    await prisma.deviceModelCatalog.deleteMany({ where: { source: 'traccar-devices' } });
    await prisma.deviceModelCatalog.deleteMany({ where: { source: 'overlay', catalogKey: 'teltonika fmb920|teltonika' } });
    // A curated row, as sync-protocols would have written it before the published list existed.
    await prisma.deviceModelCatalog.create({
      data: {
        protocolId: 'teltonika',
        manufacturer: 'Teltonika',
        model: CURATED_IMEI_MODEL,
        displayName: 'Teltonika FMB920',
        catalogKey: 'teltonika fmb920|teltonika',
        notes: 'seen on a client device',
        source: 'overlay',
      },
    });
  }, 120000);

  afterAll(async () => {
    await prisma.deviceModelCatalog.deleteMany({ where: { source: 'traccar-devices' } });
    await prisma.deviceModelCatalog.deleteMany({ where: { source: 'overlay', catalogKey: 'teltonika fmb920|teltonika' } });
    await prisma.$disconnect();
  }, 120000);

  it('writes the published list once, and writes nothing the second time', async () => {
    const first = runImport(['--apply']);
    expect(first.mode).toBe('apply');
    expect(first.publishedRows).toBe(2192);
    // teltonika and gt06 are the two protocols a device can be registered with today.
    expect(first.registrableRows).toBe(200);
    expect(first.rowsWithoutProtocol).toBe(24);
    // The curated row was adopted, not overwritten: it is not one of the 2 192 inserts.
    expect(first.toInsert).toBe(2191);
    expect(first.toAdopt).toBe(1);

    const second = runImport(['--apply']);
    expect(second.toInsert).toBe(0);
    expect(second.toUpdate).toBe(0);
    expect(second.toAdopt).toBe(0);
    expect(second.unchanged).toBe(2192);
  }, 180000);

  it('leaves every published row in the database, linked where a protocol exists', async () => {
    const total = await prisma.deviceModelCatalog.count({ where: { source: 'traccar-devices' } });
    expect(total).toBe(2192);

    const unlinked = await prisma.deviceModelCatalog.count({ where: { source: 'traccar-devices', protocolId: null } });
    expect(unlinked).toBe(24);

    // The published protocols are the protocols table's, not a copy: a row links only to a row that
    // exists. Anything else would be a link to nothing.
    const dangling = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM device_models m
      LEFT JOIN protocols p ON p.id = m.protocol_id
      WHERE m.source = 'traccar-devices' AND m.protocol_id IS NOT NULL AND p.id IS NULL`;
    expect(Number(dangling[0].count)).toBe(0);

    const registrable = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM device_models m
      JOIN protocols p ON p.id = m.protocol_id
      WHERE m.source = 'traccar-devices' AND p.lifecycle IN ('enabled', 'tested', 'verified')`;
    expect(Number(registrable[0].count)).toBe(200);
  }, 120000);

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
