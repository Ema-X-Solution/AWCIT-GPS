import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** How long a read answer is reused on the hot path. Short: an operator's change has to land. */
const TTL_MS = 2_000;

/**
 * The operator's switch, as the ingest process reads it.
 *
 * A protocol can be switched off in the dashboard while devices are connected. This is the reader
 * that answers "may a device of this protocol report right now", and it is deliberately cheap: the
 * answer is reused for two seconds, which is the difference between one query per packet and one
 * query every two seconds per protocol.
 *
 * The live paths that must not be stale - a login, and the first record of a session - ask for a
 * fresh answer instead of the cached one.
 */
@Injectable()
export class ProtocolStatus {
  private readonly cache = new Map<string, { status: string; reason: string | null; at: number }>();

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Whether the protocol may receive devices and records.
   *
   * A protocol with no row answers **suspended**: the release's projection writes these rows, so a
   * missing one means this deployment cannot say the protocol is switched on, and a decoder that
   * assumes "yes" is how a switched-off protocol keeps taking data.
   */
  async isActive(protocolId: string, options: { fresh?: boolean } = {}): Promise<{ active: boolean; reason: string | null }> {
    const hit = this.cache.get(protocolId);
    if (!options.fresh && hit && Date.now() - hit.at < TTL_MS) {
      return { active: hit.status === 'active', reason: hit.reason };
    }
    const row = await this.prisma.protocol.findUnique({
      where: { id: protocolId },
      select: { operationalStatus: true, statusReason: true },
    });
    const answer = {
      status: row?.operationalStatus ?? 'suspended',
      reason: row ? row.statusReason : 'this deployment has no operational record for the protocol',
    };
    this.cache.set(protocolId, { ...answer, at: Date.now() });
    return { active: answer.status === 'active', reason: answer.reason };
  }

  /** Drops a cached answer. Used when a caller has just seen a refusal and wants the next read fresh. */
  forget(protocolId?: string): void {
    if (protocolId) this.cache.delete(protocolId);
    else this.cache.clear();
  }
}
