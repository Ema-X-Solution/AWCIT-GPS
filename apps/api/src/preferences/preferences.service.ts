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

/** Every widget the map lists, in the reference's own order, and the four it opens with. */
export const WIDGET_KEYS = [
  'vehicle', 'sensors', 'maintenance', 'streetview', 'location', 'cameras', 'image',
  'fuel', 'gprs', 'recentEvents', 'driver', 'dailyStats', 'dashCam',
] as const;
export const DEFAULT_WIDGETS = ['vehicle', 'sensors', 'maintenance', 'cameras'];

export interface WidgetsPrefs {
  enabled: boolean;
  isDefault: boolean;
  picked: string[];
  order: string[];
}

/** A saved value from an older build cannot break the strip: anything unknown falls back. */
export function normalizeWidgets(raw: Record<string, unknown>): WidgetsPrefs {
  const known = (list: unknown): string[] => (Array.isArray(list)
    ? list.filter((k): k is string => typeof k === 'string' && (WIDGET_KEYS as readonly string[]).includes(k))
    : []);
  const order = [...new Set(known(raw.order))];
  const picked = [...new Set(known(raw.picked))];
  return {
    enabled: raw.enabled !== false,
    isDefault: raw.isDefault !== false,
    picked: picked.length ? picked : [...DEFAULT_WIDGETS],
    order: order.length ? order : [...WIDGET_KEYS],
  };
}

@Injectable()
export class PreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async getVehiclesTable(userId: string): Promise<VehiclesTablePrefs> {
    const row = await this.prisma.userPreference.findUnique({ where: { userId } });
    return normalizePrefs((row?.vehiclesTable ?? {}) as Record<string, unknown>);
  }

  async getWidgets(userId: string): Promise<WidgetsPrefs> {
    const row = await this.prisma.userPreference.findUnique({ where: { userId } });
    return normalizeWidgets((row?.widgets ?? {}) as Record<string, unknown>);
  }

  async setWidgets(userId: string, input: Record<string, unknown>): Promise<WidgetsPrefs> {
    const value = normalizeWidgets(input);
    await this.prisma.userPreference.upsert({
      where: { userId },
      create: { userId, widgets: value as unknown as Prisma.InputJsonValue },
      update: { widgets: value as unknown as Prisma.InputJsonValue },
    });
    return value;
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

  async getAlertsTable(userId: string): Promise<AlertsTablePrefs> {
    const row = await this.prisma.userPreference.findUnique({ where: { userId } });
    return normalizeAlertsTable((row?.alertsTable ?? {}) as Record<string, unknown>);
  }

  async setAlertsTable(userId: string, input: Record<string, unknown>): Promise<AlertsTablePrefs> {
    const value = normalizeAlertsTable(input);
    await this.prisma.userPreference.upsert({
      where: { userId },
      create: { userId, alertsTable: value as unknown as Prisma.InputJsonValue },
      update: { alertsTable: value as unknown as Prisma.InputJsonValue },
    });
    return value;
  }
}

/** The events table's columns, in the platform's own order, and the six it opens with. */
export const ALERT_COLUMNS = ['time', 'device', 'alert', 'type', 'message', 'speed'] as const;

export interface AlertsTablePrefs {
  columns: string[];
  sort: string;
  dir: 'asc' | 'desc';
  pageSize: number;
}

export const DEFAULT_ALERT_PREFS: AlertsTablePrefs = {
  columns: [...ALERT_COLUMNS], sort: 'time', dir: 'desc', pageSize: 20,
};

/**
 * The same rule as the vehicles table: an unknown column, sort or size falls back to the default
 * instead of rejecting the save, so a value written by an older build cannot break the screen.
 */
export function normalizeAlertsTable(raw: Record<string, unknown>): AlertsTablePrefs {
  const known = (key: unknown): key is string => typeof key === 'string' && (ALERT_COLUMNS as readonly string[]).includes(key);
  const columns = Array.isArray(raw.columns) ? raw.columns.filter(known) : [];
  const pageSize = Number(raw.pageSize);
  return {
    columns: columns.length ? [...new Set(columns)] : [...ALERT_COLUMNS],
    sort: known(raw.sort) ? raw.sort : 'time',
    dir: raw.dir === 'asc' ? 'asc' : 'desc',
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_ALERT_PREFS.pageSize,
  };
}
