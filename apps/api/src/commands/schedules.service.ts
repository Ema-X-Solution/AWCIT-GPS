import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { Prisma } from '@awcit/db';
import { APP_TIME_ZONE } from '@awcit/core';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { CreateScheduleDto, SchedulesQuery } from './commands.dto';
import { CommandsService } from './commands.service';
import { legacyPlanFor, nextDue, nextRunFor, repeats, SchedulePlan } from './schedule.logic';

/** One row of «الجدول», as the screen draws it. */
export interface ScheduleView {
  id: string;
  kind: string;
  text: string | null;
  side: string | null;
  channel: string;
  queueWhenOffline: boolean;
  runAt: Date;
  recurrence: string;
  plan: unknown;
  timezone: string | null;
  status: string;
  lastRunAt: Date | null;
  lastError: string | null;
  deviceCount: number;
  createdByEmail: string | null;
  createdAt: Date;
}

/** How often the runner looks for a due schedule. */
const TICK_MS = 30_000;

/**
 * How long a claimed row may stay `running`. Well past the slowest honest run, so a row this old was
 * claimed by a process that died before it could close it.
 */
const STALE_RUN_MS = 30 * 60_000;

/**
 * «إضافة الجدول الزمني»: a command saved with a time, sent by the api when that time comes.
 *
 * The runner is here rather than in a cron container because a schedule is a command, and the code that
 * sends a command is the code that must send this one - the queue, the statuses and the gateway call are
 * already right, and a second path to Traccar is a second place for them to go wrong.
 *
 * Two api instances run this. The claim is the lock: only a row that is still `pending` can be moved to
 * `running`, and the update is atomic, so the second instance finds nothing to claim and moves on.
 */
@Injectable()
export class SchedulesService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(SchedulesService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private boot: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly commands: CommandsService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    // The first pass does not wait half a minute: a restart should not delay a due schedule. Kept so
    // the shutdown below can cancel it - a pass that fires after the module is gone reaches a Prisma
    // client that has already been torn down, which is what failed the test run on 2026-12-23.
    this.boot = setTimeout(() => void this.tick(), 5_000);
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.boot) clearTimeout(this.boot);
    this.timer = null;
    this.boot = null;
  }

  /** One pass over the due schedules. Never throws: a failure here is logged and the next pass retries. */
  async tick(): Promise<void> {
    if (this.stopped || this.busy) return;
    this.busy = true;
    try {
      await this.releaseStale();
      const due = await this.prisma.scheduledCommand.findMany({
        where: { status: 'pending', runAt: { lte: new Date() } },
        orderBy: { runAt: 'asc' },
        take: 20,
        include: { devices: { select: { deviceId: true } } },
      });
      for (const row of due) {
        // The claim: an update that only succeeds while the row is still pending.
        const claimed = await this.prisma.scheduledCommand.updateMany({
          where: { id: row.id, status: 'pending' },
          data: { status: 'running' },
        });
        if (claimed.count === 0) continue;
        await this.runOne(row);
      }
    } catch (error) {
      this.log.warn(`schedule pass failed: ${(error as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /**
   * Closes the rows a dead process left in `running`. The command is never sent again: it may already
   * have reached the device. A one-off is marked failed with the reason, a repeating one waits for its
   * next time.
   */
  private async releaseStale(): Promise<void> {
    const cutoff = new Date(Date.now() - STALE_RUN_MS);
    const stale = await this.prisma.scheduledCommand.findMany({ where: { status: 'running', updatedAt: { lt: cutoff } }, take: 20 });
    for (const row of stale) {
      const next = nextDue({ recurrence: row.recurrence, plan: row.plan as SchedulePlan | null, timezone: row.timezone, runAt: row.runAt });
      // A pre-plan row gets its recovered plan written down now, so its anchor (the 31st, the
      // weekday) survives the clamped instant it is about to be rescheduled to.
      const recovered = row.plan ? null : legacyPlanFor({ recurrence: row.recurrence, timezone: row.timezone, runAt: row.runAt });
      const lastError = 'توقف التنفيذ قبل اكتماله، ولا يُعرف إن وصل الأمر للجهاز';
      await this.prisma.scheduledCommand.updateMany({
        where: { id: row.id, status: 'running', updatedAt: { lt: cutoff } },
        data: next ? { status: 'pending', runAt: next, lastError, ...(recovered ? { plan: recovered as never, timezone: row.timezone ?? APP_TIME_ZONE } : {}) } : { status: 'failed', lastError },
      });
      this.log.warn(`schedule ${row.id} was left running by a process that stopped; closed`);
    }
  }

  private async runOne(row: {
    id: string; kind: string; text: string | null; side: string | null; queueWhenOffline: boolean;
    runAt: Date; recurrence: string; plan: unknown; timezone: string | null; devices: Array<{ deviceId: string }>;
  }): Promise<void> {
    const deviceIds = row.devices.map((d) => d.deviceId);
    let failed = 0;
    let sent = 0;
    // The first device's own refusal, kept on the row: «فشل بعض الأجهزة» tells an operator nothing they
    // can act on, and the gateway's answer is usually the whole story.
    const reasons: string[] = [];
    try {
      if (deviceIds.length === 0) throw new Error('لا يوجد جهاز على هذا الجدول');
      const answer = await this.commands.send(
        {
          deviceIds,
          kind: row.kind as 'custom' | 'photo',
          text: row.text ?? undefined,
          side: (row.side ?? undefined) as 'front' | 'both' | undefined,
          queueWhenOffline: row.queueWhenOffline,
        },
        {} as Actor,
      );
      for (const result of answer.rows) {
        if (result.status === 'failed') {
          failed++;
          if (result.traccarResponse && reasons.length === 0) reasons.push(result.traccarResponse);
        } else sent++;
      }
    } catch (error) {
      failed = deviceIds.length;
      reasons.push((error as Error).message);
    }

    // What the row carries after this run: nothing when every device took it, otherwise the count and
    // the reason the gateway gave.
    const lastError = failed > 0
      ? `${failed} من ${deviceIds.length}: ${(reasons[0] ?? 'لم يقبل الأمر').slice(0, 240)}`
      : null;
    // A repeating schedule asks its own rule when it is next due, in the zone it was written in. A
    // row saved before plans existed has its plan recovered from its stored instant and persisted
    // below, so missed occurrences are skipped (no catch-up burst) and the monthly anchor holds.
    const next = nextDue({ recurrence: row.recurrence, plan: row.plan as SchedulePlan | null, timezone: row.timezone, runAt: row.runAt });
    const recovered = row.plan ? null : legacyPlanFor({ recurrence: row.recurrence, timezone: row.timezone, runAt: row.runAt });
    // A one-off is finished either way; a repeating one goes back to pending at its next time, and keeps
    // a failure on the row so the operator sees it without the schedule stopping.
    await this.prisma.scheduledCommand.update({
      where: { id: row.id },
      data: next
        ? { status: 'pending', runAt: next, lastRunAt: new Date(), lastError, ...(recovered ? { plan: recovered as never, timezone: row.timezone ?? APP_TIME_ZONE } : {}) }
        : { status: sent > 0 ? 'sent' : 'failed', lastRunAt: new Date(), lastError },
    }).catch((error: Error) => this.log.warn(`schedule ${row.id} could not be closed: ${error.message}`));
    if (failed > 0) this.log.warn(`schedule ${row.id}: ${failed} device(s) did not take the command`);
  }

  /** POST /commands/schedules: the command is resolved and frozen here, exactly as it will be sent. */
  async create(dto: CreateScheduleDto, actor: Actor) {
    const email = actor?.sub
      ? (await this.prisma.user.findUnique({ where: { id: actor.sub }, select: { email: true } }))?.email ?? null
      : null;
    // «الوقت بالضبط» carries its own instant; every other rule carries a time block, and the first due
    // time is the first occurrence of that block after now, in the operator's zone.
    // The plan is wall-clock time on the operator's clock, and the operator's clock is Riyadh.
    const timezone = dto.timezone ?? APP_TIME_ZONE;
    const plan = planOf(dto);
    let runAt: Date;
    if (dto.recurrence === 'exact' || (dto.recurrence as string) === 'once') {
      runAt = new Date(dto.runAt ?? '');
      if (Number.isNaN(runAt.getTime())) throw new NotFoundException('وقت الجدول غير صالح');
    } else {
      const first = nextRunFor({ recurrence: dto.recurrence, plan, timezone }, new Date());
      if (!first) throw new NotFoundException('وقت الجدول غير صالح');
      runAt = first;
    }
    const row = await this.prisma.scheduledCommand.create({
      data: {
        kind: dto.kind,
        text: dto.kind === 'custom' ? (dto.text ?? '').trim() : null,
        side: dto.kind === 'photo' ? (dto.side ?? null) : null,
        queueWhenOffline: dto.queueWhenOffline !== false,
        runAt,
        recurrence: dto.recurrence,
        // Only a repeating rule has a plan. Left out entirely for «الوقت بالضبط», because a JSON column
        // reads a plain null as "JSON null" and Prisma wants DbNull spelled out for an absent value.
        ...(plan ? { plan: plan as never } : {}),
        timezone,
        status: 'pending',
        createdById: actor?.sub ?? null,
        createdByEmail: email,
        devices: { create: dto.deviceIds.map((deviceId) => ({ deviceId })) },
      },
      include: { _count: { select: { devices: true } } },
    });
    return { row: toView(row) };
  }

  /** An account that is not an admin reads the schedules whose every device is on its own vehicles. */
  async list(actor: Actor | undefined, query: SchedulesQuery) {
    const scope = await vehicleScope(this.prisma, actor);
    const where: Prisma.ScheduledCommandWhereInput = {
      status: { not: 'cancelled' },
      ...(scope === null ? {} : {
        devices: { some: {}, every: { device: { vehicleId: { in: scope } } } },
      }),
    };
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.scheduledCommand.findMany({
        where,
        orderBy: [{ runAt: 'asc' }],
        take: limit,
        skip: offset,
        include: { _count: { select: { devices: true } } },
      }),
      this.prisma.scheduledCommand.count({ where }),
    ]);
    return { rows: rows.map((row) => (scope === null ? toView(row) : { ...toView(row), createdByEmail: null })), total, limit, offset };
  }

  /** DELETE /commands/schedules/:id: cancelling keeps the row, so the log still says it existed. */
  async cancel(id: string) {
    const updated = await this.prisma.scheduledCommand.updateMany({
      where: { id, status: { in: ['pending', 'failed', 'sent'] } },
      data: { status: 'cancelled' },
    });
    if (updated.count === 0) throw new NotFoundException('الجدول غير موجود');
    return { id, status: 'cancelled' };
  }
}

type RowWithCount = {
  id: string; kind: string; text: string | null; side: string | null; channel: string; queueWhenOffline: boolean;
  runAt: Date; recurrence: string; plan: unknown; timezone: string | null; status: string;
  lastRunAt: Date | null; lastError: string | null;
  createdByEmail: string | null; createdAt: Date; _count: { devices: number };
};

function toView(row: RowWithCount): ScheduleView {
  return {
    id: row.id,
    kind: row.kind,
    text: row.text,
    side: row.side,
    channel: row.channel,
    queueWhenOffline: row.queueWhenOffline,
    runAt: row.runAt,
    recurrence: row.recurrence,
    plan: row.plan,
    timezone: row.timezone,
    status: row.status,
    lastRunAt: row.lastRunAt,
    lastError: row.lastError,
    deviceCount: row._count.devices,
    createdByEmail: row.createdByEmail,
    createdAt: row.createdAt,
  };
}

/** The time block a create request carries, checked against the rule it belongs to. */
function planOf(dto: CreateScheduleDto): SchedulePlan | null {
  switch (dto.recurrence) {
    case 'hourly':
      if (!Number.isInteger(dto.minute) || dto.minute! < 1 || dto.minute! > 59) {
        throw new NotFoundException('دقيقة الجدول لازم تكون من 1 إلى 59');
      }
      return { minute: dto.minute };
    case 'daily':
      if (!dto.time) throw new NotFoundException('وقت الجدول غير صالح');
      return { time: dto.time };
    case 'weekly': {
      const days = (dto.days ?? []).filter((d) => Number.isInteger(d.day) && d.day >= 0 && d.day <= 6 && !!d.time);
      if (days.length === 0) throw new NotFoundException('اختر يومًا واحدًا على الأقل');
      return { days };
    }
    case 'monthly':
      if (!dto.time) throw new NotFoundException('وقت الجدول غير صالح');
      if (!Number.isInteger(dto.day) || dto.day! < 1 || dto.day! > 31) throw new NotFoundException('يوم الشهر غير صالح');
      return { day: dto.day, time: dto.time };
    default:
      return null;
  }
}

/** True when the schedule repeats - exported for the tests and for the screen's wording. */
export { repeats };
