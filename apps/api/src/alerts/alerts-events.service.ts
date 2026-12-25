import { Injectable } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { Actor, scopedVehicleIds, vehicleScope } from '../common/vehicle-scope';
import { AlertEventsQuery } from './alert-rules.dto';
import { uuidList } from '../common/validators';

const PAGE_SIZE = 20;

/**
 * The events the alerts screen reads: what fired, where, when and how fast, with the filters the
 * table offers - the vehicles, a date range and a search - and the sort the header asks for. The
 * account's own scope is applied first, so a viewer never reads an event about a vehicle it was not
 * given, whatever the query says.
 */
@Injectable()
export class AlertEventsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: Actor | undefined, query: AlertEventsQuery) {
    const scope = await vehicleScope(this.prisma, actor);
    const vehicles = uuidList(query.vehicles, 'vehicles');
    const vehicleIds = scopedVehicleIds(scope, vehicles);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PAGE_SIZE;
    const from = parseDay(query.from, false);
    const to = parseDay(query.to, true);
    const q = (query.q ?? '').trim();

    const where: Prisma.AlertWhereInput = {
      ...(vehicleIds === null ? {} : { vehicleId: { in: vehicleIds } }),
      ...(from || to ? { occurredAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      // The search reads what a person sees on the row: the rule's name, the message it wrote, and
      // the vehicle it happened to.
      ...(q
        ? {
            OR: [
              { message: { contains: q, mode: 'insensitive' } },
              { rule: { name: { contains: q, mode: 'insensitive' } } },
              { vehicle: { name: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.alert.findMany({
        where,
        include: {
          vehicle: { select: { id: true, name: true, plate: true } },
          rule: { select: { id: true, name: true, color: true, type: true, params: true } },
        },
        orderBy: orderFor(query.sort, query.dir),
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.alert.count({ where }),
    ]);

    return {
      rows: rows.map((a) => ({
        id: a.id,
        type: a.type,
        message: a.message,
        speedKmh: a.speedKmh,
        occurredAt: a.occurredAt,
        lat: a.lat,
        lon: a.lon,
        data: a.data,
        vehicle: a.vehicle,
        rule: a.rule,
      })),
      total,
      page,
      pageSize,
    };
  }

  /**
   * The checkbox selection's delete. Admin only, checked at the controller. It answers with the
   * number of rows that went, and nothing about the ones that did not: an id outside the account's
   * scope is simply not there.
   */
  async removeMany(actor: Actor | undefined, ids: string[]) {
    const scope = await vehicleScope(this.prisma, actor);
    const result = await this.prisma.alert.deleteMany({
      where: { id: { in: ids }, ...(scope === null ? {} : { vehicleId: { in: scope } }) },
    });
    return { deleted: result.count };
  }
}

/** The header's own keys, mapped to the columns behind them. */
function orderFor(sort: string | undefined, dir: string | undefined): Prisma.AlertOrderByWithRelationInput[] {
  const direction: Prisma.SortOrder = dir === 'asc' ? 'asc' : 'desc';
  switch (sort) {
    case 'device': return [{ vehicle: { name: direction } }, { occurredAt: 'desc' }];
    case 'rule': return [{ rule: { name: direction } }, { occurredAt: 'desc' }];
    case 'type': return [{ type: direction }, { occurredAt: 'desc' }];
    case 'message': return [{ message: direction }, { occurredAt: 'desc' }];
    case 'speed': return [{ speedKmh: direction }, { occurredAt: 'desc' }];
    default: return [{ occurredAt: direction }];
  }
}

/**
 * A day from the «التاريخ من» / «التاريخ الى» fields. A bare date means the whole day: the start of
 * it for `from`, the last millisecond of it for `to`, so a range of one day holds that day's events
 * rather than none of them.
 */
function parseDay(value: string | undefined, endOfDay: boolean): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    date.setHours(endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
  }
  return date;
}
