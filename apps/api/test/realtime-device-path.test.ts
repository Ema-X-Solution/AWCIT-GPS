import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import { WebSocket } from 'ws';
import { createTestPrisma } from './support/test-database';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DeviceRepo } from '@awcit/ingest/src/persistence/device-repo.service';
import { DeviceSeenNotifier } from '@awcit/ingest/src/persistence/device-seen-notifier.service';
import { PrismaService } from '../src/common/prisma.service';

process.env.JWT_SECRET = 'local-session-test-key';
const run = process.env.DATABASE_URL ? test : test.skip;

/**
 * The whole chain, with nothing stubbed in the middle: the ingest marks a device seen
 * (`DeviceRepo.touch`), which writes the column, collects the mark and notifies through PostgreSQL; the
 * api's listener picks it up and pushes it to an admin's open socket.
 *
 * This is the path the review asked to see end to end, because each half can pass on its own while the
 * pair delivers nothing.
 */
run('a device marked seen in the ingest reaches an admin screen', async () => {
  const prisma = createTestPrisma();
  const { AppModule } = await import('../src/app.module');
  const { AuthService } = await import('../src/auth/auth.service');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  app.useWebSocketAdapter(new WsAdapter(app));
  await app.listen(0, '127.0.0.1');
  const sockets: WebSocket[] = [];
  const userId = randomUUID();
  const deviceId = randomUUID();
  const IMEI = '860000000009003';

  try {
    await prisma.user.create({ data: { id: userId, email: userId + '@qa.test', passwordHash: 'unused', role: 'admin' } });
    // No vehicle: the push is about the device, not about where its positions are shown.
    await prisma.device.create({ data: { id: deviceId, imei: IMEI, route: 'gateway', protocol: 'gt06' } });

    const received: Array<{ type: string; devices: Array<{ id: string; lastSeenAt: string; validFix?: boolean }> }> = [];
    const { ticket } = await app.get(AuthService).wsTicket(userId);
    const ws = new WebSocket((await app.getUrl()).replace('http:', 'ws:') + '/ws?token=' + ticket);
    sockets.push(ws);
    ws.on('message', (data) => received.push(JSON.parse(data.toString())));
    await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    // The api's LISTEN connection is opened with the app; give it a moment so the notify is not lost.
    await delay(400);

    const notifier = new DeviceSeenNotifier(app.get(PrismaService) as never);
    const repo = new DeviceRepo(prisma as never, notifier);
    await repo.touch(deviceId, { validFix: true });
    await notifier.flush();

    for (let i = 0; i < 100 && received.length === 0; i++) await delay(20);

    expect(received).toHaveLength(1);
    expect(received[0].type).toBe('device');
    expect(received[0].devices).toHaveLength(1);
    expect(received[0].devices[0].id).toBe(deviceId);
    expect(received[0].devices[0].validFix).toBe(true);
    const stored = await prisma.device.findUniqueOrThrow({ where: { id: deviceId }, select: { lastSeenAt: true } });
    expect(received[0].devices[0].lastSeenAt).toBe(stored.lastSeenAt!.toISOString());
  } finally {
    sockets.forEach((s) => s.close());
    await prisma.device.deleteMany({ where: { id: deviceId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await app.close();
    await prisma.$disconnect();
  }
});
