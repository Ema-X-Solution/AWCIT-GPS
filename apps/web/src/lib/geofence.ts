import { z, type ZodType } from 'zod';
import type { Geofence, GeofencePoint, GeofenceShape } from './types';

/** The platform's default fill, before anyone picks a colour. */
export const DEFAULT_GEOFENCE_COLOR = '#7d7d7d';

/** The swatches the form offers under the colour field, in the platform's order. */
/** The shape codes the API and the form share. */
export const GEOFENCE_SHAPES: GeofenceShape[] = ['polygon', 'circle'];

/** `#abc` becomes `#aabbcc`; anything that is not a hex colour falls back to the default. */
export function normalizeColor(value: string | null | undefined): string {
  const raw = (value ?? '').trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(raw);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  return /^#[0-9a-f]{6}$/.test(raw) ? raw : DEFAULT_GEOFENCE_COLOR;
}

/** A name search the list and the table both use: trimmed, case-insensitive, substring. */
export function matchesQuery(fence: Pick<Geofence, 'name'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === '' || fence.name.toLowerCase().includes(q);
}

/** The rows the panel shows: the search first, then the ones switched off on the map when asked for. */
export function visibleRows(fences: Geofence[], query: string, includeHidden: boolean): Geofence[] {
  return fences.filter((f) => matchesQuery(f, query) && (includeHidden || f.visible));
}

export type GeofenceSortKey = 'name' | 'visible';

/** Sorts a copy: the name in the current language's order, the eye by what is on the map first. */
export function sortFences(fences: Geofence[], key: GeofenceSortKey, dir: 'asc' | 'desc', locale = 'ar'): Geofence[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...fences].sort((a, b) => {
    if (key === 'visible') return sign * (Number(b.visible) - Number(a.visible) || a.name.localeCompare(b.name, locale));
    return sign * a.name.localeCompare(b.name, locale);
  });
}

/** How many vehicles a zone watches; none means every vehicle the account has. */
export function scopeLabel(fence: Pick<Geofence, 'vehicleIds'>): 'all' | 'some' {
  return fence.vehicleIds.length === 0 ? 'all' : 'some';
}

/** The centre of a polygon, for placing a map marker or centring the view. */
export function polygonCenter(points: GeofencePoint[]): GeofencePoint | null {
  if (points.length === 0) return null;
  const sum = points.reduce((acc, p) => ({ lat: acc.lat + p.lat, lon: acc.lon + p.lon }), { lat: 0, lon: 0 });
  return { lat: sum.lat / points.length, lon: sum.lon / points.length };
}

/** The rough ground area of a polygon in square metres, used for the row's summary line. */
export function polygonAreaM2(points: GeofencePoint[]): number {
  if (points.length < 3) return 0;
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const mPerDegLat = 110_574;
  const mPerDegLon = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.lon * mPerDegLon * (b.lat * mPerDegLat) - b.lon * mPerDegLon * (a.lat * mPerDegLat);
  }
  return Math.abs(sum / 2);
}

/**
 * The zone form's rules, in one place: a name, and a shape that is actually a shape - three corners
 * for a polygon, a radius of at least ten metres for a circle. The message is passed in because the
 * screen's words come from the active language, not from here.
 *
 * The drawn shape's problem is reported on `shape`, the field the map is filling in, so the form has
 * one place to read it from.
 */
export function geofenceDraftSchema(incomplete: string): ZodType<GeofenceDraft, any, any> {
  return z.object({
    name: z.string().trim().min(1, incomplete),
    shape: z.enum(['polygon', 'circle']),
    color: z.string(),
    visible: z.boolean(),
    speedLimitKmh: z.number().nullable(),
    polygon: z.array(z.object({ lat: z.number(), lon: z.number() })),
    center: z.object({ lat: z.number(), lon: z.number() }).nullable(),
    radiusM: z.number().nullable(),
    alertOnEnter: z.boolean(),
    alertOnExit: z.boolean(),
    vehicleIds: z.array(z.string()),
    groupId: z.string().nullable(),
  }).superRefine((draft, ctx) => {
    if (draft.shape === 'polygon' && draft.polygon.length < 3) {
      ctx.addIssue({ code: 'custom', path: ['shape'], message: incomplete });
    }
    if (draft.shape === 'circle' && (draft.radiusM ?? 0) < 10) {
      ctx.addIssue({ code: 'custom', path: ['shape'], message: incomplete });
    }
  });
}

/**
 * The same rule as a yes/no, for a caller that only wants to know whether the save may go ahead - the
 * unit tests among them. The form itself reads the schema; this stays the entry point it always was.
 */
export function canSaveDraft(draft: GeofenceDraft): boolean {
  return geofenceDraftSchema('').safeParse(draft).success;
}

/** The body the form sends: the shape's own fields only, so a circle never carries stale corners. */
export function toFenceBody(draft: {
  name: string; shape: GeofenceShape; color: string; visible: boolean;
  speedLimitKmh: number | null; polygon: GeofencePoint[]; center: GeofencePoint | null; radiusM: number | null;
  alertOnEnter: boolean; alertOnExit: boolean; vehicleIds: string[]; groupId: string | null;
}): Record<string, unknown> {
  const base = {
    name: draft.name.trim(),
    shape: draft.shape,
    color: normalizeColor(draft.color),
    visible: draft.visible,
    speedLimitKmh: draft.speedLimitKmh,
    alertOnEnter: draft.alertOnEnter,
    alertOnExit: draft.alertOnExit,
    vehicleIds: draft.vehicleIds,
    groupId: draft.groupId,
  };
  if (draft.shape === 'polygon') {
    return { ...base, polygon: draft.polygon.map((p) => ({ lat: p.lat, lon: p.lon })), centerLat: null, centerLon: null, radiusM: null };
  }
  return {
    ...base, polygon: null,
    centerLat: draft.center?.lat ?? null, centerLon: draft.center?.lon ?? null, radiusM: draft.radiusM,
  };
}

/** Great-circle distance in metres, so the circle's radius follows the second click. */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371008.8;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** The form's working copy of a zone, before it is sent. */
export interface GeofenceDraft {
  name: string; shape: GeofenceShape; color: string; visible: boolean; speedLimitKmh: number | null;
  polygon: GeofencePoint[]; center: GeofencePoint | null; radiusM: number | null;
  alertOnEnter: boolean; alertOnExit: boolean; vehicleIds: string[]; groupId: string | null;
}

export const EMPTY_DRAFT: GeofenceDraft = {
  name: '', shape: 'polygon', color: DEFAULT_GEOFENCE_COLOR, visible: true, speedLimitKmh: null,
  polygon: [], center: null, radiusM: null, alertOnEnter: true, alertOnExit: true, vehicleIds: [], groupId: null,
};

/** Opens the form on an existing zone with everything the row already holds. */
export function draftFrom(fence: Geofence): GeofenceDraft {
  return {
    name: fence.name, shape: fence.shape, color: normalizeColor(fence.color), visible: fence.visible,
    speedLimitKmh: fence.speedLimitKmh, polygon: fence.polygon ?? [],
    center: fence.centerLat != null && fence.centerLon != null ? { lat: fence.centerLat, lon: fence.centerLon } : null,
    radiusM: fence.radiusM, alertOnEnter: fence.alertOnEnter, alertOnExit: fence.alertOnExit, vehicleIds: fence.vehicleIds,
    groupId: fence.groupId ?? null,
  };
}
