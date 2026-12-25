import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { CommandsQuery, SendCommandDto } from './commands.dto';
import {
  AWAITING_ANSWER, NO_TRACCAR_DEVICE, describeAnswer, orderByFor, payloadFor, queuedIdFromAnswer, replyWindowStart,
  statusFromAnswer, traccarCommandBody,
} from './commands.logic';
import { TraccarCommandClient } from './traccar-command.client';

/** One row of the log, as the screen draws it. */
export interface CommandView {
  id: string;
  deviceId: string;
  imei: string;
  vehicleName: string | null;
  kind: string;
  payload: string;
  channel: string;
  status: string;
  attempts: number;
  traccarResponse: string | null;
  createdByEmail: string | null;
  createdAt: Date;
  /** What the device answered, once an answer was matched to this command. */
  replyText: string | null;
  replyAt: Date | null;
}

const WITH_DEVICE = { device: { include: { vehicle: { select: { name: true } } } } } as const;

type RowWithDevice = {
  id: string; deviceId: string; kind: string; payload: string; channel: string; status: string;
  attempts: number; traccarResponse: string | null; createdByEmail: string | null; createdAt: Date;
  replyText: string | null; replyAt: Date | null;
  device: { imei: string; vehicle: { name: string } | null };
};

function toView(row: RowWithDevice): CommandView {
  return {
    id: row.id,
    deviceId: row.deviceId,
    imei: row.device.imei,
    vehicleName: row.device.vehicle?.name ?? null,
    kind: row.kind,
    payload: row.payload,
    channel: row.channel,
    status: row.status,
    attempts: row.attempts,
    traccarResponse: row.traccarResponse,
    createdByEmail: row.createdByEmail,
    createdAt: row.createdAt,
    replyText: row.replyText,
    replyAt: row.replyAt,
  };
}

/**
 * Sending a command, and the log of the ones already sent.
 *
 * The rule the whole feature turns on: a device that is not connected does not make the command fail.
 * Traccar already holds commands for absent devices and sends them on the device's next connection, so
 * the screen uses that queue instead of building a scheduler of its own. What this service adds is the
 * record: one row per device per send, written before the call and completed after it, so a gateway that
 * never answers still leaves an honest line in the log.
 */
@Injectable()
export class CommandsService {
  private readonly log = new Logger(CommandsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly traccar: TraccarCommandClient,
  ) {}

  /**
   * One send, for every device the modal picked.
   *
   * A device that cannot take the command does not stop the others: each is its own row with its own
   * answer, which is what the operator needs to see - «three sent, one queued, one not linked» is a
   * result, and refusing the whole batch would hide it.
   */
  async send(input: SendCommandDto, actor: Actor) {
    const payload = payloadFor(input.kind, { text: input.text, side: input.side });
    const queueWhenOffline = input.queueWhenOffline !== false;
    const devices = await this.prisma.device.findMany({
      where: { id: { in: input.deviceIds } },
      select: { id: true, imei: true, traccarDeviceId: true, route: true, enabled: true },
    });
    if (devices.length === 0) throw new NotFoundException('لا يوجد جهاز بهذا المعرف');

    // The log names the account that sent it. The id is what the row is keyed to; the address is kept
    // beside it so the line still reads after that account is deleted.
    const email = actor?.sub
      ? (await this.prisma.user.findUnique({ where: { id: actor.sub }, select: { email: true } }))?.email ?? null
      : null;
    const rows: CommandView[] = [];
    for (const device of devices) {
      rows.push(await this.sendOne(device, input, payload, queueWhenOffline, actor, email));
    }
    // Newest device first, so the screen's list opens on the rows this send just wrote.
    return { rows: rows.reverse() };
  }

  private async sendOne(
    device: { id: string; imei: string; traccarDeviceId: number | null; route: string; enabled: boolean },
    input: SendCommandDto,
    payload: string,
    queueWhenOffline: boolean,
    actor: Actor,
    email: string | null,
  ): Promise<CommandView> {
    // Written first: a row exists even if this process dies mid-call, and the log can then say the
    // gateway never answered instead of showing nothing at all.
    const created = await this.prisma.deviceCommand.create({
      data: {
        deviceId: device.id,
        kind: input.kind,
        payload,
        channel: 'gprs',
        status: 'failed',
        attempts: 0,
        createdById: actor?.sub ?? null,
        createdByEmail: email,
      },
      include: WITH_DEVICE,
    });

    const finish = async (status: string, response: string, queuedId: number | null, attempts: number) => {
      const row = await this.prisma.deviceCommand.update({
        where: { id: created.id },
        // Stated as a bigint: the column is one, and the id arrives as a JSON number.
        data: { status, traccarResponse: response, queuedCommandId: queuedId === null ? null : BigInt(queuedId), attempts },
        include: WITH_DEVICE,
      });
      return toView(row as unknown as RowWithDevice);
    };

    // A device Traccar never registered has no session and no queue: there is nothing to send to.
    if (!device.traccarDeviceId) {
      return finish('failed', NO_TRACCAR_DEVICE, null, 0);
    }
    if (!device.enabled) {
      return finish('failed', 'الجهاز موقوف من شاشة الأجهزة', null, 0);
    }
    if (!this.traccar.configured) {
      return finish('failed', 'إعدادات تراكر غير مكتملة على السيرفر', null, 0);
    }

    try {
      const answer = await this.traccar.send(traccarCommandBody(device.traccarDeviceId, payload, queueWhenOffline));
      const queuedId = answer.httpStatus === 202 ? queuedIdFromAnswer(answer.body) : null;
      if (answer.httpStatus === 200 || answer.httpStatus === 202) {
        return finish(statusFromAnswer(answer.httpStatus), describeAnswer(answer.httpStatus), queuedId, 1);
      }
      // A refusal that names the queue: Traccar answered 400 because the device is away and the
      // operator turned the checkbox off. Saying so is more use than the status code alone.
      const note = answer.httpStatus === 400 && !queueWhenOffline
        ? 'الجهاز غير متصل، والإرسال التلقائي عند الاتصال غير مفعّل'
        : 'رفض تراكر الأمر';
      return finish('failed', describeAnswer(answer.httpStatus, note), null, 1);
    } catch (error) {
      // Never the body, never the token: the class of the failure and that it was a transport fault.
      this.log.warn(`command to device ${device.id} could not reach Traccar: ${(error as Error).name}`);
      return finish('failed', 'لم يصل رد من تراكر', null, 1);
    }
  }

  /** The log, newest first: the whole fleet's for an admin, its own vehicles' for any other account. */
  async list(actor: Actor | undefined, query: CommandsQuery) {
    const scope = await vehicleScope(this.prisma, actor);
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    const where = {
      ...(query.deviceId ? { deviceId: query.deviceId } : {}),
      ...(scope === null ? {} : { device: { vehicleId: { in: scope } } }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.deviceCommand.findMany({
        where, include: WITH_DEVICE, orderBy: orderByFor(query.sort, query.dir), take: limit, skip: offset,
      }),
      this.prisma.deviceCommand.count({ where }),
    ]);
    // Which operator sent it is the operator's record, not the customer's.
    const view = (row: unknown) => {
      const full = toView(row as RowWithDevice);
      return scope === null ? full : { ...full, createdByEmail: null };
    };
    return { rows: rows.map(view), total, limit, offset };
  }

  /**
   * The answer a device gave, matched to the last command it was given.
   *
   * A codec 12 frame carries no command id, so the only thing that ties an answer to a command is the
   * device and the time: the newest command for that device that was sent (or queued, and since sent)
   * within `REPLY_WINDOW_MS` before the answer arrived. The newest, because a device that answers once
   * after two commands answered the second.
   *
   * Returns what the screen needs to show it, or null when no command was waiting for it - the reply is
   * stored either way, and an unmatched one is a fact worth keeping, not an error.
   */
  async linkReply(replyId: string) {
    const reply = await this.prisma.commandReply.findUnique({
      where: { id: replyId },
      include: { device: { include: { vehicle: { select: { name: true } } } } },
    });
    if (!reply || reply.commandId) return null;
    const command = await this.prisma.deviceCommand.findFirst({
      where: {
        deviceId: reply.deviceId,
        status: { in: AWAITING_ANSWER },
        createdAt: { gte: replyWindowStart(reply.receivedAt), lte: reply.receivedAt },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!command) {
      // Once, quietly: a device can answer a command sent before this feature existed, or answer twice.
      this.log.log(`reply ${reply.id} from device ${reply.deviceId} matched no command in the window`);
      return null;
    }
    const [updated] = await this.prisma.$transaction([
      this.prisma.deviceCommand.update({
        where: { id: command.id },
        data: { replyText: reply.text, replyAt: reply.receivedAt, status: 'answered' },
      }),
      this.prisma.commandReply.update({
        where: { id: reply.id },
        data: { commandId: command.id, linkedAt: new Date() },
      }),
    ]);
    return {
      commandId: updated.id,
      device: { id: reply.deviceId, name: reply.device.vehicle?.name ?? reply.device.imei },
      reply: { text: reply.text, at: reply.receivedAt.toISOString() },
    };
  }

  /**
   * The commands still waiting for their device, moved to «وصل» when Traccar says they went out.
   *
   * Called when the log is read rather than on a timer: the only reader of that state is the screen, and
   * a screen that is never opened needs no refreshing. A gateway that cannot be reached leaves every row
   * as it was, so the log never claims a delivery it did not see.
   */
  async refreshQueued(): Promise<void> {
    if (!this.traccar.configured) return;
    const waiting = await this.prisma.deviceCommand.findMany({
      where: { status: 'queued', queuedCommandId: { not: null } },
      select: { id: true, queuedCommandId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    if (waiting.length === 0) return;
    const oldest = waiting[waiting.length - 1].createdAt;
    const sent = await this.traccar.sentQueuedEvents(oldest, new Date());
    if (sent.size === 0) return;
    const delivered = waiting.filter((row) => row.queuedCommandId !== null && sent.has(Number(row.queuedCommandId)));
    for (const row of delivered) {
      await this.prisma.deviceCommand.update({
        where: { id: row.id },
        data: { status: 'delivered', traccarResponse: 'HTTP 202 — أُرسل عند اتصال الجهاز' },
      });
    }
  }
}
