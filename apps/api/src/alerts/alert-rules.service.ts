import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import {
  ALERT_RULE_TYPES, checkRuleParams, cleanRuleParams,
  type AlertRuleType, type RuleListSource, type RuleSchedule,
} from '@awcit/core';
import { PrismaService } from '../common/prisma.service';
import { Actor, scopedVehicleIds, vehicleScope } from '../common/vehicle-scope';
import { mapPrismaError } from '../common/prisma-errors';
import { AlertRuleDto, RuleListQuery, UpdateAlertRuleDto } from './alert-rules.dto';
import { uuidList } from '../common/validators';

const UNKNOWN_ZONE = 'الحدود الجغرافية غير موجودة';
const UNKNOWN_DEVICE = 'الجهاز غير موجود';
const UNKNOWN_DRIVER = 'السائق غير موجود';

/**
 * What a save says when a type needs a list the account has not filled yet. The platform refuses the
 * same way, with the field empty: a rule that watches no zone cannot fire, so storing it would only
 * look like it works.
 */
const MISSING_LIST: Record<RuleListSource, string> = {
  zones: 'لا توجد حدود جغرافية: أضف حدودًا جغرافية أولًا',
  drivers: 'لا يوجد سائقون: أضف سائقًا أولًا',
  poi: 'لا توجد معالم مهمة: أضف معلمًا أولًا',
};

/** The weekly grid as stored, from whatever the form sent. A grid that cannot be read is refused. */
export function normalizeSchedule(value: unknown): RuleSchedule | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') throw new BadRequestException('جدول غير صالح');
  const raw = value as { enabled?: unknown; days?: unknown };
  const days = Array.isArray(raw.days) ? raw.days : [];
  const grid = Array.from({ length: 7 }, (_, d) =>
    Array.from({ length: 8 }, (_, s) => {
      const row = days[d];
      return Array.isArray(row) ? row[s] === true : false;
    }),
  );
  return { enabled: raw.enabled === true, days: grid };
}

/**
 * The rules the alerts screen writes. One row per rule, with the vehicles and zones it watches kept
 * in their own tables: a rule with no vehicle watches the whole fleet, which is what the platform's
 * empty device list means, so the join table says "these and no others" and never "none".
 */
@Injectable()
export class AlertRulesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * An account that is not an admin reads the rules that watch its own vehicles, and the fleet-wide
   * ones that raise its alerts. Where a rule sends its notices is the operator's business, so the
   * addresses, the webhook and the command are not part of that answer.
   */
  async list(actor: Actor | undefined, query: RuleListQuery) {
    const scope = await vehicleScope(this.prisma, actor);
    const vehicles = uuidList(query.vehicles, 'vehicles');
    const rows = await this.prisma.alertRule.findMany({
      where: {
        ...(query.type ? { type: query.type as AlertRuleType } : {}),
        ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
        // «مع الأجهزة» on the rules list: a rule that watches one of the chosen vehicles.
        ...(vehicles.length ? { devices: { some: { vehicleId: { in: scopedVehicleIds(scope, vehicles) ?? [] } } } } : {}),
        ...(scope === null ? {} : { OR: [{ devices: { none: {} } }, { devices: { some: { vehicleId: { in: scope } } } }] }),
      },
      include: {
        devices: { ...(scope === null ? {} : { where: { vehicleId: { in: scope } } }), select: { vehicleId: true } },
        zones: {
          ...(scope === null ? {} : { where: { geofence: { vehicles: { some: { vehicleId: { in: scope } } } } } }),
          select: { geofenceId: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
    return rows.map(({ devices, zones, ...rule }) => ({
      ...rule,
      ...(scope === null ? {} : { emails: null, webhookUrl: null, webhookTitle: null, shareEmails: null, commandType: null }),
      deviceIds: devices.map((d) => d.vehicleId),
      zoneIds: zones.map((z) => z.geofenceId),
    }));
  }

  async create(dto: AlertRuleDto) {
    const params = this.assertParams(dto.type, dto.params);
    const schedule = normalizeSchedule(dto.schedule);
    const { deviceIds = [], zoneIds = [], params: _p, schedule: _s, ...rest } = dto;
    await this.assertReferences(deviceIds, zoneIds, dto.type, params);
    try {
      const row = await this.prisma.alertRule.create({
        data: {
          ...rest,
          params: params as Prisma.InputJsonValue,
          scheduleEnabled: schedule?.enabled ?? false,
          schedule: schedule ? (schedule as unknown as Prisma.InputJsonValue) : undefined,
          devices: { create: deviceIds.map((vehicleId) => ({ vehicleId })) },
          zones: { create: zoneIds.map((geofenceId) => ({ geofenceId })) },
        },
        include: { devices: { select: { vehicleId: true } }, zones: { select: { geofenceId: true } } },
      });
      return this.shape(row);
    } catch (error) {
      throw mapPrismaError(error, { foreignKey: UNKNOWN_ZONE });
    }
  }

  async update(id: string, dto: UpdateAlertRuleDto) {
    const current = await this.prisma.alertRule.findUniqueOrThrow({ where: { id } });
    const type = (dto.type ?? current.type) as AlertRuleType;
    // The parameters are checked against the type the rule will have after this save, not the one it
    // had before: changing the type without sending new parameters is refused, which is the honest
    // answer, because another type's fields mean nothing here.
    const params = dto.params !== undefined || dto.type !== undefined
      ? this.assertParams(type, dto.params ?? (dto.type ? {} : (current.params as Record<string, unknown>)))
      : (current.params as Prisma.InputJsonValue);
    const schedule = dto.schedule !== undefined ? normalizeSchedule(dto.schedule) : undefined;
    const { deviceIds, zoneIds, params: _p, schedule: _s, ...rest } = dto;
    if (deviceIds || zoneIds) {
      await this.assertReferences(deviceIds ?? [], zoneIds ?? [], type, (params ?? {}) as Record<string, unknown>);
    }
    try {
      const row = await this.prisma.alertRule.update({
        where: { id },
        data: {
          ...rest,
          type,
          ...(dto.params !== undefined || dto.type !== undefined ? { params: params as Prisma.InputJsonValue } : {}),
          ...(schedule !== undefined
            ? { scheduleEnabled: schedule?.enabled ?? false, schedule: schedule ? (schedule as unknown as Prisma.InputJsonValue) : Prisma.DbNull }
            : {}),
          ...(deviceIds ? { devices: { deleteMany: {}, create: deviceIds.map((vehicleId) => ({ vehicleId })) } } : {}),
          ...(zoneIds ? { zones: { deleteMany: {}, create: zoneIds.map((geofenceId) => ({ geofenceId })) } } : {}),
        },
        include: { devices: { select: { vehicleId: true } }, zones: { select: { geofenceId: true } } },
      });
      return this.shape(row);
    } catch (error) {
      throw mapPrismaError(error, { foreignKey: UNKNOWN_ZONE });
    }
  }

  async setEnabled(id: string, enabled: boolean) {
    const row = await this.prisma.alertRule.update({ where: { id }, data: { enabled }, select: { id: true, enabled: true } });
    return row;
  }

  async remove(id: string) {
    // The rule's alerts keep their history: alerts.rule_id is ON DELETE SET NULL, so an event that
    // already happened still reads with its type and its message after the rule is gone.
    await this.prisma.alertRule.delete({ where: { id } });
  }

  /** A parameter set that does not fit its type is refused, naming the fields, so the form marks them. */
  private assertParams(type: AlertRuleType, params: Record<string, unknown> | undefined): Record<string, unknown> {
    if (!ALERT_RULE_TYPES[type]) throw new BadRequestException('نوع التنبيه غير معروف');
    const check = checkRuleParams(type, params as Record<string, never>);
    if (!check.ok) {
      const fields = ALERT_RULE_TYPES[type].fields;
      const named = check.invalid.map((key) => {
        const source = fields.find((field) => field.key === key)?.source;
        return source ? MISSING_LIST[source] : key;
      });
      throw new BadRequestException(named.join('، '));
    }
    return cleanRuleParams(type, params as Record<string, never>) as Record<string, unknown>;
  }

  /**
   * The ids a rule points at have to exist. A driver list is checked only for the types that carry
   * one; the zone list only for the geofence types, so a stray id from a type the operator switched
   * away from cannot fail an otherwise valid save.
   */
  private async assertReferences(deviceIds: string[], zoneIds: string[], type: AlertRuleType, params: Record<string, unknown>) {
    if (deviceIds.length) {
      const found = await this.prisma.vehicle.count({ where: { id: { in: deviceIds } } });
      if (found !== deviceIds.length) throw new NotFoundException(UNKNOWN_DEVICE);
    }
    const fields = ALERT_RULE_TYPES[type].fields;
    const zoneField = fields.find((f) => f.source === 'zones');
    const driverField = fields.find((f) => f.source === 'drivers');
    const wantedZones = [...zoneIds, ...(zoneField ? (params[zoneField.key] as string[] | undefined) ?? [] : [])];
    if (wantedZones.length) {
      const found = await this.prisma.geofence.count({ where: { id: { in: [...new Set(wantedZones)] } } });
      if (found !== new Set(wantedZones).size) throw new NotFoundException(UNKNOWN_ZONE);
    }
    if (driverField) {
      const ids = (params[driverField.key] as string[] | undefined) ?? [];
      if (ids.length) {
        const found = await this.prisma.driver.count({ where: { id: { in: ids } } });
        if (found !== new Set(ids).size) throw new NotFoundException(UNKNOWN_DRIVER);
      }
    }
  }

  private shape<T extends { devices: { vehicleId: string }[]; zones: { geofenceId: string }[] }>(row: T) {
    const { devices, zones, ...rule } = row;
    return { ...rule, deviceIds: devices.map((d) => d.vehicleId), zoneIds: zones.map((z) => z.geofenceId) };
  }
}
