import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@awcit/db';
import { PrismaService } from '../persistence/prisma.service';
import { DeviceRepo } from '../persistence/device-repo.service';
import { ForwardReply } from './traccar-payload';
import { deviceAuthMode, deviceAuthVerdict } from './device-auth';

/**
 * The device's answers, written where the api can read them and linked to a command there.
 *
 * Kept apart from the position writer on purpose: a reply is not a position, it must not enter the
 * position path, the fingerprint, the trip rules or the vehicle's latest state. The only thing this
 * writer shares with that path is the device lookup, so a reply is attached to the same device row a
 * position would be.
 *
 * The notification carries the row's id and nothing else: a reply is text of unknown length, and a
 * Postgres notification payload is capped, so the api reads the row rather than receiving it inline.
 */
@Injectable()
export class CommandReplyWriter {
  private readonly log = new Logger(CommandReplyWriter.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DeviceRepo,
  ) {}

  /** Writes the replies it can place, and reports how many it did. Never throws for one bad record. */
  async save(replies: ForwardReply[]): Promise<{ stored: number; duplicate: number; unknown: number; unauthenticated: number }> {
    let stored = 0;
    let duplicate = 0;
    let unknown = 0;
    let unauthenticated = 0;
    for (const reply of replies) {
      try {
        const device = await this.devices.findByIdentifier(reply.identifier);
        if (!device) {
          // Not a fault: a device that is not registered yet still talks. Counted, not logged per record.
          unknown++;
          continue;
        }
        // A command reply is device speech too: under REQUIRE_DEVICE_AUTH=1 an answer that cannot
        // prove it came from the device is not written into the command log. Audit mode counts
        // through the forward path's metrics and lets the reply through, like positions.
        if (deviceAuthMode() === 'enforce' && deviceAuthVerdict(device.authSecretHash, reply.deviceAuth) !== 'ok') {
          unauthenticated++;
          continue;
        }
        // The same answer can reach us twice: Traccar retries a forward it did not get a 200 for, and
        // the replay job re-reads rows behind its cursor to prove them. One device does not send two
        // frames at the same millisecond, so a row already stored at that instant is this same answer.
        // Without this the command log would show one answer several times.
        const seen = await this.prisma.commandReply.findFirst({
          where: { deviceId: device.id, receivedAt: reply.receivedAt },
          select: { id: true },
        });
        if (seen) {
          duplicate++;
          continue;
        }
        const row = await this.prisma.commandReply.create({
          data: {
            deviceId: device.id,
            imei: reply.identifier,
            text: reply.text,
            rawAttributes: reply.attributes as Prisma.InputJsonValue,
            receivedAt: reply.receivedAt,
          },
          select: { id: true, deviceId: true },
        });
        await this.prisma.$executeRaw`SELECT pg_notify('command_reply', ${row.id})`;
        stored++;
      } catch (error) {
        // A reply that cannot be stored must never take the batch with it: the positions in the same
        // request are the fleet's data, and this is a bonus line.
        this.log.warn(`reply from ${reply.identifier} was not stored: ${(error as Error).message}`);
      }
    }
    if (unknown > 0) this.log.warn(`${unknown} repl${unknown === 1 ? 'y' : 'ies'} from unregistered devices were dropped`);
    return { stored, duplicate, unknown, unauthenticated };
  }
}
