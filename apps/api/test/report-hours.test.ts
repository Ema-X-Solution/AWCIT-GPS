import { engineHoursDailyTable, HoursRow } from '../src/reports/report-hours';

/**
 * ساعات المحرك يوميا: the device's own hour meter, not the engine-on time the general family adds up.
 *
 * The two tests that matter are the arithmetic between the two ends of a day and what a device that
 * never reports the counter prints: a dash, because a zero there would read as an engine that never
 * ran rather than a meter we were never told about.
 */

const devices = [{ id: 'v1', name: 'ALBASET 1027' }, { id: 'v2', name: 'ALBASET 1028' }];

describe('engine hours daily', () => {
  it('prints the meter at each end of the day and the difference between them', () => {
    const rows: HoursRow[] = [{ vehicleId: 'v1', day: '2026-12-21', firstHours: 645.56, lastHours: 645.77 }];
    const table = engineHoursDailyTable(rows, devices, { lang: 'ar' });
    expect(table.rows[0]).toEqual(['ALBASET 1027', '2026-12-21', '645.56', '645.77', '0.21']);
  });

  it('adds the differences up in their own totals row', () => {
    const rows: HoursRow[] = [
      { vehicleId: 'v1', day: '2026-12-21', firstHours: 645.56, lastHours: 645.77 },
      { vehicleId: 'v2', day: '2026-12-21', firstHours: 100.5, lastHours: 101.75 },
    ];
    const table = engineHoursDailyTable(rows, devices, { lang: 'ar' });
    expect(table.totals).toEqual(['', 'المجموع (2)', '', '', '1.46']);
  });

  it('dashes a meter the device never reported instead of printing zero', () => {
    const rows: HoursRow[] = [{ vehicleId: 'v2', day: '2026-12-21', firstHours: null, lastHours: null }];
    const table = engineHoursDailyTable(rows, devices, { lang: 'ar' });
    expect(table.rows[0].slice(2)).toEqual(['—', '—', '—']);
    expect(table.totals[4]).toBe('—');
  });

  it('names the columns the reference names', () => {
    const table = engineHoursDailyTable([], devices, { lang: 'ar' });
    expect(table.columns.map((c) => c.ar)).toEqual(['جهاز', 'تاريخ', 'من (ساعه)', 'إلى (ساعه)', 'فرق (ساعه)']);
  });
});
