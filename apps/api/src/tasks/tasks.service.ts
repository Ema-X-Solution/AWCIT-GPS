import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { mapPrismaError } from '../common/prisma-errors';
import { ImportTasksDto, SaveTaskDto, SaveTaskGroupDto, TasksQuery } from './tasks.dto';
import {
  cleanOptional, cleanPickup, cleanTime, parseTaskCsv, tasksOrderBy, tasksWhere, toTaskView,
} from './tasks.logic';

const WITH_NAMES = { vehicle: true, group: true } as const;
const NOT_FOUND = 'task not found';

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  /** One page of the table, with the total so a full page can be told from the last one. */
  async list(actor: Actor | undefined, query: TasksQuery) {
    const scope = await vehicleScope(this.prisma, actor);
    // A task on no vehicle belongs to nobody's fleet yet, so only an admin reads it.
    const where: Prisma.TaskWhereInput = scope === null
      ? tasksWhere(query)
      : { AND: [tasksWhere(query), { vehicleId: { in: scope } }] };
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.task.findMany({ where, include: WITH_NAMES, orderBy: tasksOrderBy(query.sort, query.dir), take: limit, skip: offset }),
      this.prisma.task.count({ where }),
    ]);
    return { rows: rows.map(toTaskView), total, limit, offset };
  }

  async getFor(actor: Actor | undefined, id: string) {
    const scope = await vehicleScope(this.prisma, actor);
    const task = await this.get(id);
    if (scope !== null && (!task.vehicleId || !scope.includes(task.vehicleId))) throw new NotFoundException(NOT_FOUND);
    return task;
  }

  async get(id: string) {
    const row = await this.prisma.task.findUnique({ where: { id }, include: WITH_NAMES });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toTaskView(row);
  }

  async create(input: SaveTaskDto) {
    try {
      const created = await this.prisma.task.create({
        data: {
          title: cleanOptional(input.title),
          vehicleId: input.vehicleId ?? null,
          groupId: input.groupId ?? null,
          invoiceNo: cleanOptional(input.invoiceNo),
          priority: input.priority ?? 'normal',
          kind: input.kind ?? 'pickup_delivery',
          pickupAddress: cleanPickup(input.pickupAddress),
          pickupAt: cleanTime(input.pickupAt),
          pickupLat: input.pickupLat ?? null,
          pickupLon: input.pickupLon ?? null,
          autoStatus: input.autoStatus ?? false,
          deliveryAddress: cleanOptional(input.deliveryAddress),
          deliveryAt: cleanTime(input.deliveryAt),
          comment: cleanOptional(input.comment),
          // A new task is «مهمة جديدة»: the form's status control belongs to the edit screen only.
          status: 'new',
        },
      });
      return this.get(created.id);
    } catch (error) {
      if (error instanceof Error && error.message === 'عنوان الاستلام مطلوب') throw new BadRequestException(error.message);
      throw mapPrismaError(error);
    }
  }

  /** The form sends the whole task, so an edit replaces every field it carries. */
  async update(id: string, input: SaveTaskDto) {
    await this.get(id);
    try {
      await this.prisma.task.update({
        where: { id },
        data: {
          title: cleanOptional(input.title),
          vehicleId: input.vehicleId ?? null,
          groupId: input.groupId ?? null,
          invoiceNo: cleanOptional(input.invoiceNo),
          priority: input.priority ?? 'normal',
          kind: input.kind ?? 'pickup_delivery',
          pickupAddress: cleanPickup(input.pickupAddress),
          pickupAt: cleanTime(input.pickupAt),
          pickupLat: input.pickupLat ?? null,
          pickupLon: input.pickupLon ?? null,
          autoStatus: input.autoStatus ?? false,
          deliveryAddress: cleanOptional(input.deliveryAddress),
          deliveryAt: cleanTime(input.deliveryAt),
          comment: cleanOptional(input.comment),
          ...(input.status ? { status: input.status } : {}),
        },
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'عنوان الاستلام مطلوب') throw new BadRequestException(error.message);
      throw mapPrismaError(error, { notFound: NOT_FOUND });
    }
    return this.get(id);
  }

  async setStatus(id: string, status: SaveTaskDto['status']): Promise<void> {
    try {
      await this.prisma.task.update({ where: { id }, data: { status } });
    } catch (error) {
      throw mapPrismaError(error, { notFound: NOT_FOUND });
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await this.prisma.task.delete({ where: { id } });
    } catch (error) {
      throw mapPrismaError(error, { notFound: NOT_FOUND });
    }
  }

  /**
   * The import: one row per task, the car and the group matched by name (a group the file names is
   * created when it does not exist yet, which is what makes an export re-importable). A row without
   * a pickup address is refused and reported with its line, and the rest of the file still lands.
   */
  async import(input: ImportTasksDto) {
    const parsed = parseTaskCsv(input.csv, input.hasHeader ?? true);
    const errors = [...parsed.errors];
    let created = 0;
    const vehicles = await this.prisma.vehicle.findMany({ select: { id: true, name: true } });
    const byName = new Map(vehicles.map((v) => [v.name.trim().toLowerCase(), v.id]));
    const groups = await this.prisma.taskGroup.findMany({ select: { id: true, name: true } });
    const groupByName = new Map(groups.map((g) => [g.name.trim().toLowerCase(), g.id]));

    for (const row of parsed.rows) {
      const vehicleId = row.vehicleName ? byName.get(row.vehicleName.toLowerCase()) ?? null : null;
      if (row.vehicleName && !vehicleId) errors.push({ line: 0, message: `جهاز غير موجود: ${row.vehicleName}` });
      let groupId: string | null = null;
      if (row.groupName) {
        const key = row.groupName.toLowerCase();
        groupId = groupByName.get(key) ?? null;
        if (!groupId) {
          const group = await this.prisma.taskGroup.create({ data: { name: row.groupName } });
          groupByName.set(key, group.id);
          groupId = group.id;
        }
      }
      await this.prisma.task.create({
        data: {
          title: row.title,
          vehicleId,
          groupId,
          invoiceNo: row.invoiceNo,
          priority: row.priority,
          pickupAddress: row.pickupAddress,
          pickupAt: row.pickupAt,
          deliveryAddress: row.deliveryAddress,
          deliveryAt: row.deliveryAt,
          comment: row.comment,
          status: row.status,
        },
      });
      created += 1;
    }
    return { created, skipped: parsed.rows.length - created, errors };
  }

  /** The groups tab: each group with the number of tasks filed under it. */
  async listGroups(actor: Actor | undefined) {
    const scope = await vehicleScope(this.prisma, actor);
    const mine = scope === null ? undefined : { vehicleId: { in: scope } };
    const groups = await this.prisma.taskGroup.findMany({
      ...(mine ? { where: { tasks: { some: mine } } } : {}),
      orderBy: [{ name: 'asc' }],
      include: { _count: { select: { tasks: mine ? { where: mine } : true } } },
    });
    return groups.map((g) => ({ id: g.id, name: g.name, taskCount: g._count.tasks, createdAt: g.createdAt, updatedAt: g.updatedAt }));
  }

  async createGroup(input: SaveTaskGroupDto) {
    const name = input.name.trim();
    if (!name) throw new BadRequestException('العنوان مطلوب');
    const group = await this.prisma.taskGroup.create({ data: { name } });
    return { id: group.id, name: group.name, taskCount: 0, createdAt: group.createdAt, updatedAt: group.updatedAt };
  }

  async updateGroup(id: string, input: SaveTaskGroupDto) {
    const name = input.name.trim();
    if (!name) throw new BadRequestException('العنوان مطلوب');
    try {
      const group = await this.prisma.taskGroup.update({ where: { id }, data: { name } });
      return { id: group.id, name: group.name, createdAt: group.createdAt, updatedAt: group.updatedAt };
    } catch (error) {
      throw mapPrismaError(error, { notFound: 'task group not found' });
    }
  }

  /** Deleting a group leaves its tasks in place, unfiled. */
  async removeGroup(id: string): Promise<void> {
    try {
      await this.prisma.taskGroup.delete({ where: { id } });
    } catch (error) {
      throw mapPrismaError(error, { notFound: 'task group not found' });
    }
  }
}

export type { Prisma };
