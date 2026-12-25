/**
 * The engine's front door for the ingest: it wires the pure evaluation in `rule-engine.ts` to the rules
 * cache, the per-rule state and the publisher.
 *
 * The processor hands it the live positions of one batch and gets nothing back; what it did is an
 * alert row per (vehicle, rule, position) that fired. Everything expensive is done once per batch:
 * the rules come from the cache, the states from one read, and only changed states are written.
 */
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AlertType } from '@awcit/db';
import { AlertPublisher } from '../alert-publisher.service';
import { ingestConfig } from '../../config/ingest.config';
import { AlertRuleCache, VehicleRules } from './rule-cache.service';
import { RuleStateStore } from './rule-state.store';
import { EvalContext, evaluateRule, RuleSpec, RuleState, Sample } from './rule-engine';
import { AlertNotifier } from './alert-notifier.service';

@Injectable()
export class AlertRuleEngine implements OnModuleInit {
  private readonly log = new Logger(AlertRuleEngine.name);

  constructor(
    private readonly cache: AlertRuleCache,
    private readonly states: RuleStateStore,
    private readonly alerts: AlertPublisher,
    private readonly notifier?: AlertNotifier,
  ) {}

  /** Starts the rule-change listener once, when the ingest boots. */
  onModuleInit(): void {
    this.cache.startListening();
  }

  /** What the fixed overspeed and zone checks must stand down on, for this vehicle. */
  async coverage(vehicleId: string): Promise<VehicleRules> {
    return this.cache.forVehicle(vehicleId);
  }

  /**
   * Evaluates every armed rule that watches this vehicle against the batch's live positions, in time
   * order, and publishes what fired. A rule failure is logged and does not touch the positions: they
   * are already stored, and the next batch continues the episode.
   */
  async evaluate(vehicleId: string, samples: Sample[]): Promise<void> {
    if (samples.length === 0) return;
    try {
      const { rules } = await this.cache.forVehicle(vehicleId);
      if (rules.length === 0) return;
      const states = await this.states.load(vehicleId);
      const distance = await this.periodDistances(vehicleId, rules);
      const changed = new Map<string, RuleState>();

      for (const sample of samples) {
        for (const rule of rules) {
          const previous = states.get(rule.id) ?? {};
          const ctx: EvalContext = {
            utcOffsetMinutes: ingestConfig.alertScheduleUtcOffsetMinutes,
            periodDistanceM: distance.get(rule.id),
          };
          const outcome = evaluateRule(rule, previous, sample, ctx);
          if (JSON.stringify(outcome.state) !== JSON.stringify(previous)) {
            states.set(rule.id, outcome.state);
            changed.set(rule.id, outcome.state);
          }
          if (!outcome.alert) continue;
          const alertId = await this.alerts.publish({
            type: outcome.alert.type as AlertType,
            vehicleId,
            geofenceId: outcome.alert.geofenceId,
            occurredAt: new Date(sample.ts),
            lat: sample.lat,
            lon: sample.lon,
            ruleId: rule.id,
            message: outcome.alert.message,
            speedKmh: sample.speedKmh,
            data: outcome.alert.data,
          });
          // The rule's email/webhook/share/command settings, executed beside the alert and never
          // awaited on the position path: a slow relay must not delay the next batch. Only for an
          // alert that landed - a swallowed duplicate notifies nobody twice.
          if (alertId && this.notifier) {
            void this.notifier.notify(rule.notify, {
              alertId, ruleId: rule.id, ruleName: rule.name, type: outcome.alert.type, vehicleId,
              occurredAt: new Date(sample.ts), message: outcome.alert.message,
              lat: sample.lat, lon: sample.lon, speedKmh: sample.speedKmh,
              data: outcome.alert.data,
            }).catch(() => undefined);
          }
        }
      }
      await this.states.save(vehicleId, [...changed.entries()].map(([ruleId, state]) => ({ ruleId, state })));
    } catch (err) {
      this.log.error(`Rule evaluation failed for ${vehicleId}: ${(err as Error).message}`);
    }
  }

  /** The distance each distance rule measures over its own period, read once per batch. */
  private async periodDistances(vehicleId: string, rules: RuleSpec[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const rule of rules) {
      if (rule.type !== 'distance') continue;
      const days = rule.params.periodDays;
      if (typeof days !== 'number' || !Number.isFinite(days)) continue;
      out.set(rule.id, await this.cache.periodDistanceM(vehicleId, days));
    }
    return out;
  }
}
