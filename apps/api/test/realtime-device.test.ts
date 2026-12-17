import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import { WebSocket } from 'ws';
import { createTestPrisma } from './support/test-database';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

process.env.JWT_SECRET = 'local-session-test-key';
const run = process.env.DATABASE_URL ? test : test.skip;

/**
 * A device reporting is pushed to the screens that may see the device list.
 *
 * The list is admin-only, so a viewer holding a valid ticket must receive nothing: the event says a
 * tracker exists and is alive, which is information the list itself withholds.
 */
run('device updates reach admins only', async () => {
  const prisma = createTestPrisma();
  const { AppModule } = await import('../src/app.module');
  const { AuthService } = await import('../src/auth/auth.service');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  app.useWebSocketAdapter(new WsAdapter(app));
  await app.listen(0, '127.0.0.1');
  const sockets: WebSocket[] = [];
  const ids: string[] = [];
  const deviceId = randomUUID();

  try {
    await prisma.device.create({ data: { id: deviceId, imei: '860000000009002', route: 'gateway', protocol: 'gt06' } });
    const received: string[][] = [[], []];
    for (const [i, inbox] of received.entries()) {
      const id = randomUUID();
      await prisma.user.create({ data: { id, email: id + '@qa.test', passwordHash: 'unused', role: i ? 'viewer' : 'admin' } });
      ids.push(id);
      const { ticket } = await app.get(AuthService).wsTicket(id);
      const ws = new WebSocket((await app.getUrl()).replace('http:', 'ws:') + '/ws?token=' + ticket);
      sockets.push(ws);
      ws.on('message', (data) => inbox.push(JSON.parse(data.toString()).type));
      await new Promise<void>((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
      });
    }

    const payload = JSON.stringify({ devices: [{ id: deviceId, lastSeenAt: new Date().toISOString() }] });
    // LISTEN is registered by the api's own connection a moment after the app starts, and a notify sent
    // before that is delivered to nobody. The first attempt waits for it; the rest make the test
    // independent of that race rather than betting on one delay.
    await delay(300);
    for (let attempt = 0; attempt < 10 && received[0].length === 0; attempt++) {
      await prisma.$executeRaw`SELECT pg_notify('device_updated', ${payload})`;
      await delay(200);
    }
    await delay(200);

    expect(received[0]).toEqual(['device']);
    // The viewer's socket is open and listening; it receives nothing.
    expect(received[1]).toEqual([]);

    // A message that carries a valid fix says so, so the screen can drop the "resume activation" action.
    const withFix = JSON.stringify({ devices: [{ id: deviceId, lastSeenAt: new Date().toISOString(), validFix: true }] });
    await prisma.$executeRaw`SELECT pg_notify('device_updated', ${withFix})`;
    for (let i = 0; i < 50 && received[0].length < 2; i++) await delay(20);
    expect(received[0]).toEqual(['device', 'device']);

    // Revoking the admin while the socket stays open stops the pushes: the permission is read per event.
    await prisma.user.update({ where: { id: ids[0] }, data: { role: 'viewer' } });
    await delay(100);
    const afterRevoke = JSON.stringify({ devices: [{ id: deviceId, lastSeenAt: new Date().toISOString() }] });
    await prisma.$executeRaw`SELECT pg_notify('device_updated', ${afterRevoke})`;
    await delay(400);
    expect(received[0]).toEqual(['device', 'device']);
  } finally {
    sockets.forEach((s) => s.close());
    await prisma.device.deleteMany({ where: { id: deviceId } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
    await prisma.$disconnect();
  }
});
