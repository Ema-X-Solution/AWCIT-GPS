import {
  canSaveDraft, DEFAULT_GEOFENCE_COLOR, draftFrom, EMPTY_DRAFT, matchesQuery, normalizeColor,
  polygonAreaM2, polygonCenter, sortFences, toFenceBody, visibleRows,
} from '../src/lib/geofence';
import type { Geofence } from '../src/lib/types';

const fence = (extra: Partial<Geofence> = {}): Geofence => ({
  id: 'f1', name: 'المستودع', shape: 'polygon', color: '#7d7d7d', visible: true, speedLimitKmh: null,
  centerLat: null, centerLon: null, radiusM: null,
  polygon: [{ lat: 24.7, lon: 46.6 }, { lat: 24.7, lon: 46.7 }, { lat: 24.8, lon: 46.7 }],
  alertOnEnter: true, alertOnExit: true, vehicleIds: [],
  ...extra,
});

describe('geofence helpers', () => {
  test('the colour falls back to the platform default and short hex expands', () => {
    expect(normalizeColor('#abc')).toBe('#aabbcc');
    expect(normalizeColor('  #0AA2E0 ')).toBe('#0aa2e0');
    expect(normalizeColor('red')).toBe(DEFAULT_GEOFENCE_COLOR);
    expect(normalizeColor(null)).toBe(DEFAULT_GEOFENCE_COLOR);
  });

  test('the search is trimmed, case-insensitive and matches part of the name', () => {
    expect(matchesQuery({ name: 'Al Baset 1002' }, '  baset ')).toBe(true);
    expect(matchesQuery({ name: 'المستودع' }, '')).toBe(true);
    expect(matchesQuery({ name: 'المستودع' }, 'ميناء')).toBe(false);
  });

  test('hidden zones drop out of the panel only when the map layer is on', () => {
    const list = [fence(), fence({ id: 'f2', name: 'ميناء', visible: false })];
    expect(visibleRows(list, '', true)).toHaveLength(2);
    expect(visibleRows(list, '', false).map((f) => f.id)).toEqual(['f1']);
    expect(visibleRows(list, 'مينا', true).map((f) => f.id)).toEqual(['f2']);
  });

  test('the name sorts in the language order and the eye puts the shown zones first', () => {
    const list = [fence({ id: 'a', name: 'ب' }), fence({ id: 'b', name: 'أ' }), fence({ id: 'c', name: 'ج', visible: false })];
    expect(sortFences(list, 'name', 'asc', 'ar').map((f) => f.id)).toEqual(['b', 'a', 'c']);
    expect(sortFences(list, 'visible', 'asc', 'ar')[0].visible).toBe(true);
  });

  test('a draft saves only with a name and a shape that exists', () => {
    expect(canSaveDraft({ ...EMPTY_DRAFT, name: '  ' })).toBe(false);
    expect(canSaveDraft({ ...EMPTY_DRAFT, name: 'x' })).toBe(false);
    expect(canSaveDraft({ ...EMPTY_DRAFT, name: 'x', polygon: [{ lat: 1, lon: 1 }, { lat: 1, lon: 2 }, { lat: 2, lon: 2 }] })).toBe(true);
    expect(canSaveDraft({ ...EMPTY_DRAFT, name: 'x', shape: 'circle', radiusM: 5 })).toBe(false);
    expect(canSaveDraft({ ...EMPTY_DRAFT, name: 'x', shape: 'circle', radiusM: 120 })).toBe(true);
  });

  test('the body carries the shape it is, and nothing from the other one', () => {
    const poly = toFenceBody({ ...EMPTY_DRAFT, name: ' مستودع ', polygon: [{ lat: 1, lon: 2 }] });
    expect(poly).toMatchObject({ name: 'مستودع', shape: 'polygon', polygon: [{ lat: 1, lon: 2 }], radiusM: null });
    const circle = toFenceBody({ ...EMPTY_DRAFT, name: 'دائرة', shape: 'circle', center: { lat: 3, lon: 4 }, radiusM: 300 });
    expect(circle).toMatchObject({ shape: 'circle', centerLat: 3, centerLon: 4, radiusM: 300, polygon: null });
  });

  test('a saved zone opens in the form with its own fields', () => {
    const d = draftFrom(fence({ name: 'ميناء', color: '#abc', speedLimitKmh: 60 }));
    expect(d).toMatchObject({ name: 'ميناء', color: '#aabbcc', speedLimitKmh: 60, shape: 'polygon' });
    expect(d.polygon).toHaveLength(3);
  });

  test('the polygon centre and area are worked out from its corners', () => {
    const centre = polygonCenter([{ lat: 24.0, lon: 46.0 }, { lat: 25.0, lon: 47.0 }]);
    expect(centre).toEqual({ lat: 24.5, lon: 46.5 });
    expect(polygonCenter([])).toBeNull();
    // A square of about 1.1 km by 1.1 km at this latitude is a little over a square kilometre.
    const area = polygonAreaM2([
      { lat: 24.700, lon: 46.600 }, { lat: 24.700, lon: 46.611 },
      { lat: 24.710, lon: 46.611 }, { lat: 24.710, lon: 46.600 },
    ]);
    expect(area).toBeGreaterThan(900_000);
    expect(area).toBeLessThan(1_400_000);
  });
});
