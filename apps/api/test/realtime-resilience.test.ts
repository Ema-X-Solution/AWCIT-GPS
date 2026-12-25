import { setTimeout as delay } from 'node:timers/promises';
import { PgListener } from '../src/realtime/pg-listener.service';
import { RealtimeGateway } from '../src/realtime/realtime.gateway';
import { createTestPrisma } from './support/test-database';

const run = process.env.DATABASE_URL ? test : test.skip;

run('a lost connection is replaced by exactly one listener, every time', async () => {
  const prisma = createTestPrisma();
  const listener = new PgListener();
  const heard: string[] = [];
  const sessions = () => prisma.$queryRaw<{ pid: number }[]>`
    SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND query LIKE 'LISTEN %'`;
  try {
    const others = new Set((await sessions()).map((s) => s.pid));
    const ours = async () => (await sessions()).filter((s) => !others.has(s.pid));
    listener.on('vehicle_updated', (id: string) => heard.push(id));
    await listener.onModuleInit();
    for (let outage = 0; outage < 2; outage++) {
      const [current] = await ours();
      await prisma.$queryRaw`SELECT pg_terminate_backend(${current.pid}::int)`;
      await delay(4500);
      expect(await ours()).toHaveLength(1);
    }
    await prisma.$executeRaw`SELECT pg_notify('vehicle_updated', 'resilience-probe')`;
    await delay(300);
    expect(heard.filter((id) => id === 'resilience-probe')).toHaveLength(1);
  } finally {
    await listener.onModuleDestroy();
    await prisma.$disconnect();
  }
}, 30_000);

test('a database error while pushing an alert is contained', async () => {
  const handlers = new Map<string, (payload: string) => Promise<void>>();
  const listener = { on: (name: string, fn: (payload: string) => Promise<void>) => handlers.set(name, fn) };
  const prisma = { alert: { findUnique: () => Promise.reject(new Error('database is away')) } };
  const gateway = new RealtimeGateway({} as never, listener as never, {} as never, prisma as never, {} as never);
  gateway.onModuleInit();
  await expect(handlers.get('alert_created')!('any-id')).resolves.toBeUndefined();
});
