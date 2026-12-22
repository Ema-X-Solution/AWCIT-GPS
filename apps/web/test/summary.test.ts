import {
  axisTicks, barRects, bucketLabel, donutSlices, periodsFor, seriesColor, sharePercent,
  shownCards, SUMMARY_CARDS, type DistanceSeries,
} from '@/lib/summary';

describe('the summary screen', () => {
  it('keeps the reference order and marks only the distance card wide', () => {
    expect(SUMMARY_CARDS.map((c) => c.name)).toEqual([
      'device_activity', 'latest_events', 'device_status_counts', 'latest_tasks', 'device_distance',
    ]);
    expect(SUMMARY_CARDS.filter((c) => c.wide).map((c) => c.name)).toEqual(['device_distance']);
  });

  it('offers month everywhere but on the distance chart', () => {
    expect(periodsFor('latest_events')).toEqual(['day', 'week', 'month']);
    expect(periodsFor('device_distance')).toEqual(['day', 'week']);
  });

  it('hides the cards the account switched off, and only those', () => {
    expect(shownCards(['latest_tasks']).map((c) => c.name)).toEqual([
      'device_activity', 'latest_events', 'device_status_counts', 'device_distance',
    ]);
  });

  it('splits the doughnut into whole fractions of the fleet', () => {
    const slices = donutSlices([{ key: 'online', count: 96 }, { key: 'offline', count: 4 }]);
    expect(slices.map((s) => s.from)).toEqual([0, 0.96]);
    expect(slices[1].to).toBeCloseTo(1);
    expect(slices[0].color).toBe('#6AD09D');
    expect(slices[1].color).toBe('#DF1B41');
    expect(sharePercent(4, 100)).toBe(4);
  });

  it('draws no slice for an empty fleet instead of one full ring', () => {
    expect(donutSlices([{ key: 'online', count: 0 }, { key: 'offline', count: 0 }])).toEqual([]);
    expect(sharePercent(0, 0)).toBe(0);
  });

  it('rounds the axis up to readable steps', () => {
    expect(axisTicks(297, 7)).toEqual([0, 50, 100, 150, 200, 250, 300]);
    expect(axisTicks(0)).toEqual([0, 1]);
    expect(axisTicks(12, 7)).toEqual([0, 2, 4, 6, 8, 10, 12]);
  });

  it('keeps a car’s colour stable across renders', () => {
    expect(seriesColor(0)).toBe(seriesColor(12));
    expect(seriesColor(0)).not.toBe(seriesColor(1));
  });

  it('lays one bar per vehicle per bucket, skipping empty ones', () => {
    const series: DistanceSeries[] = [
      { vehicleId: 'a', name: 'A', values: [10, 0] },
      { vehicleId: 'b', name: 'B', values: [5, 20] },
    ];
    const rects = barRects(series, 2, 200, 100, axisTicks(20));
    expect(rects).toHaveLength(3);
    const first = rects[0];
    expect(first.height).toBeGreaterThan(0);
    expect(first.y + first.height).toBeCloseTo(100);
    // The second bucket's B bar is the tallest: it starts at the top of the plot.
    const tallest = rects.find((r) => r.bucket === 1 && r.seriesIndex === 1)!;
    expect(tallest.height).toBeCloseTo(100);
  });

  it('draws nothing without series or buckets', () => {
    expect(barRects([], 5, 200, 100, [0, 1])).toEqual([]);
    expect(barRects([{ vehicleId: 'a', name: 'A', values: [1] }], 0, 200, 100, [0, 1])).toEqual([]);
  });

  it('labels a bucket by the day or by the hour', () => {
    expect(bucketLabel('2026-12-22', 'day')).toBe('22/12');
    expect(bucketLabel('2026-12-22T07', 'hour')).toBe('07:00');
  });
});
