import { Injectable } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { COLUMN_KEYS } from '../vehicles/vehicles.csv';
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, TABLE_SORTS } from '../vehicles/vehicles.query';

export interface VehiclesTablePrefs {
  columns: string[];
  sort: string;
  dir: 'asc' | 'desc';
  pageSize: number;
}

/** Columns the table opens with, until the user saves their own. */
export const DEFAULT_COLUMNS = ['name', 'imei', 'online', 'lastSeen', 'simExpires'];

/** Anything unrecognised falls back to the default, so a stale saved value cannot break the page. */
export function normalizePrefs(raw: Record<string, unknown>): VehiclesTablePrefs {
  const columns = Array.isArray(raw.columns)
    ? raw.columns.filter((c): c is string => typeof c === 'string' && COLUMN_KEYS.includes(c))
    : [];
  const pageSize = Number(raw.pageSize);
  return {
    columns: columns.length ? [...new Set(columns)] : DEFAULT_COLUMNS,
    sort: typeof raw.sort === 'string' && (TABLE_SORTS as readonly string[]).includes(raw.sort) ? raw.sort : 'name',
    dir: raw.dir === 'desc' ? 'desc' : 'asc',
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_PAGE_SIZE,
  };
}

@Injectable()
export class PreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async getVehiclesTable(userId: string): Promise<VehiclesTablePrefs> {
    const row = await this.prisma.userPreference.findUnique({ where: { userId } });
    return normalizePrefs((row?.vehiclesTable ?? {}) as Record<string, unknown>);
  }

  async setVehiclesTable(userId: string, input: Record<string, unknown>): Promise<VehiclesTablePrefs> {
    const value = normalizePrefs(input);
    await this.prisma.userPreference.upsert({
      where: { userId },
      create: { userId, vehiclesTable: value as unknown as Prisma.InputJsonValue },
      update: { vehiclesTable: value as unknown as Prisma.InputJsonValue },
    });
    return value;
  }
}
