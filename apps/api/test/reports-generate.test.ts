import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { assertPlatformZone, createTestPrisma } from './support/test-database';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * The list reports, generated through the api against a real database.
 *
 * The last location and the devices offline are built from one query over the newest position per
 * device, and a query that has only ever been read is a query nobody has run. This exercises the
 * whole path the screen uses: the endpoint, the generator, and the file that comes back.
 */
run('reports generate: the list types', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let auth: { Authorization: string };
  let deviceId = '';
  let moving = '';
  let silent = '';

  const at = (iso: string) => new Date(iso);

  /** One reading, as ingest would have stored it. */
  const reading = (vehicleId: string, ts: string, speedKmh: number, lat: number, lon: number) =>
    prisma.position.create({
      data: {
        deviceId, vehicleId, ts: at(ts), lat, lon, speedKmh, heading: 0, altitude: 600, gpsValid: true,
        attributes: {}, fingerprint: `r-${vehicleId}-${ts}`,
      },
    });

  /**
   * The table body alone. The header names the devices the report was asked for, so a device that has
   * no row still appears in the document: an assertion about which rows exist has to read the rows.
   */
  const rowsOf = (html: string) => {
    const start = html.indexOf('<tbody>');
    const end = html.indexOf('</tbody>');
    return start >= 0 && end > start ? html.slice(start, end) : '';
  };

  /** A reading that carries the ignition bit, which is what the ignition report reads. */
  const ignitionReading = (vehicleId: string, ts: string, on: boolean, lat = 26.28, lon = 50.19) =>
    prisma.position.create({
      data: {
        deviceId, vehicleId, ts: at(ts), lat, lon, speedKmh: 0, heading: 0, altitude: 600, gpsValid: true,
        attributes: { ignition: on ? 'true' : 'false' }, fingerprint: `ign-${vehicleId}-${ts}`,
      },
    });

  const generate = (typeId: number, extra: Record<string, unknown> = {}) =>
    request(app.getHttpServer())
      .post('/reports/generate')
      .set(auth)
      .send({ typeId, format: 'html', lang: 'ar', tz: 'Africa/Cairo', vehicleIds: [moving, silent], ...extra })
      .expect((res) => {
        if (res.status !== 200 && res.status !== 201) throw new Error(`generate answered ${res.status}`);
      });

  beforeAll(async () => {
    await prisma.user.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.user.create({
      data: { email: 'reports-generate@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' },
    });

    await assertPlatformZone(prisma);
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const token = (await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'reports-generate@awcit.test', password: 'pw-123456' })).body.token as string;
    auth = { Authorization: `Bearer ${token}` };

    moving = (await prisma.vehicle.create({ data: { name: 'reports-moving' } })).id;
    silent = (await prisma.vehicle.create({ data: { name: 'reports-silent' } })).id;
    deviceId = (await prisma.device.create({ data: { imei: 'REPORT-0001', route: 'direct', protocol: 'teltonika', vehicleId: moving } })).id;

    // The moving device reported inside the period; the silent one last reported two days before it.
    await reading(moving, '2026-12-01T06:00:00Z', 69, 26.36995, 50.23943);
    await reading(silent, '2026-11-29T06:00:00Z', 0, 26.28472, 50.19068);
  });

  afterAll(async () => {
    await prisma.user.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.device.deleteMany();
    await app?.close();
    await prisma.$disconnect();
  });

  it('lists the position each device last reported, and no period it does not honour', async () => {
    const body = (await generate(93)).text;
    expect(body).toContain('reports-moving');
    // Three columns, the date in the reference's order, the pair latitude first and joined.
    expect(body).toContain('آخر اتصال');
    expect(body).toContain('الإحداثيات');
    // The request asks for Africa/Cairo and the server answers in the platform's zone: 06:00Z reads
    // 09:00 in Riyadh, not the 08:00 the request used to choose.
    expect(body).toContain('2026-12-01 09:00:00');
    expect(body).toContain('26.36995,50.23943');
    // The type asks for no period, so the report must not print one it does not apply.
    expect(body).not.toContain('الفترة');
  });

  it('logs every position the device recorded, oldest first, with the columns the log has', async () => {
    const body = (await generate(25, { from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z' })).text;
    // The log names its own columns, and it carries the reading the moving device sent.
    expect(body).toContain('سجل السيارة');
    expect(body).toContain('عداد المسافات');
    expect(body).toContain('01-12-2026 09:00:00');
    expect(body).toContain('kph 69');
    // A device that did not report inside the period has no line in a log of what was recorded.
    expect(rowsOf(body)).not.toContain('reports-silent');
  });

  it('gives the odometer one line per device per day, with the day in the report\'s timezone', async () => {
    const body = (await generate(78, { from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z' })).text;
    // The reading is at 06:00 UTC, which is 09:00 in Riyadh, and belongs to 01-12-2026 in Riyadh.
    expect(body).toContain('01-12-2026');
    // These readings carry no odometer attribute, so the two ends are dashes rather than zeros.
    expect(body).toContain('عداد المسافات يوميا');
    expect(body).toContain('—');
  });

  it('lists the speed report one reading above the limit at a time, in the reference columns', async () => {
    const body = (await generate(45, { from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z', speedLimit: 50 })).text;
    // Their ten columns, including the two driver columns we have nothing to put in yet.
    expect(body).toContain('مدة السرعة الزائدة');
    expect(body).toContain('سائق');
    // The fixture's reading of 69 kph is over a 50 limit, and the row carries it as the peak.
    expect(body).toContain('kph 69');
    // No chart block on this type: the reference's own file has none.
    expect(body).not.toContain('class="chart"');
  });

  it('measures each ignition line back to the change before it, and dashes the other column', async () => {
    // On at 05:00, off at 06:00, on at 07:00: the engine ran an hour, then the vehicle stood an hour.
    await ignitionReading(moving, '2026-11-20T05:00:00Z', true);
    await ignitionReading(moving, '2026-11-20T06:00:00Z', false);
    await ignitionReading(moving, '2026-11-20T07:00:00Z', true);
    const body = (await generate(30, { from: '2026-11-20T00:00:00Z', to: '2026-11-21T00:00:00Z' })).text;
    const table = rowsOf(body);
    // The engine-on line at 09:00 Riyadh carries the hour it ran, and the stop column is a dash.
    expect(table).toContain('تشغيل');
    expect(table).toContain('ايقاف');
    expect(table).toContain('1ساعة 0دقيقة 0ثانية');
    // Three changes, and the first of them has nothing before it to measure.
    expect(table.match(/—/g)?.length ?? 0).toBeGreaterThan(0);
  });

  it('names the device that went quiet and leaves out the one that reported', async () => {
    const body = (await generate(38, { from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z' })).text;
    expect(rowsOf(body)).toContain('reports-silent');
    expect(rowsOf(body)).not.toContain('reports-moving');
    // Its last position, in the reference's ten columns, with the pair longitude first.
    expect(body).toContain('29-11-2026 09:00:00');
    expect(body).toContain('50.19068 , 26.28472');
    expect(body).toContain('kph 0');
    // Nothing offline would print the empty line instead; here one device is.
    expect(rowsOf(body)).not.toContain('لم يتم العثور');
  });
});
