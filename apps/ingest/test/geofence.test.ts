import { detectGeofence, fenceFromRow, isInsideCircle, isInsidePolygon, readPolygon } from '../src/processing/geofence-detector';

const square = [
  { lat: 24.70, lon: 46.60 },
  { lat: 24.70, lon: 46.70 },
  { lat: 24.80, lon: 46.70 },
  { lat: 24.80, lon: 46.60 },
];

describe('polygon zones', () => {
  test('a point inside the square is inside, one outside is not', () => {
    expect(isInsidePolygon(square, 24.75, 46.65)).toBe(true);
    expect(isInsidePolygon(square, 24.65, 46.65)).toBe(false);
    expect(isInsidePolygon(square, 24.75, 46.75)).toBe(false);
  });

  test('a polygon with fewer than three corners holds nothing', () => {
    expect(isInsidePolygon(square.slice(0, 2), 24.75, 46.65)).toBe(false);
    expect(isInsidePolygon([], 24.75, 46.65)).toBe(false);
  });

  test('the first reading only records the state, the change raises the alert', () => {
    const fence = { id: 'z1', shape: 'polygon' as const, polygon: square, alertOnEnter: true, alertOnExit: true };
    expect(detectGeofence(fence, null, 24.75, 46.65)).toEqual({ inside: true, alert: null });
    expect(detectGeofence(fence, false, 24.75, 46.65)).toEqual({ inside: true, alert: 'geofence_enter' });
    expect(detectGeofence(fence, true, 24.90, 46.65)).toEqual({ inside: false, alert: 'geofence_exit' });
  });

  test('a zone with the entry alert switched off stays quiet on the way in', () => {
    const fence = { id: 'z1', shape: 'polygon' as const, polygon: square, alertOnEnter: false, alertOnExit: true };
    expect(detectGeofence(fence, false, 24.75, 46.65).alert).toBeNull();
  });

  test('circle zones keep working the same way', () => {
    const fence = { id: 'c1', centerLat: 24.75, centerLon: 46.65, radiusM: 500, alertOnEnter: true, alertOnExit: true };
    expect(isInsideCircle(fence, 24.75, 46.65)).toBe(true);
    expect(detectGeofence(fence, false, 24.75, 46.65)).toEqual({ inside: true, alert: 'geofence_enter' });
  });

  test('a stored polygon that is not a list of corners is refused', () => {
    expect(readPolygon(null)).toBeNull();
    expect(readPolygon('nope')).toBeNull();
    expect(readPolygon([{ lat: 24.7, lon: 46.6 }, { lat: 24.8, lon: 46.7 }])).toBeNull();
    expect(readPolygon(square)).toHaveLength(4);
  });
});

describe('a stored row as the detector reads it', () => {
  const row = { id: 'z1', shape: 'polygon', polygon: null, centerLat: 31.5, centerLon: 29.9, radiusM: 300, alertOnEnter: true, alertOnExit: true };

  test('a row marked polygon with no corners is the circle it kept', () => {
    const fence = fenceFromRow(row);
    expect(fence).toMatchObject({ shape: 'circle', centerLat: 31.5, centerLon: 29.9, radiusM: 300 });
    expect(fence && detectGeofence(fence, true, 31.6, 29.9)).toEqual({ inside: false, alert: 'geofence_exit' });
  });

  test('a row marked polygon with corners stays a polygon', () => {
    const fence = fenceFromRow({ ...row, polygon: square });
    expect(fence).toMatchObject({ shape: 'polygon' });
  });

  test('a row with no corners and no centre is not a zone at all', () => {
    expect(fenceFromRow({ ...row, centerLat: null, centerLon: null, radiusM: null })).toBeNull();
  });

  test('a circle row is read as it is stored', () => {
    expect(fenceFromRow({ ...row, shape: 'circle' })).toMatchObject({ shape: 'circle', radiusM: 300 });
  });
});
