import { createPrisma, PrismaClient } from '@awcit/db';
import { DeviceRepo } from '../src/persistence/device-repo.service';
import {
  DeviceSeenNotifier,
  SEEN_FLUSH_MS,
  SEEN_MAX_BACKOFF_STEPS,
  SEEN_MAX_PER_MESSAGE,
  SEEN_RETRY_CEILING_MS,
} from '../src/persistence/device-seen-notifier.service';

type Sent = { payload: string };

/** Records what the notifier sends, and fails the calls it is told to. */
function fakePrisma(failOn: number[] = []) {
  const sent: Sent[] = [];
  let call = 0;
  const prisma = {
    $executeRaw: (_strings: TemplateStringsArray, ...values: unknown[]) => {
      call += 1;
      if (failOn.includes(call)) return Promise.reject(new Error(`notify failed on call ${call}`));
      sent.push({ payload: String(values[0] ?? '') });
      return Promise.resolve(1);
    },
  };
  return { prisma, sent, calls: () => call };
}

const devices = (payload: string) =>
  (JSON.parse(payload) as { devices: Array<{ id: string; lastSeenAt: string; validFix?: boolean }> }).devices;

describe('announcing that a device reported', () => {
  it('collects a burst into one message, keeping the latest time and the valid fix', async () => {
    const { prisma, sent } = fakePrisma();
    const notifier = new DeviceSeenNotifier(prisma as never);
    const at = new Date('2026-12-16T12:00:00.000Z');
    notifier.mark('a', at);
    notifier.mark('b', at);
    notifier.mark('a', new Date('2026-12-16T12:00:01.000Z'), true);
    // An older mark after a newer one must not move the time back.
    notifier.mark('a', new Date('2026-12-16T11:59:00.000Z'));
    expect(sent).toHaveLength(0);
    await notifier.flush();
    expect(sent).toHaveLength(1);
    expect(devices(sent[0].payload)).toEqual([
      { id: 'a', lastSeenAt: '2026-12-16T12:00:01.000Z', validFix: true },
      { id: 'b', lastSeenAt: '2026-12-16T12:00:00.000Z' },
    ]);
  });

  it('sends nothing when nothing reported', async () => {
    const { prisma, sent } = fakePrisma();
    await new DeviceSeenNotifier(prisma as never).flush();
    expect(sent).toHaveLength(0);
  });

  it('splits a fleet-wide burst so no payload passes the notify size limit', async () => {
    const { prisma, sent } = fakePrisma();
    const notifier = new DeviceSeenNotifier(prisma as never);
    const at = new Date('2026-12-16T12:00:00.000Z');
    for (let i = 0; i < SEEN_MAX_PER_MESSAGE * 2 + 5; i++) notifier.mark(`device-${i}`, at);
    await notifier.flush();
    expect(sent).toHaveLength(3);
    for (const message of sent) {
      expect(devices(message.payload).length).toBeLessThanOrEqual(SEEN_MAX_PER_MESSAGE);
      expect(message.payload.length).toBeLessThan(7000);
    }
    expect(sent.flatMap((m) => devices(m.payload))).toHaveLength(SEEN_MAX_PER_MESSAGE * 2 + 5);
  });

  it('keeps a batch whose send failed, retries it, and never loses a device', async () => {
    // 85 devices are three messages; the second one fails.
    const { prisma, sent, calls } = fakePrisma([2]);
    const notifier = new DeviceSeenNotifier(prisma as never);
    const at = new Date('2026-12-16T12:00:00.000Z');
    for (let i = 0; i < 85; i++) notifier.mark(`device-${i}`, at);

    await notifier.flush();
    // The first message went out; the failed slice and everything after it are still waiting.
    expect(sent).toHaveLength(1);
    expect(notifier.waiting()).toBe(45);

    // A device that reports while the batch is waiting is folded in, with the newer time.
    notifier.mark('device-40', new Date('2026-12-16T12:05:00.000Z'), true);
    await notifier.flush();

    const delivered = sent.flatMap((m) => devices(m.payload));
    expect(delivered).toHaveLength(85);
    const byId = new Map(delivered.map((d) => [d.id, d]));
    expect(byId.get('device-40')).toEqual({ id: 'device-40', lastSeenAt: '2026-12-16T12:05:00.000Z', validFix: true });
    expect(notifier.waiting()).toBe(0);
    expect(calls()).toBe(4);
  });

  it('never rejects, and keeps every device when the database refuses every attempt', async () => {
    const { prisma, sent } = fakePrisma([1, 2]);
    const notifier = new DeviceSeenNotifier(prisma as never);
    notifier.mark('a', new Date());
    // No await: a rejection here would escape the timer and take the process down.
    await expect(notifier.flush()).resolves.toBeUndefined();
    await expect(notifier.flush()).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
    expect(notifier.waiting()).toBe(1);

    // The next attempt after the failures delivers it, so nothing is lost.
    await notifier.flush();
    expect(devices(sent[0].payload)).toEqual([{ id: 'a', lastSeenAt: expect.any(String) }]);
    expect(notifier.waiting()).toBe(0);
  });

  it('backs off up to a ceiling and then keeps trying at a slow interval', async () => {
    const { prisma } = fakePrisma([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const notifier = new DeviceSeenNotifier(prisma as never);
    const delays: number[] = [];
    for (let attempt = 1; attempt <= SEEN_MAX_BACKOFF_STEPS + 3; attempt++) {
      notifier.mark('a', new Date());
      await notifier.flush();
      delays.push(notifier.retryDelayMs());
    }
    // Growing, then flat at the ceiling: no unbounded growth, and no giving up either.
    expect(delays[0]).toBeLessThan(delays[1]);
    expect(delays[delays.length - 1]).toBe(SEEN_RETRY_CEILING_MS);
    expect(notifier.waiting()).toBe(1);
  });

  it('sends a mark that arrived during a slow flush, with no further mark to trigger it', async () => {
    // A send that takes longer than the collection window: the second device reports while the first
    // message is still in flight, and its own timer fires into a flush that is already running.
    let release: (() => void) | undefined;
    const sent: string[] = [];
    const prisma = {
      $executeRaw: (_strings: TemplateStringsArray, ...values: unknown[]) => {
        sent.push(String(values[0] ?? ''));
        if (sent.length === 1) return new Promise<void>((resolve) => { release = () => resolve(); });
        return Promise.resolve(1);
      },
    };
    const notifier = new DeviceSeenNotifier(prisma as never);
    notifier.mark('a', new Date('2026-12-16T12:00:00.000Z'));
    const first = notifier.flush();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The device reports while the send is blocked; nothing will mark again after this.
    notifier.mark('b', new Date('2026-12-16T12:00:02.000Z'));
    release!();
    await first;

    // No further mark: the flush's own reschedule has to carry 'b'.
    for (let i = 0; i < 60 && sent.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toHaveLength(2);
    expect(devices(sent[1]).map((d) => d.id)).toEqual(['b']);
    expect(notifier.waiting()).toBe(0);
  });

  it('flushes on its own after the window closes', async () => {
    const { prisma, sent } = fakePrisma();
    const notifier = new DeviceSeenNotifier(prisma as never);
    notifier.mark('a', new Date());
    await new Promise((resolve) => setTimeout(resolve, SEEN_FLUSH_MS + 300));
    expect(sent).toHaveLength(1);
  });
});

// Needs DATABASE_URL. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

run('marking a device seen', () => {
  const prisma: PrismaClient = createPrisma();
  const IMEI = '860000000009001';

  afterAll(async () => {
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.$disconnect();
  });

  it('tells the screens when a device with no vehicle reports', async () => {
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    // No vehicle on purpose: the column is about the device reporting, not about where it is shown.
    const created = await prisma.device.create({ data: { imei: IMEI, route: 'gateway', protocol: 'gt06' } });
    const marks: Array<{ id: string; at: Date; validFix: boolean }> = [];
    const repo = new DeviceRepo(prisma as never, {
      mark: (id: string, at: Date, validFix: boolean) => marks.push({ id, at, validFix }),
    } as never);

    await repo.touch(created.id, { validFix: true });

    expect(marks).toHaveLength(1);
    expect(marks[0].id).toBe(created.id);
    expect(marks[0].validFix).toBe(true);
    const stored = await prisma.device.findUniqueOrThrow({ where: { id: created.id }, select: { lastSeenAt: true } });
    expect(stored.lastSeenAt?.toISOString()).toBe(marks[0].at.toISOString());
  });

  it('never moves last contact backwards, and announces the time the database kept', async () => {
    const created = await prisma.device.findUniqueOrThrow({ where: { imei: IMEI } });
    // A write that already recorded a later moment: the next one must not put it back.
    const future = new Date(Date.now() + 60 * 60_000);
    await prisma.device.update({ where: { id: created.id }, data: { lastSeenAt: future } });
    const marks: Array<{ at: Date }> = [];
    const repo = new DeviceRepo(prisma as never, { mark: (_id: string, at: Date) => marks.push({ at }) } as never);

    await repo.touch(created.id);

    const stored = await prisma.device.findUniqueOrThrow({ where: { id: created.id }, select: { lastSeenAt: true } });
    expect(stored.lastSeenAt?.toISOString()).toBe(future.toISOString());
    expect(marks[0].at.toISOString()).toBe(future.toISOString());
  });

  it('keeps working when the notification itself cannot be sent', async () => {
    const created = await prisma.device.findUniqueOrThrow({ where: { imei: IMEI } });
    // The notifier's own database call fails; storing positions must be unaffected.
    const failing = { $executeRaw: () => Promise.reject(new Error('notify refused')) };
    const notifier = new DeviceSeenNotifier(failing as never);
    const repo = new DeviceRepo(prisma as never, notifier);
    const before = Date.now();
    await expect(repo.touch(created.id)).resolves.toBeUndefined();
    await expect(notifier.flush()).resolves.toBeUndefined();
    const stored = await prisma.device.findUniqueOrThrow({ where: { id: created.id }, select: { lastSeenAt: true } });
    expect(stored.lastSeenAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(notifier.waiting()).toBe(1);
  });
});
