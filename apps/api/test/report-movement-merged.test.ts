import { TripRow, movementMergedTable, movementVariantTable, segmentsFor } from '../src/reports/report-segments';

/**
 * The merged and simplified movement sheets: their own columns over the same segments.
 *
 * The two things worth pinning are that a stopped segment prints a dash where a moving one prints a
 * speed or a route length, and that the simplified sheet keeps the driver column even though we have
 * nobody to put in it, because the reference has the column.
 */

const at = (h: number, m: number, s: number) => new Date(`2026-12-21T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+03:00`);
const from = at(0, 0, 0);
const to = new Date('2026-12-22T00:00:00+03:00');

const trips: TripRow[] = [
  { vehicleId: 'v1', startedAt: at(5, 50, 21), endedAt: at(6, 3, 25), closedAt: at(6, 3, 25), distanceM: 14260, maxSpeedKmh: 116, startLat: 26.28472, startLon: 50.19068, endLat: 26.369995, endLon: 50.239043, nextStart: at(7, 7, 19) },
  { vehicleId: 'v1', startedAt: at(7, 7, 19), endedAt: at(7, 30, 0), closedAt: at(7, 30, 0), distanceM: 3000, maxSpeedKmh: 80, startLat: 26.369995, startLon: 50.239043, endLat: 26.35, endLon: 50.3, nextStart: null },
];
const segments = segmentsFor(trips, from, to);
const devices = [{ id: 'v1', name: 'ALBASET 1027' }];

describe('the merged movement sheet', () => {
  const table = movementMergedTable(segments, [], { devices, tz: 'Asia/Riyadh', lang: 'ar', simple: false });

  it('names their columns, in their order', () => {
    expect(table.columns.map((c) => c.ar)).toEqual([
      'جهاز', 'الحالة', 'بداية', 'النهاية', 'مدة', 'موقع التوقف', 'المحرك خامل', 'سائق', 'طول الطريق', 'اقصى سرعة', 'متوسط السرعة',
    ]);
  });

  it('prints the device, the status and the route length of a moving segment', () => {
    const moving = table.rows.find((r) => r[1] === 'تحرك' && r[8] === '14.26 كيلومتر');
    expect(moving).toBeDefined();
    expect(moving![0]).toBe('ALBASET 1027');
    expect(moving![9]).toBe('kph 116');
  });

  it('dashes the speed and the route length of a stopped segment instead of printing zero', () => {
    const stopped = table.rows.find((r) => r[1] === 'توقف');
    expect(stopped).toBeDefined();
    expect(stopped!.slice(8)).toEqual(['—', '—', '—']);
  });
});

describe('the simplified sheet', () => {
  const table = movementMergedTable(segments, [], { devices, tz: 'Asia/Riyadh', lang: 'ar', simple: true });

  it('keeps their seven columns, the driver among them', () => {
    expect(table.columns.map((c) => c.ar)).toEqual(['الحالة', 'بداية', 'النهاية', 'مدة', 'اقصى سرعة', 'موقع التوقف', 'سائق']);
    expect(table.rows[0]).toHaveLength(7);
  });

  it('leaves the driver a dash, because there is nobody to name', () => {
    expect(table.rows.every((r) => r[6] === '—')).toBe(true);
  });
});

describe('the geofence and driver variants', () => {
  const geofence = movementVariantTable(segments, [], { devices, tz: 'Asia/Riyadh', lang: 'ar', variant: 'geofence' });
  const drivers = movementVariantTable(segments, [], { devices, tz: 'Asia/Riyadh', lang: 'ar', variant: 'drivers' });

  it('puts the location last and the fuel column before it, as their geofence sheet does', () => {
    expect(geofence.columns.map((c) => c.ar)).toEqual([
      'الحالة', 'بداية', 'النهاية', 'مدة', 'المحرك خامل', 'سائق', 'طول الطريق', 'اقصى سرعة', 'متوسط السرعة', 'استهلاك الوقود', 'موقع التوقف',
    ]);
  });

  it('names the device and keeps only the route length and the fuel beside it, as their driver sheet does', () => {
    expect(drivers.columns.map((c) => c.ar)).toEqual([
      'جهاز', 'الحالة', 'بداية', 'النهاية', 'مدة', 'موقع التوقف', 'طول الطريق', 'استهلاك الوقود',
    ]);
    expect(drivers.rows[0][0]).toBe('ALBASET 1027');
  });

  it('dashes the fuel in both, because nothing in our storage measures it', () => {
    expect(geofence.rows.every((r) => r[9] === '—')).toBe(true);
    expect(drivers.rows.every((r) => r[7] === '—')).toBe(true);
  });
});
