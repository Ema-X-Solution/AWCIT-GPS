import { advanceTrip, emptyTripState, Point, TripState } from '../src/processing/trip-tracker';
import { checkOverspeed, emptyOverspeedState } from '../src/processing/overspeed-detector';
import { detectGeofence } from '../src/processing/geofence-detector';
import { rules as defaultRules } from '../src/processing/rules.config';

const T0 = 1_700_000_000_000;
const pt = (sec: number, speed: number, lat = 31.2): Point => ({ ts: T0 + sec * 1000, lat, lon: 29.9, speedKmh: speed, ignition: speed > 0 });

function run(points: Point[]) {
  let state: TripState = emptyTripState();
  const events: string[] = [];
  for (const p of points) {
    const r = advanceTrip(state, p);
    state = r.state;
    events.push(...r.events.map((e) => e.kind));
  }
  return { state, events };
}

describe('trips', () => {
  test('starts after a minute of movement, ends after 5 minutes stopped', () => {
    const moving = Array.from({ length: 13 }, (_, i) => pt(i * 10, 50, 31.2 + i * 0.001)); // 0..120s
    const stopped = Array.from({ length: 40 }, (_, i) => pt(130 + i * 10, 0, 31.212));
    const { events, state } = run([...moving, ...stopped]);
    expect(events).toEqual(['started', 'ended']);
    expect(state.trip).toBeNull();
  });

  test('a short move (under a minute) does not start a trip', () => {
    expect(run([pt(0, 40), pt(20, 40), pt(40, 0), pt(100, 0)]).events).toEqual([]);
  });

  test('a stop shorter than 5 minutes keeps the same trip and distance is counted', () => {
    const pts = [...Array.from({ length: 8 }, (_, i) => pt(i * 10, 60, 31.2 + i * 0.001)), pt(100, 0, 31.208), pt(220, 0, 31.208), pt(230, 60, 31.209)];
    const { state, events } = run(pts);
    expect(events).toEqual(['started']);
    expect(state.trip!.distanceM).toBeGreaterThan(850);
    expect(state.trip!.maxSpeedKmh).toBe(60);
  });

  test('out-of-order points are ignored', () => {
    const a = advanceTrip(emptyTripState(), pt(100, 50)).state;
    expect(advanceTrip(a, pt(50, 50)).state).toBe(a);
  });
});

describe('overspeed', () => {
  test('alerts once after 30 s continuously over the limit, again only after dropping below', () => {
    let s = emptyOverspeedState();
    const alerts: number[] = [];
    const feed = (sec: number, speed: number) => { const r = checkOverspeed(s, T0 + sec * 1000, speed, 90); s = r.state; if (r.alert) alerts.push(sec); };
    [0, 10, 20, 29].forEach((x) => feed(x, 100)); expect(alerts).toEqual([]);
    feed(30, 100); feed(40, 110); expect(alerts).toEqual([30]);
    feed(50, 80); feed(60, 100); feed(95, 100); expect(alerts).toEqual([30, 95]);
  });
  test('a single spike does not alert', () => {
    let s = emptyOverspeedState();
    s = checkOverspeed(s, T0, 150, 90).state;
    expect(checkOverspeed(s, T0 + 5000, 60, 90).alert).toBe(false);
  });
});

describe('geofence', () => {
  const fence = { id: 'f', centerLat: 31.2, centerLon: 29.9, radiusM: 500, alertOnEnter: true, alertOnExit: true };
  test('first reading sets state without alert; later crossings alert', () => {
    expect(detectGeofence(fence, null, 31.2, 29.9)).toEqual({ inside: true, alert: null });
    expect(detectGeofence(fence, true, 31.25, 29.9)).toEqual({ inside: false, alert: 'geofence_exit' });
    expect(detectGeofence(fence, false, 31.2, 29.9)).toEqual({ inside: true, alert: 'geofence_enter' });
    expect(detectGeofence(fence, true, 31.2001, 29.9)).toEqual({ inside: true, alert: null });
  });
  test('respects enter/exit switches', () => {
    expect(detectGeofence({ ...fence, alertOnExit: false }, true, 31.25, 29.9).alert).toBeNull();
  });
});

/** Runs points through a vehicle's own rules, the way the processor does. */
function runWith(points: Point[], overrides: Partial<typeof defaultRules>) {
  let state: TripState = emptyTripState();
  const events: string[] = [];
  for (const p of points) {
    const r = advanceTrip(state, p, { ...defaultRules, ...overrides });
    state = r.state;
    events.push(...r.events.map((e) => e.kind));
  }
  return { state, events };
}

describe('accuracy tab settings reach the rules', () => {
  const slow = Array.from({ length: 13 }, (_, i) => pt(i * 10, 10, 31.2 + i * 0.0005));

  test('min move speed: 10 km/h starts a trip by default, not for a vehicle that needs 20', () => {
    expect(run(slow).events).toEqual(['started']);
    expect(runWith(slow, { movingSpeedKmh: 20 }).events).toEqual([]);
  });

  test('detect movement by ignition: ignition on at 0 km/h still starts a trip', () => {
    const parked = Array.from({ length: 13 }, (_, i) => ({ ...pt(i * 10, 0, 31.2 + i * 0.0005), ignition: true }));
    expect(run(parked).events).toEqual([]);
    expect(runWith(parked, { movingByIgnition: true }).events).toEqual(['started']);
  });

  test('a batch of duplicates does not change the trip a mixed batch produces', () => {
    // A device that re-uploads its buffer sends the same records again, and the forward path hands the
    // whole batch to the rules even when only one record is new (forward-ingest.service.ts:267 keeps
    // the batch, :322 passes all of it). The average-speed window is updated for every record, before
    // advanceTrip skips a duplicate time (vehicle-processor.service.ts:87, trip-tracker.ts:32), so the
    // question is whether the duplicates can move a trip. Measured here: they do not.
    const window = (speeds: number[]) => {
      const w = speeds.slice(-3);
      return w.reduce((a, b) => a + b, 0) / w.length;
    };
    const withAverage = (speeds: number[], duplicateEveryMoving: boolean) => {
      const seen: number[] = [];
      const points: Point[] = [];
      for (const speed of speeds) {
        const copies = duplicateEveryMoving && speed > 0 ? 99 : 1;
        for (let i = 0; i < copies; i += 1) {
          seen.push(speed);
          points.push({ ...pt(points.length * 10, speed, 31.2 + points.length * 0.0005), avgSpeedKmh: window(seen) });
        }
      }
      return points;
    };
    const speeds = [...Array.from({ length: 13 }, () => 60), ...Array.from({ length: 40 }, () => 0)];
    const clean = run(withAverage(speeds, false));
    const mixed = run(withAverage(speeds, true));
    expect(clean.events).toEqual(['started', 'ended']);
    expect(mixed.events).toEqual(clean.events);
    expect(mixed.state.trip).toBeNull();
  });

  test('validate by average speed: one 60 km/h reading does not start a trip', () => {
    const noisy = Array.from({ length: 13 }, (_, i) => ({ ...pt(i * 10, 60, 31.2 + i * 0.0005), avgSpeedKmh: 2 }));
    expect(run(noisy).events).toEqual(['started']);
    expect(runWith(noisy, { validByAvgSpeed: true }).events).toEqual([]);
  });
});
