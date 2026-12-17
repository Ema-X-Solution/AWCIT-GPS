import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarPositionsSql } from '../src/forward/traccar-positions-sql';

const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869500000000081';
const TRACCAR_ID = 981;
const MINUTE_MS = 60_000;
const ROWS = 12;
const PAGE = 2;

/**
 * The switch flipped *inside* one chunk, with the real pipeline.
 *
 * A chunk can hold many pages, so a check between chunks is not enough: the operator switches a
 * protocol off while the first page of a chunk is being stored, and the rest of that chunk must not
 * be read, stored or checkpointed. This drives the real `ReplayService`, the real `ForwardIngest` and
 * the real `PositionWriter` against PostgreSQL - only Traccar's table is a stub, because the point is
 * what happens on our side of the boundary.
 */
run('a suspension inside a chunk defers the rest of the window', () => {
  const prisma: PrismaClient = createTestPrisma();
  let deviceId = '';
  // In the past: a record with a future timestamp is refused by the time guard before it reaches the
  // writer, which would make this test about the guard instead of about the switch.
  const start = new Date(Math.floor((Date.now() - 3 * 3_600_000) / 60_000) * 60_000);
  const rows = Array.from({ length: ROWS }, (_, i) => ({
    id: 8000 + i,
    deviceId: TRACCAR_ID,
    serverTime: new Date(start.getTime() + i * MINUTE_MS).toISOString(),
    fixTime: new Date(start.getTime() + i * MINUTE_MS).toISOString(),
    deviceTime: new Date(start.getTime() + i * MINUTE_MS).toISOString(),
    valid: true,
    latitude: 31.3 + i / 1000,
    longitude: 29.8 + i / 1000,
    altitude: 10,
    speed: 25,
    course: 90,
    attributes: {},
    protocol: 'gt06',
    deviceUniqueId: IMEI,
  }));

  /** Traccar's table, and the operator: the first page is served, then the protocol is switched off. */
  class Reader {
    readonly paginates = true;
    pagesServed = 0;
    /** The operator acts while the second page is on its way: the first one is already stored. */
    switchOffDuringPage = 2;

    async positions(
      _deviceId: number,
      from: Date,
      to: Date,
      opts: { limit?: number; after?: { serverTime: Date; id: number } } = {},
    ): Promise<Array<Record<string, unknown>>> {
      const inWindow = rows.filter((r) => {
        const at = new Date(r.serverTime as string).getTime();
        return at >= from.getTime() && at <= to.getTime() && (!opts.after || (r.id as number) > opts.after.id);
      });
      const page = inWindow.slice(0, opts.limit ?? inWindow.length);
      this.pagesServed += 1;
      if (this.pagesServed === this.switchOffDuringPage) {
        // The real switch, written to the database while the page is on its way back.
        await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'suspended', statusReason: 'mid-chunk' } });
      }
      return page;
    }
  }

  const reader = new Reader();

  const build = async (): Promise<INestApplication> => {
    const mod = await Test.createTestingModule({ imports: [await import('../src/app.module').then((m) => m.AppModule)] })
      .overrideProvider(TraccarPositionsSql)
      .useValue(reader)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    return app;
  };

  const counts = async () => ({
    positions: await prisma.position.count({ where: { deviceId } }),
    receipts: await prisma.traccarReceipt.count({ where: { deviceId } }),
  });

  beforeAll(async () => {
    process.env.REPLAY_ENABLED = '1';
    process.env.TRACCAR_TOKEN = 'test-token';
    process.env.REPLAY_READER = 'sql';
    process.env.REPLAY_PAGE_SIZE = String(PAGE);
    process.env.REPLAY_CHUNK_MINUTES = '20';
    const existing = await prisma.device.findUnique({ where: { imei: IMEI } });
    if (existing) {
      await prisma.position.deleteMany({ where: { deviceId: existing.id } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: existing.id } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId: existing.id } });
      await prisma.device.delete({ where: { imei: IMEI } });
    }
    const device = await prisma.device.create({ data: { imei: IMEI, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID } });
    deviceId = device.id;
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
  });

  afterAll(async () => {
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.$disconnect();
  });

  it('stores the first page, defers the rest, and finishes the window after a restart and a switch back on', async () => {
    const app = await build();
    const to = new Date(start.getTime() + ROWS * MINUTE_MS);
    const first = await app.get(ReplayService).run({ from: start, to, advanceCursor: true });
    await app.close();

    // The first page was stored and proven; the rest of the chunk was not read, stored or refused.
    expect(first.deferred).toBeGreaterThan(0);
    expect(first.stored).toBe(PAGE);
    expect(first.deferredRecords).toBeGreaterThan(0);
    expect(await counts()).toEqual({ positions: PAGE, receipts: PAGE });

    // A restart while it is still switched off: nothing new is stored, nothing is lost either.
    reader.switchOffDuringPage = -1;
    const restarted = await build();
    const second = await restarted.get(ReplayService).run({ from: start, to, advanceCursor: true });
    await restarted.close();
    // Nothing is attempted at all: a suspended protocol is not on the allowlist, so the device is not
    // even offered to the replay, and its stored position stays exactly where it was.
    expect(second.eligible).toBe(0);
    expect(second.stored).toBe(0);
    expect(await counts()).toEqual({ positions: PAGE, receipts: PAGE });

    // Switched back on: every remaining row arrives, exactly once, with its receipt.
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
    const after = await build();
    const third = await after.get(ReplayService).run({ from: start, to, advanceCursor: true });
    await after.close();
    expect(third.deferred).toBe(0);
    expect(await counts()).toEqual({ positions: ROWS, receipts: ROWS });
    // No row was stored twice: the fingerprint and the receipt both refuse a repeat.
    const stored = await prisma.position.findMany({ where: { deviceId }, select: { ts: true } });
    expect(new Set(stored.map((p) => p.ts.toISOString())).size).toBe(ROWS);
  }, 120_000);
});
