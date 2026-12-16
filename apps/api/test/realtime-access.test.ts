import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import { WebSocket } from 'ws';
import { createTestPrisma } from './support/test-database';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

process.env.JWT_SECRET = 'local-session-test-key';
const run = process.env.DATABASE_URL ? test : test.skip;

run('vehicle and alert recipients follow current grants on live connections', async () => {
  const prisma = createTestPrisma();
  const { AppModule } = await import('../src/app.module');
  const { AuthService } = await import('../src/auth/auth.service');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  app.useWebSocketAdapter(new WsAdapter(app));
  await app.listen(0, '127.0.0.1');
  const sockets: WebSocket[] = [];
  const ids: string[] = [];
  const vehicleId = randomUUID();
  try {
    await prisma.vehicle.create({ data: { id: vehicleId, name: 'Live QA' } });
    const alert = await prisma.alert.create({ data: { vehicleId, type: 'overspeed', occurredAt: new Date() } });
    const received = [[], [], []] as string[][];
    for (const [i, inbox] of received.entries()) {
      const id = randomUUID();
      await prisma.user.create({ data: { id, email: id + '@qa.test', passwordHash: 'unused', role: i ? 'viewer' : 'admin' } });
      ids.push(id);
      const { ticket } = await app.get(AuthService).wsTicket(id);
      const ws = new WebSocket((await app.getUrl()).replace('http:', 'ws:') + '/ws?token=' + ticket);
      sockets.push(ws);
      ws.on('message', data => inbox.push(JSON.parse(data.toString()).type));
      await new Promise<void>((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
      });
    }
    await prisma.vehicleAccess.create({ data: { vehicleId, userId: ids[1] } });
    await delay(100);
    async function notify() {
      await prisma.$executeRaw`SELECT pg_notify('vehicle_updated', ${vehicleId})`;
      await prisma.$executeRaw`SELECT pg_notify('alert_created', ${alert.id})`;
      for (let i = 0; i < 100 && received[0].length < 2; i++) await delay(20);
      await delay(100);
      received.forEach(messages => messages.sort());
    }
    await notify();
    expect(received).toEqual([['alert', 'vehicle'], ['alert', 'vehicle'], []]);
    received.forEach(messages => messages.splice(0));
    await prisma.vehicleAccess.deleteMany({ where: { vehicleId } });
    await prisma.vehicleAccess.create({ data: { vehicleId, userId: ids[2] } });
    await notify();
    expect(received).toEqual([['alert', 'vehicle'], [], ['alert', 'vehicle']]);
  } finally {
    sockets.forEach(ws => ws.terminate());
    await app.close();
    await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  }
});
