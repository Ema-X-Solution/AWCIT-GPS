import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * The log's two actions: the file that was generated, and the line that can go.
 *
 * A download that re-renders the report is not the file the log says was generated - the data has
 * moved since - so the bytes are written with the line and handed back unchanged. These tests read
 * the whole path: the generator, the row it writes, the download, and the delete, against a real
 * database, because a stored blob is the one thing a mock cannot prove.
 */
run('reports logs: the file, and the delete', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  let deviceId = '';
  let vehicleId = '';
  /** The file the first generation sent, kept so the download is compared with it byte for byte. */
  let generated: Buffer;
  let generatedName = '';

  const login = async (email: string, password: string) =>
    ({ Authorization: `Bearer ${sessionToken((await request(app.getHttpServer()).post('/auth/login').send({ email, password }))) as string}` });

  /** The bytes of a file response, exactly as they went over the wire. */
  const binary = (res: any, done: (err: Error | null, body?: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  };

  /** One generated file, and the line the generator wrote for it. */
  const generate = () =>
    request(app.getHttpServer())
      .post('/reports/generate')
      .set(admin)
      .buffer(true)
      .parse(binary)
      .send({
        typeId: 25,
        format: 'html',
        lang: 'ar',
        tz: 'Africa/Cairo',
        vehicleIds: [vehicleId],
        from: '2026-12-01T00:00:00Z',
        to: '2026-12-02T00:00:00Z',
      });

  beforeAll(async () => {
    await prisma.user.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.reportLog.deleteMany();
    await prisma.user.create({
      data: { email: 'reports-logs@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' },
    });
    await prisma.user.create({
      data: { email: 'reports-logs-viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' },
    });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    admin = await login('reports-logs@awcit.test', 'pw-123456');
    viewer = await login('reports-logs-viewer@awcit.test', 'pw-123456');

    vehicleId = (await prisma.vehicle.create({ data: { name: 'reports-logs-van' } })).id;
    deviceId = (await prisma.device.create({ data: { imei: 'REPORT-LOG-1', route: 'direct', protocol: 'teltonika', vehicleId } })).id;
    await prisma.position.create({
      data: {
        deviceId, vehicleId, ts: new Date('2026-12-01T06:00:00Z'), lat: 26.36995, lon: 50.23943,
        speedKmh: 42, heading: 0, altitude: 600, gpsValid: true, attributes: {}, fingerprint: 'r-log-1',
      },
    });
  });

  afterAll(async () => {
    await prisma.reportLog.deleteMany();
    await prisma.user.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.device.deleteMany();
    await app?.close();
    await prisma.$disconnect();
  });

  it('writes the generated file with the line, so the log can hand it back later', async () => {
    const file = await generate().expect(201);
    generated = file.body;
    generatedName = /filename="([^"]+)"/.exec(file.headers['content-disposition'] as string)?.[1] ?? '';

    const logs = (await request(app.getHttpServer()).get('/reports/logs').set(admin).expect(200)).body;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ name: generatedName, typeId: 25, format: 'html', sizeBytes: file.body.length, hasFile: true });
    // The list is a list: the file is fetched by the line's own route, never carried with 200 of them.
    expect(logs[0]).not.toHaveProperty('fileBytes');
    // The stored row is the proof that the bytes are on the server and not only in the response.
    const row = await prisma.reportLog.findUnique({ where: { id: logs[0].id } });
    expect(row?.contentType).toBe('text/html; charset=utf-8');
    expect(row?.fileBytes?.length).toBe(file.body.length);
  });

  it('answers the download with the file that was generated, under its own name and type', async () => {
    const logs = (await request(app.getHttpServer()).get('/reports/logs').set(admin).expect(200)).body;
    const first = logs[0];

    const download = await request(app.getHttpServer())
      .get(`/reports/logs/${first.id}/file`)
      .set(admin)
      .buffer(true)
      .parse(binary)
      .expect(200);

    expect(download.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(download.headers['content-disposition']).toBe(`attachment; filename="${first.name}"`);
    expect(download.headers['content-length']).toBe(String(first.sizeBytes));
    expect(first.name).toBe(generatedName);
    // Byte for byte the file the generator sent: a re-render today would carry today's data.
    expect(download.body.length).toBe(generated.length);
    expect(download.body.equals(generated)).toBe(true);
  });

  it('deletes one line, and the file goes with it', async () => {
    const logs = (await request(app.getHttpServer()).get('/reports/logs').set(admin).expect(200)).body;
    const doomed = logs[0].id;
    await request(app.getHttpServer()).delete(`/reports/logs/${doomed}`).set(admin).expect(204);
    expect(await prisma.reportLog.findUnique({ where: { id: doomed } })).toBeNull();
    await request(app.getHttpServer()).get(`/reports/logs/${doomed}/file`).set(admin).expect(404);
    const after = (await request(app.getHttpServer()).get('/reports/logs').set(admin).expect(200)).body;
    expect(after.map((l: { id: string }) => l.id)).not.toContain(doomed);
  });

  it('keeps the line and says the file is gone when the bytes were never kept', async () => {
    // What an aged-out line, or a file over the ceiling, looks like: the row, no bytes.
    const kept = await prisma.reportLog.create({
      data: { name: 'aged_out_report.html', typeId: 25, format: 'html', sizeBytes: 4096, generatedBy: null },
    });
    const logs = (await request(app.getHttpServer()).get('/reports/logs').set(admin).expect(200)).body;
    const line = logs.find((l: { id: string }) => l.id === kept.id);
    expect(line).toMatchObject({ hasFile: false });
    await request(app.getHttpServer()).get(`/reports/logs/${kept.id}/file`).set(admin).expect(410);
  });

  it('clears a file older than the retention window on the next generation', async () => {
    const old = await prisma.reportLog.create({
      data: {
        name: 'last_month_report.html', typeId: 25, format: 'html', sizeBytes: 3, contentType: 'text/html; charset=utf-8',
        fileBytes: new Uint8Array([1, 2, 3]), createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
      },
    });
    await generate().expect(201);
    expect((await prisma.reportLog.findUnique({ where: { id: old.id } }))?.fileBytes).toBeNull();
    // The line itself stays: the log still says the report was generated.
    expect((await prisma.reportLog.findUnique({ where: { id: old.id } }))?.name).toBe('last_month_report.html');
  });

  it('shows an account only its own lines, and answers another account\'s line as missing', async () => {
    const theirs = (await request(app.getHttpServer()).get('/reports/logs').set(admin).expect(200)).body;
    const mine = (await request(app.getHttpServer()).get('/reports/logs').set(viewer).expect(200)).body;
    expect(theirs.length).toBeGreaterThan(0);
    // A viewer who has generated nothing sees nothing, the way a vehicle shared away is not listed.
    expect(mine).toHaveLength(0);
    await request(app.getHttpServer()).get(`/reports/logs/${theirs[0].id}/file`).set(viewer).expect(404);
    await request(app.getHttpServer()).delete(`/reports/logs/${theirs[0].id}`).set(viewer).expect(404);
    // And the line is still there for the account that owns it.
    expect(await prisma.reportLog.findUnique({ where: { id: theirs[0].id } })).not.toBeNull();
  });

  it('refuses the download and the delete to an account that is not signed in', async () => {
    const logs = (await request(app.getHttpServer()).get('/reports/logs').set(admin).expect(200)).body;
    await request(app.getHttpServer()).get(`/reports/logs/${logs[0].id}/file`).expect(401);
    await request(app.getHttpServer()).delete(`/reports/logs/${logs[0].id}`).expect(401);
  });
});
