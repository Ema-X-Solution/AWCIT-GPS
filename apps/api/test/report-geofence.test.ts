import { geofenceMergedInOutTable, geofenceShiftTable, geofenceTouchAllTable, ZoneReading, ZoneShape } from '../src/reports/report-geofence';

/**
 * The two geofence tables that read a sequence rather than a single zone.
 *
 * The touch-all report chains the stays: where the vehicle came from is the stay before this one and
 * where it went is the stay after, so the test pins the chain rather than any formatted number. The
 * shift report has no window to compare against yet, and the test pins that it says so instead of
 * printing a zero that would read as an on-time shift.
 */

const circle = (name: string, lat: number, lon: number): ZoneShape => ({
  name, shape: 'circle', centerLat: lat, centerLon: lon, radiusM: 1000, polygon: null, vehicleIds: [],
});

const depot = circle('المستودع', 26.28472, 50.19068);
const client = circle('موقع العميل', 26.36995, 50.23943);

/** Ten minutes apart, in the order given, so a stay has a duration to add up. */
function series(points: Array<[number, number]>, startIso: string): ZoneReading[] {
  const start = new Date(startIso).getTime();
  return points.map(([lat, lon], i) => ({ vehicleId: 'v1', ts: new Date(start + i * 10 * 60 * 1000), lat, lon, speedKmh: 20 }));
}

const readings = [
  ...series([[26.28472, 50.19068], [26.285, 50.191], [26.2848, 50.1907]], '2026-12-21T05:00:00+03:00'),
  ...series([[26.32, 50.21], [26.32, 50.211]], '2026-12-21T05:30:00+03:00'),
  ...series([[26.36995, 50.23943], [26.3701, 50.2395]], '2026-12-21T06:00:00+03:00'),
  ...series([[26.32, 50.21], [26.32, 50.211]], '2026-12-21T06:30:00+03:00'),
  ...series([[26.28472, 50.19068], [26.2849, 50.1908]], '2026-12-21T07:00:00+03:00'),
];

describe('geofence touch all', () => {
  const table = geofenceTouchAllTable([depot, client], readings, { lang: 'ar', tz: 'Asia/Riyadh' });

  it('gives one row per stay, in the order they happened', () => {
    expect(table.rows).toHaveLength(3);
    expect(table.rows.map((r) => r[1])).toEqual([
      expect.stringContaining('05:00'),
      expect.stringContaining('06:00'),
      expect.stringContaining('07:00'),
    ]);
  });

  it('chains each stay to the zone before and the zone after', () => {
    // Came from nothing, went to the client; came from the depot, went to the depot; and the last
    // stay has nowhere to go yet.
    expect(table.rows[0][0]).toBe('—');
    expect(table.rows[0][3]).toBe('موقع العميل');
    expect(table.rows[1][0]).toBe('المستودع');
    expect(table.rows[1][3]).toBe('المستودع');
    expect(table.rows[2][3]).toBe('—');
  });

  it('names the columns the reference names', () => {
    expect(table.columns.map((c) => c.ar)).toEqual(['منطقة البداية', 'داخل المنطقة', 'خارج المنطقة', 'منطقة الوصول', 'مدة', 'مسافة']);
  });
});

describe('geofence shift without a window', () => {
  const table = geofenceShiftTable([depot], readings, [{ id: 'v1', name: 'ALBASET 1027' }], { lang: 'ar', tz: 'Asia/Riyadh' }, null);

  it('keeps their columns and the zone and device it knows', () => {
    expect(table.columns.map((c) => c.ar)).toEqual(['جهاز', 'اسم المناطق الجغرافية', 'وقت التناوب', 'دخول متأخر', 'الخروج المتأخر', 'خروج مفرط']);
    expect(table.rows[0][0]).toBe('ALBASET 1027');
    expect(table.rows[0][1]).toBe('المستودع');
  });

  it('dashes the window and the deviations rather than printing zero', () => {
    expect(table.rows[0].slice(2)).toEqual(['—', '—', '—', '—']);
  });

  it('says once that no shift is set', () => {
    expect(table.summary).toHaveLength(1);
    expect(table.summary[0].value).toContain('لا يوجد تناوب');
  });
});

describe('geofence merged in and out', () => {
  const table = geofenceMergedInOutTable([depot], readings, [{ id: 'v1', name: 'ALBASET 1027' }], { lang: 'ar', tz: 'Asia/Riyadh' });

  it('gives one row per stay, with the device on every line', () => {
    expect(table.rows).toHaveLength(2);
    expect(table.rows.map((r) => r[0])).toEqual(['ALBASET 1027', 'ALBASET 1027']);
  });

  it('puts the day and the clock in their own columns', () => {
    // The first stay is read inside at 05:00 and read outside at 05:30, so it entered at 05:00 and
    // left at 05:30, and its 20 minutes are the readings between those two.
    expect(table.rows[0][1]).toBe('21-12-2026');
    expect(table.rows[0][2]).toBe('05:00:00');
    expect(table.rows[0][3]).toBe('21-12-2026');
    expect(table.rows[0][4]).toBe('05:30:00');
    expect(table.rows[0][6]).toBe('20دقيقة 0ثانية');
  });

  it('dashes both exit columns for a stay the readings never close', () => {
    const open = table.rows[table.rows.length - 1];
    expect(open.slice(3, 5)).toEqual(['—', '—']);
  });

  it('names the columns the reference names', () => {
    expect(table.columns.map((c) => c.ar)).toEqual([
      'جهاز', 'تاريخ (داخل المنطقة)', 'وقت (داخل المنطقة)',
      'تاريخ (خارج المنطقة)', 'وقت (خارج المنطقة)', 'اسم المناطق الجغرافية', 'مدة التوقف', 'مسافة', 'الموقع',
    ]);
  });
});
