import { validate } from 'class-validator';
import { GenerateReportDto, SavedReportDto } from '../src/reports/reports.dto';
import { MAX_REPORT_VEHICLES, ReportGenerationLimiter } from '../src/reports/report-limits';
import { ReportsService } from '../src/reports/reports.service';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('report vehicle-count limit', () => {
  it('the DTO refuses a vehicle list past the cap, on generate and on save', async () => {
    const many = Array.from({ length: MAX_REPORT_VEHICLES + 1 }, (_, i) => uuid(i));
    const generate = Object.assign(new GenerateReportDto(), { typeId: 1, format: 'html', vehicleIds: many });
    const saved = Object.assign(new SavedReportDto(), { name: 'x', typeId: 1, format: 'html', vehicleIds: many });
    expect((await validate(generate)).some((e) => e.property === 'vehicleIds')).toBe(true);
    expect((await validate(saved)).some((e) => e.property === 'vehicleIds')).toBe(true);

    const atCap = Object.assign(new GenerateReportDto(), {
      typeId: 1, format: 'html', vehicleIds: many.slice(0, MAX_REPORT_VEHICLES),
    });
    expect((await validate(atCap)).some((e) => e.property === 'vehicleIds')).toBe(false);
  });

  it('the service refuses past the cap even without the DTO', async () => {
    const service = new ReportsService({} as never);
    const vehicleIds = Array.from({ length: MAX_REPORT_VEHICLES + 1 }, (_, i) => uuid(i));
    await expect(service.build(
      { typeId: 1, from: null, to: null, vehicleIds, skipEmpty: false, addresses: true, zonesInstead: false, lang: 'ar', tz: 'UTC' },
      { sub: uuid(999_999), role: 'admin' },
    )).rejects.toThrow(/at most/);
  });
});

describe('report generation rate limit', () => {
  it('refuses past the per-minute cap and lets the next minute through', () => {
    const limiter = new ReportGenerationLimiter(3, 10);
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i += 1) limiter.take('account-a', t0 + i)();
    expect(() => limiter.take('account-a', t0 + 3)).toThrow(/too many reports/);
    // Another account has its own budget.
    limiter.take('account-b', t0 + 3)();
    // The window slides: a minute after the first start, one more fits.
    limiter.take('account-a', t0 + 60_001)();
  });

  it('refuses a second concurrent generation and frees the slot on release', () => {
    const limiter = new ReportGenerationLimiter(10, 1);
    const release = limiter.take('account-a');
    expect(() => limiter.take('account-a')).toThrow(/already being generated/);
    release();
    release(); // releasing twice must not free a slot nobody holds
    const again = limiter.take('account-a');
    expect(() => limiter.take('account-a')).toThrow(/already being generated/);
    again();
  });
});

describe('stored report file quota', () => {
  /** A prisma stand-in whose transaction runs the quota pass against an in-memory log. */
  function fakeLog(rows: Array<{ id: string; generatedBy: string | null; bytes: number | null }>) {
    let seq = 0;
    const tx = {
      // The advisory lock and the age pass: nothing old in these rows.
      $executeRaw: jest.fn(async () => 0),
      $queryRaw: jest.fn(async (sql: unknown) => {
        const values = ((sql as { values?: unknown[] }).values ?? []).flat(Infinity);
        const account = values.find((v) => typeof v === 'string') as string | undefined;
        return rows
          .filter((r) => r.bytes !== null && (account === undefined || r.generatedBy === account))
          .map((r) => ({ id: r.id, bytes: r.bytes as number }));
      }),
      reportLog: {
        updateMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
          for (const row of rows) if (where.id.in.includes(row.id)) row.bytes = null;
          return { count: where.id.in.length };
        }),
        create: jest.fn(async ({ data }: { data: { fileBytes: Uint8Array | null; generatedBy: string | null } }) => {
          seq += 1;
          const id = `new-${seq}`;
          rows.push({ id, generatedBy: data.generatedBy, bytes: data.fileBytes ? data.fileBytes.length : null });
          return { id };
        }),
      },
    };
    const prisma = { $transaction: async (fn: (t: unknown) => Promise<void>) => fn(tx) };
    return { prisma, rows };
  }

  const entry = (bytes: number) => ({
    name: 'r.html', typeId: 1, format: 'html', sizeBytes: bytes, contentType: 'text/html',
    bytes: Buffer.alloc(bytes),
  });

  it('clears the oldest files of the account until its stored bytes fit the quota', async () => {
    process.env.REPORT_LOG_QUOTA_BYTES = '1000';
    jest.resetModules();
    const { ReportsService: Fresh } = await import('../src/reports/reports.service');
    const { prisma, rows } = fakeLog([
      { id: 'old-1', generatedBy: 'account-a', bytes: 600 },
      { id: 'old-2', generatedBy: 'account-a', bytes: 300 },
      { id: 'other', generatedBy: 'account-b', bytes: 900 },
    ]);
    const service = new Fresh(prisma as never);
    await service.logGeneration(entry(400), { sub: 'account-a', role: 'viewer' });
    // 600+300+400 = 1300 > 1000: the oldest (600) goes, 700 stays. The other account is untouched.
    expect(rows.find((r) => r.id === 'old-1')?.bytes).toBeNull();
    expect(rows.find((r) => r.id === 'old-2')?.bytes).toBe(300);
    expect(rows.find((r) => r.id === 'other')?.bytes).toBe(900);
    expect(rows.find((r) => r.id === 'new-1')?.bytes).toBe(400);
    delete process.env.REPORT_LOG_QUOTA_BYTES;
  });
});
