import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { connect } from 'node:net';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** Can something be connected to on this port right now? */
const listening = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
    setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 500);
  });

/**
 * A maintenance run works next to the live service, so it must not take the ports that service owns
 * and must not fire the scheduled workers in the middle of a historical recovery.
 */
run('a maintenance process', () => {
  const prisma: PrismaClient = createPrisma();
  const DEVICE_PORT = 15_027;
  const FORWARD_PORT = 15_038;
  let app: INestApplicationContext;

  beforeAll(async () => {
    process.env.MAINTENANCE = '1';
    process.env.INGEST_PORT = String(DEVICE_PORT);
    process.env.FORWARD_PORT = String(FORWARD_PORT);
    process.env.FORWARD_SECRET = 'maintenance-secret';
    process.env.REPLAY_ENABLED = '1';
    process.env.TRACCAR_TOKEN = 'maintenance-token';
    process.env.LINK_INTERVAL_SECONDS = '1';
    process.env.REPLAY_INTERVAL_SECONDS = '1';

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = await moduleRef.init();
    // The scheduled workers fire on a one-second cadence here; a maintenance process must ignore them.
    await new Promise((r) => setTimeout(r, 1_500));
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  it('opens neither the device port nor the forward endpoint', async () => {
    expect(await listening(DEVICE_PORT)).toBe(false);
    expect(await listening(FORWARD_PORT)).toBe(false);
  });
});
