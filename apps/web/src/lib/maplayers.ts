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

/** A landmark needs its name and a point; a road needs its name and at least two points to be a line. */
export const canSaveLandmark = (d: LandmarkDraft) => d.name.trim().length > 0 && d.lat != null && d.lon != null;
export const canSaveRoad = (d: RoadDraft) => d.name.trim().length > 0 && d.points.length >= 2;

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
