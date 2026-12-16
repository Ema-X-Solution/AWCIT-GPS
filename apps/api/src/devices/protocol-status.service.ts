import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

export type OperationalStatus = 'active' | 'suspended';

/** How long a read answer is reused. Short: an operator's change has to take effect while they watch. */
const TTL_MS = 5_000;

/**
 * The operational switch, read wherever a device would be registered.
 *
 * The lifecycle in the protocol registry answers "can this build decode it". This answers "has an
 * operator switched it on", which is a different question and lives in the database. Both have to be
 * true before a device of a protocol is created, so the two are checked at the point of the decision
 * rather than described on a screen.
 *
 * The answer is cached for a few seconds because registration is not the hot path but a burst of
 * registrations is, and a stale answer for five seconds is the same answer a person would get by
 * reloading the page.
 */
@Injectable()
export class ProtocolStatusReader {
  private readonly cache = new Map<string, { status: OperationalStatus; reason: string | null; at: number }>();

  constructor(private readonly prisma: PrismaService) {}

  /** The current status, or `active` when the protocol has no row yet (nothing to suspend). */
  async status(protocolId: string): Promise<{ status: OperationalStatus; reason: string | null }> {
    const hit = this.cache.get(protocolId);
    if (hit && Date.now() - hit.at < TTL_MS) return { status: hit.status, reason: hit.reason };
    const row = await this.prisma.protocol.findUnique({
      where: { id: protocolId },
      select: { operationalStatus: true, statusReason: true },
    });
    const answer = {
      status: (row?.operationalStatus as OperationalStatus | undefined) ?? 'active',
      reason: row?.statusReason ?? null,
    };
    this.cache.set(protocolId, { ...answer, at: Date.now() });
    return answer;
  }

  /** Refuses registration of a protocol an operator has switched off, and says why. */
  async assertActive(protocolId: string): Promise<void> {
    const { status, reason } = await this.status(protocolId);
    if (status === 'suspended') {
      throw new BadRequestException(
        `protocol "${protocolId}" is suspended${reason ? ` (${reason})` : ''}: no device of it can be registered until it is switched on`,
      );
    }
  }

  /** The protocols an operator has switched on, for the lists that offer a protocol to choose. */
  async activeIds(): Promise<Set<string>> {
    const rows = await this.prisma.protocol.findMany({
      where: { operationalStatus: 'active' },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /** Drops the cache after a change, so the switch is visible on the next request. */
  forget(protocolId?: string): void {
    if (protocolId) this.cache.delete(protocolId);
    else this.cache.clear();
  }
}
