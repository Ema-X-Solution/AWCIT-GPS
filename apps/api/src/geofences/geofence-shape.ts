import { BadRequestException } from '@nestjs/common';

export type GeofenceShape = 'polygon' | 'circle';

export interface FencePoint { lat: number; lon: number }

export interface FenceInput {
  shape?: GeofenceShape;
  centerLat?: number | null;
  centerLon?: number | null;
  radiusM?: number | null;
  polygon?: FencePoint[] | null;
}

/** Both shapes must carry what they need: a circle a centre and a radius, a polygon three corners. */
export function assertShape(input: FenceInput): void {
  if ((input.shape ?? 'polygon') === 'circle') {
    if (input.centerLat == null || input.centerLon == null) throw new BadRequestException('centerLat and centerLon are required for a circle');
    if (input.radiusM == null || input.radiusM < 10) throw new BadRequestException('radiusM must be at least 10 metres');
    return;
  }
  const points = input.polygon ?? [];
  if (points.length < 3) throw new BadRequestException('polygon needs at least 3 points');
  for (const p of points) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) {
      throw new BadRequestException('polygon has a point outside the map');
    }
  }
}

/** The row the API returns: the shape fields the row does not own come back as null. */
export function toFenceRow<T extends { shape: string; polygon: unknown; centerLat: number | null; centerLon: number | null; radiusM: number | null }>(
  row: T,
): T & { polygon: FencePoint[] | null } {
  const polygon = row.shape === 'polygon' && Array.isArray(row.polygon) ? (row.polygon as FencePoint[]) : null;
  return { ...row, polygon };
}
