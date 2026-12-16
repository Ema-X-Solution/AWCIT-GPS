import { createPrisma, PrismaClient } from '@awcit/db';
import { DeviceRepo } from '../src/persistence/device-repo.service';
import { DeviceSeenNotifier, SEEN_FLUSH_MS, SEEN_MAX_PER_MESSAGE } from '../src/persistence/device-seen-notifier.service';

/** Records what the notifier sends, without a database. */
function fakePrisma() {
  const sent: Array<{ channel: string; payload: string }> = [];
  const prisma = {
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      sent.push({ channel: 'device_updated', payload: String(values[0] ?? '') });
      void strings;
      return Promise.resolve(1);
    },
  };
  return { prisma, sent };
}

const devices = (payload: string) => (JSON.parse(payload) as { devices: Array<{ id: string; lastSeenAt: string }> }).devices;

describe('announcing that a device reported', () => {
  it('collects a burst into one message instead of one per packet', async () => {
    const { prisma, sent } = fakePrisma();
    const notifier = new DeviceSeenNotifier(prisma as never);
    const at = new Date('2026-12-16T12:00:00.000Z');
    notifier.mark('a', at);
    notifier.mark('b', at);
    notifier.mark('a', new Date('2026-12-16T12:00:01.000Z'));
    expect(sent).toHaveLength(0);
    await notifier.flush();
    expect(sent).toHaveLength(1);
    // One entry per device, carrying the latest time it reported.
    expect(devices(sent[0].payload)).toEqual([
      { id: 'a', lastSeenAt: '2026-12-16T12:00:01.000Z' },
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
      // Comfortably inside PostgreSQL's 8000-byte notify payload.
      expect(message.payload.length).toBeLessThan(7000);
    }
    expect(sent.flatMap((m) => devices(m.payload))).toHaveLength(SEEN_MAX_PER_MESSAGE * 2 + 5);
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
    const marks: Array<{ id: string; at: Date }> = [];
    const repo = new DeviceRepo(prisma as never, { mark: (id: string, at: Date) => marks.push({ id, at }) } as never);

    await repo.touch(created.id);

    expect(marks).toHaveLength(1);
    expect(marks[0].id).toBe(created.id);
    const stored = await prisma.device.findUniqueOrThrow({ where: { id: created.id }, select: { lastSeenAt: true } });
    expect(stored.lastSeenAt?.toISOString()).toBe(marks[0].at.toISOString());
  });
});
