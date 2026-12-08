import type { Vehicle, VehicleStateKey } from '@/lib/types';

/**
 * The filter shared by the map, the floating list and the table: one shape, one parser and
 * one serializer, so the URL stays the only place the filter lives.
 *
 * The ten option codes are the platform's own, in its popup order: five rows of two, the
 * right column first. They are what the api's `state` parameter takes.
 */
export const STATE_ROWS: readonly (readonly VehicleStateKey[])[] = [
  ['move', 'stop'],
  ['engine_on', 'engine_off'],
  ['online', 'offline'],
  ['park', 'idle'],
  ['expired', 'inactive'],
];
export const STATE_KEYS: VehicleStateKey[] = STATE_ROWS.flat();

/** Above this speed a vehicle counts as moving; apps/api uses the same threshold. */
const MOVING_SPEED_KMH = 3;
/** The screen reads the last contact in minutes; the api takes seconds. */
export const SECONDS_PER_MINUTE = 60;
export const minutesToSeconds = (minutes: number | null): number | null =>
  (minutes === null ? null : minutes * SECONDS_PER_MINUTE);
const MAX_QUERY = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface VehicleFilter {
  states: VehicleStateKey[];
  /** Minutes: keep the vehicles whose last contact is at most this recent (the api's `online`). */
  online: number | null;
  /** Minutes: keep the vehicles whose last contact is older than this (the api's `offline`). */
  offline: number | null;
  /** A group id, or "none" for the vehicles that are in no group. */
  group: string | null;
  q: string;
  /** The popup's two switches: which of the list and the map the filter applies to. */
  inList: boolean;
  onMap: boolean;
}

export const EMPTY_FILTER: VehicleFilter = {
  states: [], online: null, offline: null, group: null, q: '', inList: true, onMap: true,
};

const isStateKey = (value: string): value is VehicleStateKey => (STATE_KEYS as string[]).includes(value);

function wholeNumber(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** Reads the filter out of the URL. Anything unrecognised is dropped, never guessed. */
export function parseFilter(params: { get(key: string): string | null }): VehicleFilter {
  const states = [...new Set((params.get('state') ?? '').split(',').map((s) => s.trim()).filter(isStateKey))]
    .sort((a, b) => STATE_KEYS.indexOf(a) - STATE_KEYS.indexOf(b));

  // The two last-contact conditions are independent, so neither one constrains the other.
  const online = wholeNumber(params.get('online'));
  const offline = wholeNumber(params.get('offline'));

  const groupRaw = (params.get('group') ?? '').trim();
  const group = groupRaw === 'none' || UUID.test(groupRaw) ? groupRaw : null;
  const q = (params.get('q') ?? '').trim().slice(0, MAX_QUERY);

  const scope = (params.get('scope') ?? 'list,map').split(',').map((s) => s.trim());
  const listed = scope.includes('list');
  const mapped = scope.includes('map');
  // Neither switch on would hide everything, so that reads as the default: both on.
  const none = !listed && !mapped;
  return { states, online, offline, group, q, inList: listed || none, onMap: mapped || none };
}

/** The filter back as a query string, leaving out everything that sits at its default. */
export function toQuery(filter: VehicleFilter): string {
  const parts: string[] = [];
  if (filter.states.length) parts.push(`state=${filter.states.join(',')}`);
  if (filter.online !== null) parts.push(`online=${filter.online}`);
  if (filter.offline !== null) parts.push(`offline=${filter.offline}`);
  if (filter.group) parts.push(`group=${filter.group}`);
  if (filter.q) parts.push(`q=${encodeURIComponent(filter.q)}`);
  if (!filter.inList || !filter.onMap) {
    const scope = [filter.inList ? 'list' : '', filter.onMap ? 'map' : ''].filter(Boolean).join(',');
    if (scope) parts.push(`scope=${scope}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

/** How many conditions are applied, for the badge on the funnel and the chips. */
export function activeCount(filter: VehicleFilter): number {
  return filter.states.length
    + (filter.online !== null || filter.offline !== null ? 1 : 0)
    + (filter.group ? 1 : 0)
    + (filter.q ? 1 : 0);
}

export const isFiltered = (filter: VehicleFilter): boolean => activeCount(filter) > 0;

/** The row facts the ten conditions read; every one of them is computed by the api. */
function facts(v: Vehicle) {
  const engineStatus = v.engineStatus ?? (v.ignition === true ? 'on' : v.ignition === false ? 'off' : null);
  return { online: v.online === true, speed: v.speedKmh ?? 0, engineOn: engineStatus === 'on', expired: v.isExpired === true, inactive: v.deviceEnabled === false };
}

type Facts = ReturnType<typeof facts>;

/** One predicate per code, mirroring apps/api/src/vehicles/status-options.ts. */
const CONDITIONS: Record<VehicleStateKey, (f: Facts) => boolean> = {
  move: (f) => f.online && f.speed > MOVING_SPEED_KMH,
  stop: (f) => f.online && f.speed <= MOVING_SPEED_KMH,
  engine_on: (f) => f.engineOn,
  engine_off: (f) => !f.engineOn,
  online: (f) => f.online,
  offline: (f) => !f.online,
  park: (f) => f.online && f.speed <= MOVING_SPEED_KMH && !f.engineOn,
  idle: (f) => f.online && f.speed <= MOVING_SPEED_KMH && f.engineOn,
  expired: (f) => f.expired,
  inactive: (f) => f.inactive,
};

const secondsSince = (iso: string | null | undefined, now: number): number =>
  iso ? Math.max(0, Math.round((now - Date.parse(iso)) / 1000)) : Number.POSITIVE_INFINITY;

/** Does one vehicle pass every part of the filter? The chosen states are OR-ed, as on the platform. */
export function matchesFilter(v: Vehicle, filter: VehicleFilter, now: number = Date.now()): boolean {
  const f = facts(v);
  if (filter.states.length && !filter.states.some((key) => CONDITIONS[key](f))) return false;
  // Both conditions apply together: "seen within N minutes" AND "seen longer ago than M minutes".
  if (filter.online !== null || filter.offline !== null) {
    const age = secondsSince(v.lastPositionAt, now);
    const online = minutesToSeconds(filter.online);
    const offline = minutesToSeconds(filter.offline);
    if (online !== null && age > online) return false;
    if (offline !== null && age <= offline) return false;
  }
  if (filter.group && (filter.group === 'none' ? !!v.groupId : v.groupId !== filter.group)) return false;
  if (filter.q) {
    const hay = `${v.name} ${v.plate ?? ''} ${v.imei ?? ''} ${v.ownerName ?? ''}`.toLowerCase();
    if (!hay.includes(filter.q.toLowerCase())) return false;
  }
  return true;
}

/**
 * The last-contact conditions as query parameters, in the one place that knows the unit. The api
 * on this branch still reads a seconds range, so the minutes become that here; when its own
 * `online`/`offline` minutes land, this function is the only line that changes.
 */
export function lastSeenParams(filter: VehicleFilter): Record<string, string> {
  const params: Record<string, string> = {};
  const offline = minutesToSeconds(filter.offline);
  const online = minutesToSeconds(filter.online);
  if (offline !== null) params.seenFromSeconds = String(offline);
  if (online !== null) params.seenToSeconds = String(online);
  return params;
}

/** What a target shows: the list and the map each follow their own switch in the popup. */
export function applyFilter(vehicles: Vehicle[], filter: VehicleFilter, target: 'list' | 'map', now: number = Date.now()): Vehicle[] {
  const on = target === 'list' ? filter.inList : filter.onMap;
  if (!on || !isFiltered(filter)) return vehicles;
  return vehicles.filter((v) => matchesFilter(v, filter, now));
}
