/**
 * What each rule remembers about each vehicle, between one position and the next.
 *
 * An episode ("stopped since 08:14", "inside the yard since yesterday") cannot live in the ingest's
 * memory: a restart, or a second ingest instance, would lose it and raise the same alert again. It is
 * kept per (vehicle, rule) in `alert_rule_state`, the same way the overspeed episode is kept in
 * `overspeed_state`, and read once per batch rather than per position.
 *
 * Only the states that actually changed are written, so a quiet fleet costs one read per batch and no
 * writes at all.
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../../persistence/prisma.service';
import { RuleState } from './rule-engine';

/** The delegate this store uses, so a caller inside a transaction can write through it. */
type Executor = Pick<Prisma.TransactionClient, 'alertRuleState'>;

@Injectable()
export class RuleStateStore {
  constructor(private readonly prisma: PrismaService) {}

  /** Every rule state this vehicle carries, by rule id. */
  async load(vehicleId: string, db: Executor = this.prisma): Promise<Map<string, RuleState>> {
    const rows = await db.alertRuleState.findMany({ where: { vehicleId }, select: { ruleId: true, state: true } });
    return new Map(rows.map((row) => [row.ruleId, (row.state ?? {}) as RuleState]));
  }

  /**
   * The states of several vehicles in one read, keyed `vehicleId:ruleId`, for the sweeper, which looks at
   * the whole fleet at once and must not ask per vehicle.
   */
  async loadMany(vehicleIds: string[], db: Executor = this.prisma): Promise<Map<string, RuleState>> {
    if (vehicleIds.length === 0) return new Map();
    const rows = await db.alertRuleState.findMany({
      where: { vehicleId: { in: [...new Set(vehicleIds)] } },
      select: { vehicleId: true, ruleId: true, state: true },
    });
    return new Map(rows.map((row) => [`${row.vehicleId}:${row.ruleId}`, (row.state ?? {}) as RuleState]));
  }

  /**
   * Writes back the states that changed. `db` lets a caller write inside its own transaction: the
   * sweeper's episode state must commit with the alert it raised, or a rollback after the save would
   * leave `alerted: true` durable with no alert row and that outage would never alert again.
   */
  async save(vehicleId: string, entries: Array<{ ruleId: string; state: RuleState }>, db: Executor = this.prisma): Promise<void> {
    for (const entry of entries) {
      const state = entry.state as unknown as Prisma.InputJsonObject;
      await db.alertRuleState.upsert({
        where: { vehicleId_ruleId: { vehicleId, ruleId: entry.ruleId } },
        create: { vehicleId, ruleId: entry.ruleId, state },
        update: { state },
      });
    }
  }
}
