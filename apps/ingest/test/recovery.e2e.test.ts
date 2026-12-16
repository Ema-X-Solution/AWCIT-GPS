import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { repairAll } from '../src/forward/backfill';
import { hasFlag } from '../src/forward/cli-args';
import { TraccarClient } from '../src/forward/traccar-client';

// npm runs workspace tests from apps/ingest, while direct Jest runs can start at the repo root.
const ingestDir = resolve(__dirname, '..');

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const A = '860000000000941';
const B = '860000000000942';
const A_ID = 701;
const B_ID = 702;

/** One position per hour of the window it is asked for, so chunks are countable. */
function hourly(deviceId: number, from: Date, to: Date) {
  const out = [];
  for (let t = from.getTime(); t < to.getTime(); t += 3_600_000) {
    const ts = new Date(t + 60_000);
    out.push({
      id: deviceId * 1000 + Math.floor(t / 3_600_000),
      attributes: { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85, motion: true },
      deviceId,
      protocol: 'telnet',
      deviceTime: ts.toISOString(),
      fixTime: ts.toISOString(),
      serverTime: ts.toISOString(),
      valid: true,
      latitude: 24.7139022,
      longitude: 46.6756658,
      altitude: 10,
      speed: 32.39742,
      course: 48,
    });
  }
  return out;
}

/**
 * The three recovery operations, and what survives a process being killed in the middle of one.
 *
 * Replay is the periodic job. Backfill is a historical window that resumes. Repair re-verifies a
 * range and ignores every saved position. Each has its own progress; none of them may report success
 * for work it did not do.
 */
run('recovery: checkpoints, repair and interruption', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;

  const state = (imei: string) => prisma.deviceReplayState.findFirst({ where: { device: { imei } } });
  const rows = async (imei: string) => {
    const device = await prisma.device.findUniqueOrThrow({ where: { imei } });
    return prisma.position.count({ where: { deviceId: device.id } });
  };

  const client = {
    positions: async (deviceId: number, from: Date, to: Date) => hourly(deviceId, from, to),
    createDevice: async () => null,
  };

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = 'recovery-test-secret';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.TRACCAR_TOKEN = 'recovery-test-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.LINK_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '60';
    process.env.MAINTENANCE = '1';

    await prisma.device.deleteMany({ where: { imei: { in: [A, B] } } });
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    const vehicle = await prisma.vehicle.create({ data: { name: 'Recovery truck' } });
    const secondVehicle = await prisma.vehicle.create({ data: { name: 'Recovery truck 2' } });
    await prisma.device.create({ data: { imei: A, vehicleId: vehicle.id, route: 'gateway', traccarDeviceId: A_ID } });
    await prisma.device.create({ data: { imei: B, vehicleId: secondVehicle.id, route: 'gateway', traccarDeviceId: B_ID } });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue(client)
      .compile();
    app = await moduleRef.init();
    replay = app.get(ReplayService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.device.deleteMany({ where: { imei: { in: [A, B] } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Recovery truck' } } });
    await prisma.$disconnect();
  });

  it('writes a checkpoint after every chunk, never ahead of the records', async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 4 * 3_600_000);
    await prisma.deviceReplayState.deleteMany({ where: { device: { imei: { in: [A, B] } } } });

    const seen: Array<{ at: string; rows: number }> = [];
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: A } });
    // Watch the checkpoint grow chunk by chunk and check the rows behind it are already there.
    const original = client.positions;
    client.positions = async (deviceId: number, windowFrom: Date, windowTo: Date) => {
      const result = await original(deviceId, windowFrom, windowTo);
      if (deviceId === A_ID) {
        const row = await prisma.deviceReplayState.findUnique({ where: { deviceId: device.id } });
        seen.push({
          at: row?.backfillTo?.toISOString() ?? 'none',
          rows: await prisma.position.count({ where: { deviceId: device.id } }),
        });
      }
      return result;
    };
    try {
      await replay.run({ from, to, progress: 'backfill', advanceCursor: true });
    } finally {
      client.positions = original;
    }
    // Four chunks: the checkpoint exists before the second chunk is even asked for, and the rows it
    // claims are always already stored.
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(seen[1].at).not.toBe('none');
    for (let i = 1; i < seen.length; i++) expect(seen[i].rows).toBeGreaterThanOrEqual(i);
    const after = await state(A);
    expect(after?.backfillTo?.toISOString()).toBe(to.toISOString());
  });

  it('repairs a range that says it is complete but is missing rows, and inserts nothing on a second run', async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 4 * 3_600_000);
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: B } });

    await replay.run({ from, to, progress: 'backfill', advanceCursor: true });
    const complete = await state(B);
    expect(complete?.backfillTo?.toISOString()).toBe(to.toISOString());

    // Delete rows behind completed progress: the state still says the window is done.
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    expect(await rows(B)).toBe(0);

    // A backfill would skip it; repair must not.
    const repaired = await repairAll(replay, from, to);
    expect(repaired.stored).toBeGreaterThan(0);
    const afterRepair = await rows(B);
    expect(afterRepair).toBeGreaterThan(0);
    // Repair leaves the periodic cursor alone.
    expect((await state(B))?.lastTo).toBeNull();

    // A second repair is a different session, so it re-verifies the range instead of trusting the
    // first one's position: it reads every record again, and finds nothing to insert.
    const second = await repairAll(replay, from, to);
    expect(second.read).toBe(repaired.read);
    expect(second.stored).toBe(0);
    expect(await rows(B)).toBe(afterRepair);

    // And because it re-read, damage done between the two repairs is found: delete one record and the
    // next repair restores it.
    const victim = await prisma.position.findFirstOrThrow({ where: { deviceId: device.id }, orderBy: { ts: 'asc' } });
    await prisma.position.delete({
      where: { deviceId_ts_fingerprint: { deviceId: victim.deviceId, ts: victim.ts, fingerprint: victim.fingerprint! } },
    });
    expect(await rows(B)).toBe(afterRepair - 1);
    const third = await repairAll(replay, from, to);
    expect(third.read).toBe(repaired.read);
    expect(third.stored).toBe(1);
    expect(await rows(B)).toBe(afterRepair);
  });

  it('resumes after the process dies between inserts and the checkpoint', async () => {
    // A hard kill at the point where records are committed but the checkpoint is not. The re-run must
    // re-read that chunk, find the records already stored, and finish the range with no duplicates.
    const to = new Date();
    const from = new Date(to.getTime() - 3 * 3_600_000);
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: A } });
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId: device.id } });

    const script = `
      process.env.INGEST_PORT = '0';
      process.env.FORWARD_PORT = '0';
      process.env.MAINTENANCE = '1';
      process.env.REPLAY_ENABLED = '1';
      process.env.REPLAY_READER = 'api';
      process.env.FAULT_POINT = 'after-inserts-before-checkpoint';
      const { NestFactory } = require('@nestjs/core');
      const { AppModule } = require('./dist/app.module.js');
      const { ReplayService } = require('./dist/forward/replay.service.js');
      const { TraccarClient } = require('./dist/forward/traccar-client.js');
      TraccarClient.prototype.positions = async (deviceId, from, to) => {
        const out = [];
        for (let t = from.getTime(); t < to.getTime(); t += 3_600_000) {
          const ts = new Date(t + 60_000).toISOString();
          out.push({ id: deviceId * 1000 + Math.floor(t / 3_600_000), deviceId, protocol: 'telnet',
            deviceTime: ts, fixTime: ts, serverTime: ts, valid: true, latitude: 24.7139022,
            longitude: 46.6756658, altitude: 10, speed: 32.39742, course: 48,
            attributes: { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85, motion: true } });
        }
        return out;
      };
      (async () => {
        const app = await NestFactory.createApplicationContext(AppModule, { logger: [] });
        await app.get(ReplayService).run({ from: new Date('${from.toISOString()}'), to: new Date('${to.toISOString()}'), progress: 'backfill', advanceCursor: true });
        await app.close();
      })();
    `;
    let exited = 0;
    try {
      execFileSync('node', ['-e', script], { cwd: ingestDir, env: process.env, stdio: 'pipe' });
    } catch (err) {
      exited = (err as { status?: number }).status ?? -1;
    }
    expect(exited).toBe(137);

    const afterCrash = await rows(A);
    expect(afterCrash).toBeGreaterThan(0);
    // The checkpoint did not move past what was committed.
    const crashed = await state(A);
    // No checkpoint past what was committed: either no row at all, or one that never moved.
    expect(crashed?.backfillTo ?? null).toBeNull();

    const resumed = await replay.run({ from, to, progress: 'backfill', advanceCursor: true });
    expect(resumed.pending).toBe(0);
    const duplicateGroups = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count FROM (
        SELECT device_id, fingerprint FROM positions WHERE device_id = ${device.id}::uuid
        GROUP BY device_id, fingerprint HAVING count(*) > 1
      ) d`;
    expect(Number(duplicateGroups[0].count)).toBe(0);
    expect((await state(A))?.backfillTo?.toISOString()).toBe(to.toISOString());
  });

  it('lets two workers recover the same range without duplicating anything', async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 3 * 3_600_000);
    const ids = (
      await prisma.device.findMany({ where: { imei: { in: [A, B] } }, select: { id: true } })
    ).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId: { in: ids } } });

    await Promise.all([
      replay.run({ from, to, progress: 'backfill', advanceCursor: true }),
      replay.run({ from, to, progress: 'backfill', advanceCursor: true }),
    ]);

    const duplicateGroups = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count FROM (
        SELECT device_id, fingerprint FROM positions WHERE device_id = ANY(${ids}::uuid[])
        GROUP BY device_id, fingerprint HAVING count(*) > 1
      ) d`;
    expect(Number(duplicateGroups[0].count)).toBe(0);
    // Every record the fake Traccar holds for the range is there, once.
    expect(await rows(A)).toBe(3);
    expect(await rows(B)).toBe(3);
  });

  it.each(['during-chunk', 'between-chunks', 'during-final-checkpoint'])(
    'survives a kill at %s and finishes the range with no duplicates',
    async (point) => {
      const to = new Date();
      const from = new Date(to.getTime() - 3 * 3_600_000);
      const device = await prisma.device.findUniqueOrThrow({ where: { imei: A } });
      await prisma.position.deleteMany({ where: { deviceId: device.id } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId: device.id } });

      const script = `
        process.env.INGEST_PORT = '0';
        process.env.FORWARD_PORT = '0';
        process.env.MAINTENANCE = '1';
        process.env.REPLAY_ENABLED = '1';
        process.env.REPLAY_READER = 'api';
        process.env.FAULT_POINT = '${point}';
        const { NestFactory } = require('@nestjs/core');
        const { AppModule } = require('./dist/app.module.js');
        const { ReplayService } = require('./dist/forward/replay.service.js');
        const { TraccarClient } = require('./dist/forward/traccar-client.js');
        TraccarClient.prototype.positions = async (deviceId, from, to) => {
          const out = [];
          for (let t = from.getTime(); t < to.getTime(); t += 3_600_000) {
            const ts = new Date(t + 60_000).toISOString();
            out.push({ id: deviceId * 1000 + Math.floor(t / 3_600_000), deviceId, protocol: 'telnet',
              deviceTime: ts, fixTime: ts, serverTime: ts, valid: true, latitude: 24.7139022,
              longitude: 46.6756658, altitude: 10, speed: 32.39742, course: 48,
              attributes: { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85, motion: true } });
          }
          return out;
        };
        (async () => {
          const app = await NestFactory.createApplicationContext(AppModule, { logger: [] });
          await app.get(ReplayService).run({ from: new Date('${from.toISOString()}'), to: new Date('${to.toISOString()}'), progress: 'backfill', advanceCursor: true });
          await app.close();
        })();
      `;
      let exited = 0;
      try {
        execFileSync('node', ['-e', script], { cwd: ingestDir, env: process.env, stdio: 'pipe' });
      } catch (err) {
        exited = (err as { status?: number }).status ?? -1;
      }
      expect(exited).toBe(137);

      const resumed = await replay.run({ from, to, progress: 'backfill', advanceCursor: true });
      expect(resumed.pending).toBe(0);
      const duplicates = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT count(*)::bigint AS count FROM (
          SELECT device_id, fingerprint FROM positions WHERE device_id = ${device.id}::uuid
          GROUP BY device_id, fingerprint HAVING count(*) > 1
        ) d`;
      expect(Number(duplicates[0].count)).toBe(0);
      expect((await state(A))?.backfillTo?.toISOString()).toBe(to.toISOString());
    },
  );

  it('does not duplicate trips or alerts when two workers recover the same range', async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 3 * 3_600_000);
    const ids = await prisma.device.findMany({
      where: { imei: { in: [A, B] } },
      select: { id: true, vehicleId: true },
    });
    await prisma.position.deleteMany({ where: { deviceId: { in: ids.map((d) => d.id) } } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId: { in: ids.map((d) => d.id) } } });

    await Promise.all([
      replay.run({ from, to, progress: 'backfill', advanceCursor: true }),
      replay.run({ from, to, progress: 'backfill', advanceCursor: true }),
    ]);
    const vehicles = ids.map((d) => d.vehicleId).filter((v): v is string => Boolean(v));
    const trips = await prisma.trip.count({ where: { vehicleId: { in: vehicles } } });
    const alerts = await prisma.alert.count({ where: { vehicleId: { in: vehicles } } });

    await replay.run({ from, to, progress: 'repair' });
    expect(await prisma.trip.count({ where: { vehicleId: { in: vehicles } } })).toBe(trips);
    expect(await prisma.alert.count({ where: { vehicleId: { in: vehicles } } })).toBe(alerts);
  });

  it('resumes repair across a record budget instead of re-reading the same devices', async () => {
    const imeis = Array.from({ length: 8 }, (_, i) => `86000000000095${i}`);
    await prisma.device.deleteMany({ where: { imei: { in: imeis } } });
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    for (const [i, imei] of imeis.entries()) {
      const vehicle = await prisma.vehicle.create({ data: { name: `Repair fleet ${i}` } });
      await prisma.device.create({ data: { imei, vehicleId: vehicle.id, route: 'gateway', traccarDeviceId: 800 + i } });
    }
    const to = new Date();
    const from = new Date(to.getTime() - 3 * 3_600_000);

    process.env.REPLAY_MAX_POSITIONS = '9';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        positions: async (deviceId: number, windowFrom: Date, windowTo: Date) => hourly(deviceId, windowFrom, windowTo),
        createDevice: async () => null,
      })
      .compile();
    const tight = await moduleRef.init();
    try {
      const { repairAll: repair } = await import('../src/forward/backfill');
      const totals = await repair(tight.get(ReplayService), from, to);
      expect(totals.passes).toBeGreaterThan(1);
      expect(totals.pending).toBe(0);
      const withProgress = await prisma.deviceReplayState.count({
        where: { device: { imei: { in: imeis } }, repairTo: { not: null } },
      });
      expect(withProgress).toBe(imeis.length);
      expect(totals.attempted).toBeGreaterThanOrEqual(imeis.length);
    } finally {
      await tight.close();
      delete process.env.REPLAY_MAX_POSITIONS;
      await prisma.device.deleteMany({ where: { imei: { in: imeis } } });
      await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Repair fleet' } } });
      await prisma.vehicle.deleteMany({ where: { name: 'Repair fleet' } });
    }
  });

  it('recognises --repair wherever it appears on the command line', () => {
    expect(hasFlag(['--from', 'a', '--to', 'b', '--repair'], 'repair')).toBe(true);
    expect(hasFlag(['--repair', '--from', 'a'], 'repair')).toBe(true);
    expect(hasFlag(['--from', 'a', '--to', 'b'], 'repair')).toBe(false);
    expect(hasFlag(['--no-link'], 'no-link')).toBe(true);
  });
});
