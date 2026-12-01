import { Test } from '@nestjs/testing';
import { Socket } from 'node:net';
import { PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { TcpListener } from '../src/tcp/tcp-listener.service';
import { buildPacket, loginPacket } from './helpers';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

function talk(port: number, sends: Buffer[]): Promise<Buffer[]> {
  return new Promise((resolve, reject) => {
    const replies: Buffer[] = [];
    const sock = new Socket();
    sock.connect(port, '127.0.0.1', async () => {
      for (const b of sends) { sock.write(b); await new Promise((r) => setTimeout(r, 300)); }
      sock.end();
    });
    sock.on('data', (d) => replies.push(d));
    sock.on('close', () => resolve(replies));
    sock.on('error', reject);
  });
}

run('ingest end to end', () => {
  const prisma = new PrismaClient();
  let port = 0;
  let close: () => Promise<void>;
  const IMEI = '356307042441013';

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    await prisma.position.deleteMany(); await prisma.device.deleteMany(); await prisma.vehicle.deleteMany();
    const v = await prisma.vehicle.create({ data: { name: 'Test truck', plate: 'ABC 123' } });
    await prisma.device.create({ data: { imei: IMEI, vehicleId: v.id } });
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = await mod.init();
    port = app.get(TcpListener).boundPort();
    close = () => app.close();
  });
  afterAll(async () => { await close(); await prisma.$disconnect(); });

  const rec = (ts: number, lat: number, speed: number) => ({ ts, lat, lon: 29.9, speed, io1: [[239, 1]] as Array<[number, number]> });

  test('registered device: stores records, acks, updates vehicle, ignores duplicates', async () => {
    const pkt = buildPacket(0x8e, [rec(1700000000000, 31.2, 40), rec(1700000060000, 31.21, 55)]);
    const replies = await talk(port, [loginPacket(IMEI), pkt, pkt]);
    expect(replies[0]).toEqual(Buffer.from([1]));
    expect(Buffer.concat(replies.slice(1))).toEqual(Buffer.from([0, 0, 0, 2, 0, 0, 0, 2]));
    expect(await prisma.position.count()).toBe(2); // resend did not duplicate
    const v = await prisma.vehicle.findFirstOrThrow();
    expect(v.lastLat).toBeCloseTo(31.21, 5);
    expect(v.lastSpeedKmh).toBe(55);
    expect(v.ignition).toBe(true);
  });

  test('old buffered records do not overwrite newer vehicle state', async () => {
    await talk(port, [loginPacket(IMEI), buildPacket(0x08, [rec(1600000000000, 30.0, 10)])]);
    expect((await prisma.vehicle.findFirstOrThrow()).lastLat).toBeCloseTo(31.21, 5);
    expect(await prisma.position.count()).toBe(3); // stored in history anyway (default partition)
  });

  test('unregistered IMEI gets 0x00 and nothing is stored', async () => {
    const before = await prisma.position.count();
    const replies = await talk(port, [loginPacket('111111111111111'), buildPacket(0x08, [rec(1700000120000, 31.3, 20)])]);
    expect(replies[0]).toEqual(Buffer.from([0]));
    expect(await prisma.position.count()).toBe(before);
  });
});
