import { advanceTrip, emptyTripState, Point, TripState } from '../src/processing/trip-tracker';
import { distanceMeters } from '@awcit/core';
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

  /**
   * The minute before a trip is declared used to be counted as one straight line between the streak's
   * first point and the point that declared the trip. On a curve that is far shorter than the road:
   * measured on a real trip (AWCIT_2, 2026-12-23 04:40:57-04:52:49 UTC) it lost 196.8 m of 5,168 m.
   * The streak now sums its steps, the same way an open trip does.
   */
  test('the streak that opens a trip is counted step by step, not as a straight line', () => {
    const curve: Point[] = Array.from({ length: 13 }, (_, i) => {
      const angle = (i * 12 * Math.PI) / 180;
      return {
        ts: T0 + i * 5000,
        lat: 31.2 + (380 * Math.cos(angle)) / 111_320,
        lon: 29.9 + (380 * Math.sin(angle)) / (111_320 * Math.cos((31.2 * Math.PI) / 180)),
        speedKmh: 50, ignition: true,
      };
    });
    const { state, events } = run(curve);
    expect(events).toEqual(['started']);
    const steps = curve.slice(1).reduce((sum, p, i) => sum + distanceMeters(curve[i].lat, curve[i].lon, p.lat, p.lon), 0);
    const chord = distanceMeters(curve[0].lat, curve[0].lon, curve.at(-1)!.lat, curve.at(-1)!.lon);
    // The case is only worth testing if the two answers really differ.
    expect(chord).toBeLessThan(steps * 0.85);
    expect(state.trip!.distanceM).toBeCloseTo(steps, 6);
    // Everything else about the opening is unchanged: it starts where the movement started, it carries
    // the streak's own maximum, and it is stamped at the point that declared it.
    expect(state.trip!.startedAt).toBe(curve[0].ts);
    expect(state.trip!.lastMovingAt).toBe(curve.at(-1)!.ts);
    expect(state.trip!.maxSpeedKmh).toBe(50);
  });

  test('a streak that stops before a minute leaves no distance behind', () => {
    const { state, events } = run([pt(0, 40), pt(20, 40), pt(40, 0), pt(100, 0)]);
    expect(events).toEqual([]);
    expect(state.trip).toBeNull();
    expect(state.pendingDistanceM ?? 0).toBe(0);
  });

  test('a streak after a stop starts its own distance, not the one before it', () => {
    const before = [pt(0, 40, 31.2), pt(20, 40, 31.201)];
    const stop = [pt(40, 0, 31.201), pt(200, 0, 31.201)];
    const after = Array.from({ length: 8 }, (_, i) => pt(220 + i * 10, 40, 31.202 + i * 0.001));
    const { state } = run([...before, ...stop, ...after]);
    const second = after.slice(1).reduce((sum, p, i) => sum + distanceMeters(after[i].lat, after[i].lon, p.lat, p.lon), 0);
    // The trip opens on the second streak, and its distance is that streak's steps only.
    expect(state.trip!.startedAt).toBe(after[0].ts);
    expect(state.trip!.distanceM).toBeCloseTo(second, 6);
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

  test('a duplicate instant is skipped, whatever the batch repeats', () => {
    // The trip tracker's own guard: a record whose time is not later than the one before it adds
    // nothing. This is the unit-level half; the half that used to be wrong - a duplicate weighing on
    // the average-speed window before this guard ran - is proved against the real processor in
    // duplicate-batch-trips.test.ts, where the failing case lives.
    const moving = Array.from({ length: 13 }, (_, i) => ({ ...pt(i * 10, 40, 31.2 + i * 0.0005), avgSpeedKmh: 40 }));
    const clean = run(moving);
    const repeated = run([...moving.slice(0, 12), ...Array.from({ length: 99 }, () => ({ ...moving[12] }))]);
    expect(clean.events).toEqual(['started']);
    expect(repeated.events).toEqual(clean.events);
    expect(repeated.state.trip!.startedAt).toBe(clean.state.trip!.startedAt);
  });

  test('validate by average speed: one 60 km/h reading does not start a trip', () => {
    const noisy = Array.from({ length: 13 }, (_, i) => ({ ...pt(i * 10, 60, 31.2 + i * 0.0005), avgSpeedKmh: 2 }));
    expect(run(noisy).events).toEqual(['started']);
    expect(runWith(noisy, { validByAvgSpeed: true }).events).toEqual([]);
  });
});
