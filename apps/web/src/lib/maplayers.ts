import { z, type ZodType } from 'zod';
import type { Landmark, Road } from './types';

/** The pin glyphs the landmark form offers, the way the platform offers a grid of them. */
export const LANDMARK_ICONS = [
  'pin', 'home', 'fuel', 'park', 'shop', 'work', 'flag', 'star', 'alert', 'truck', 'person', 'camera',
  'wrench', 'phone', 'mail', 'bank', 'hospital', 'school', 'gate', 'water',
  'clock', 'calendar', 'sun', 'moon', 'fire', 'bolt', 'tree', 'box', 'cart', 'users', 'arrow', 'dot',
  'circle', 'square', 'triangle', 'cross', 'anchor', 'road', 'building', 'layers',
] as const;

/** The form shows the grid a page at a time, the way the platform pages its own icons. */
export const ICONS_PER_PAGE = 20;

export interface Point { lat: number; lon: number }

export interface LandmarkDraft {
  name: string;
  description: string;
  icon: string;
  lat: number | null;
  lon: number | null;
  groupId: string | null;
}

export interface RoadDraft {
  name: string;
  color: string;
  points: Point[];
  groupId: string | null;
}

export const EMPTY_LANDMARK: LandmarkDraft = { name: '', description: '', icon: 'pin', lat: null, lon: null, groupId: null };

/** The platform opens a new road on the colour its own form opens on. */
export const EMPTY_ROAD: RoadDraft = { name: '', color: '#1938ff', points: [], groupId: null };

export const landmarkDraft = (l: Landmark): LandmarkDraft => ({
  name: l.name, description: l.description ?? '', icon: l.icon || 'pin', lat: l.lat, lon: l.lon, groupId: l.groupId,
});

export const roadDraft = (r: Road): RoadDraft => ({
  name: r.name, color: r.color || '#1938ff', points: [...(r.points ?? [])], groupId: r.groupId,
});

const pointSchema = z.object({ lat: z.number(), lon: z.number() });

/**
 * A landmark needs its name and a point; a road needs its name and at least two points to be a line.
 * The missing half of the shape is reported on `lat` and on `points`, the fields the map fills in.
 * The message is passed in because the screen's words come from the active language.
 */
export function landmarkSchema(incomplete: string): ZodType<LandmarkDraft, any, any> {
  return z.object({
    name: z.string().trim().min(1),
    description: z.string(),
    icon: z.string(),
    lat: z.number().nullable(),
    lon: z.number().nullable(),
    groupId: z.string().nullable(),
  }).superRefine((draft, ctx) => {
    if (draft.lat == null || draft.lon == null) ctx.addIssue({ code: 'custom', path: ['lat'], message: incomplete });
  });
}

export function roadSchema(incomplete: string): ZodType<RoadDraft, any, any> {
  return z.object({
    name: z.string().trim().min(1),
    color: z.string(),
    points: z.array(pointSchema),
    groupId: z.string().nullable(),
  }).superRefine((draft, ctx) => {
    if (draft.points.length < 2) ctx.addIssue({ code: 'custom', path: ['points'], message: incomplete });
  });
}

/** The two rules as a yes/no, the way the screens asked before they had schemas. */
export const canSaveLandmark = (d: LandmarkDraft) => landmarkSchema('').safeParse(d).success;
export const canSaveRoad = (d: RoadDraft) => roadSchema('').safeParse(d).success;

export const landmarkBody = (d: LandmarkDraft) => ({
  name: d.name.trim(),
  description: d.description.trim() || null,
  icon: d.icon || 'pin',
  lat: d.lat as number,
  lon: d.lon as number,
  groupId: d.groupId,
});

export const roadBody = (d: RoadDraft) => ({
  name: d.name.trim(),
  color: d.color || '#1938ff',
  points: d.points,
  groupId: d.groupId,
});
