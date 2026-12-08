import {
  EMPTY_FILTER, VehicleFilter, activeCount, applyFilter, matchesFilter, parseFilter, toQuery,
} from '../src/components/vehicles/filter/vehicleFilter';
import type { Vehicle } from '../src/lib/types';

const now = new Date('2026-12-08T10:00:00Z').getTime();
const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString();

const vehicle = (extra: Partial<Vehicle> = {}): Vehicle => ({
  id: 'v1', name: 'ALBASET 1002', plate: '2256 أ ب ج', type: null, speedLimitKmh: 120,
  lat: 24.7, lon: 46.6, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: ago(10),
  status: 'stopped', batteryPct: 80, address: null,
  online: true, engineStatus: 'off', isExpired: false, deviceEnabled: true,
  ...extra,
});

const filter = (extra: Partial<VehicleFilter> = {}): VehicleFilter => ({ ...EMPTY_FILTER, ...extra });
const params = (query: string) => new URLSearchParams(query);

describe('vehicleFilter parse', () => {
  test('keeps only the ten known codes, de-duplicated and in the popup order', () => {
    const f = parseFilter(params('state=idle,move,nonsense,move,engine_off'));
    expect(f.states).toEqual(['move', 'engine_off', 'idle']);
  });

  test('an empty url is the default: no conditions, both switches on', () => {
    expect(parseFilter(params(''))).toEqual(EMPTY_FILTER);
  });

  test('a backwards last-contact range is dropped rather than guessed', () => {
    const f = parseFilter(params('seenFrom=600&seenTo=60'));
    expect(f.seenFrom).toBeNull();
    expect(f.seenTo).toBeNull();
  });

  test('seconds must be whole and not negative', () => {
    expect(parseFilter(params('seenFrom=-5&seenTo=1.5')).seenTo).toBeNull();
    expect(parseFilter(params('seenFrom=abc')).seenFrom).toBeNull();
    expect(parseFilter(params('seenFrom=0')).seenFrom).toBe(0);
  });

  test('the group is a group id or "none", anything else is ignored', () => {
    const id = '3d7a1c2b-4e5f-4a6b-8c9d-0e1f2a3b4c5d';
    expect(parseFilter(params(`group=${id}`)).group).toBe(id);
    expect(parseFilter(params('group=none')).group).toBe('none');
    expect(parseFilter(params('group=riyadh')).group).toBeNull();
  });

  test('the scope switch can narrow the filter to one target, and both off means both on', () => {
    expect(parseFilter(params('scope=list'))).toMatchObject({ inList: true, onMap: false });
    expect(parseFilter(params('scope=map'))).toMatchObject({ inList: false, onMap: true });
    expect(parseFilter(params('scope='))).toMatchObject({ inList: true, onMap: true });
  });

  test('the search text is trimmed and capped', () => {
    expect(parseFilter(params('q=  albaset ')).q).toBe('albaset');
    expect(parseFilter(params(`q=${'a'.repeat(80)}`)).q).toHaveLength(60);
  });
});

describe('vehicleFilter serialize', () => {
  test('a default filter writes no query string at all', () => {
    expect(toQuery(EMPTY_FILTER)).toBe('');
  });

  test('what is written reads back the same', () => {
    const f = filter({ states: ['move', 'expired'], seenFrom: 0, seenTo: 60, q: 'أ ب ج', inList: true, onMap: false });
    expect(parseFilter(params(toQuery(f).slice(1)))).toEqual(f);
  });

  test('the count is one per applied condition, states counted one by one', () => {
    expect(activeCount(EMPTY_FILTER)).toBe(0);
    expect(activeCount(filter({ states: ['move', 'idle'], seenTo: 60 }))).toBe(3);
    expect(activeCount(filter({ group: 'none', q: 'x' }))).toBe(2);
  });
});

describe('vehicleFilter matching', () => {
  test('the chosen states are OR-ed, not AND-ed', () => {
    const f = filter({ states: ['engine_on', 'offline'] });
    expect(matchesFilter(vehicle({ engineStatus: 'on', online: true }), f, now)).toBe(true);
    expect(matchesFilter(vehicle({ online: false, engineStatus: null }), f, now)).toBe(true);
    expect(matchesFilter(vehicle({ engineStatus: 'off', online: true }), f, now)).toBe(false);
  });

  test('moving and stopped split on the same three km/h the api uses', () => {
    expect(matchesFilter(vehicle({ speedKmh: 4 }), filter({ states: ['move'] }), now)).toBe(true);
    expect(matchesFilter(vehicle({ speedKmh: 3 }), filter({ states: ['move'] }), now)).toBe(false);
    expect(matchesFilter(vehicle({ speedKmh: 3 }), filter({ states: ['stop'] }), now)).toBe(true);
  });

  test('stopped is wider than parked and idle, which split on the ignition', () => {
    const parked = vehicle({ speedKmh: 0, engineStatus: 'off' });
    const idling = vehicle({ speedKmh: 0, engineStatus: 'on' });
    expect(matchesFilter(parked, filter({ states: ['stop', 'park'] }), now)).toBe(true);
    expect(matchesFilter(idling, filter({ states: ['park'] }), now)).toBe(false);
    expect(matchesFilter(idling, filter({ states: ['idle'] }), now)).toBe(true);
  });

  test('expired and inactive read the api booleans, not a guess', () => {
    expect(matchesFilter(vehicle({ isExpired: true }), filter({ states: ['expired'] }), now)).toBe(true);
    expect(matchesFilter(vehicle({ deviceEnabled: false }), filter({ states: ['inactive'] }), now)).toBe(true);
    expect(matchesFilter(vehicle({ deviceEnabled: null }), filter({ states: ['inactive'] }), now)).toBe(false);
  });

  test('the last-contact range is in seconds, and a vehicle with no position is the oldest', () => {
    expect(matchesFilter(vehicle({ lastPositionAt: ago(30) }), filter({ seenTo: 60 }), now)).toBe(true);
    expect(matchesFilter(vehicle({ lastPositionAt: ago(90) }), filter({ seenTo: 60 }), now)).toBe(false);
    expect(matchesFilter(vehicle({ lastPositionAt: ago(90) }), filter({ seenFrom: 60 }), now)).toBe(true);
    expect(matchesFilter(vehicle({ lastPositionAt: null }), filter({ seenTo: 60 }), now)).toBe(false);
    expect(matchesFilter(vehicle({ lastPositionAt: null }), filter({ seenFrom: 60 }), now)).toBe(true);
  });

  test('"none" means the vehicles in no group', () => {
    expect(matchesFilter(vehicle({ groupId: null }), filter({ group: 'none' }), now)).toBe(true);
    expect(matchesFilter(vehicle({ groupId: 'g1' }), filter({ group: 'none' }), now)).toBe(false);
  });

  test('the text searches name, plate and imei', () => {
    expect(matchesFilter(vehicle(), filter({ q: 'albaset' }), now)).toBe(true);
    expect(matchesFilter(vehicle(), filter({ q: '2256' }), now)).toBe(true);
    expect(matchesFilter(vehicle({ imei: '352093081234567' }), filter({ q: '352093' }), now)).toBe(true);
    expect(matchesFilter(vehicle(), filter({ q: 'nothing' }), now)).toBe(false);
  });
});

describe('vehicleFilter scopes', () => {
  const moving = vehicle({ id: 'a', speedKmh: 40 });
  const parked = vehicle({ id: 'b', speedKmh: 0 });
  const f = filter({ states: ['move'], inList: true, onMap: false });

  test('a filter switched off for the map leaves the map whole', () => {
    expect(applyFilter([moving, parked], f, 'list', now).map((v) => v.id)).toEqual(['a']);
    expect(applyFilter([moving, parked], f, 'map', now).map((v) => v.id)).toEqual(['a', 'b']);
  });

  test('an empty filter never touches the feed', () => {
    const all = [moving, parked];
    expect(applyFilter(all, EMPTY_FILTER, 'list', now)).toBe(all);
  });
});
