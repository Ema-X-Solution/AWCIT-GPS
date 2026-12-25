/**
 * The two alert types no position can decide, decided on a timer.
 *
 * «المدة الغير متصلة» is about the absence of positions and «انتهاء صلاحية الجهاز» is about a date, so
 * neither can ride the position path: the engine would have nothing to feed them. This sweeper runs on
 * an interval instead, asks the database two fleet-wide questions, and raises what the operator's rules
 * ask for - through the same publisher, with the same rule id, message and state table as the engine.
 *
 * Three things make it safe to run beside itself:
 *   - one tick at a time in this process (`running`);
 *   - one tick at a time across processes, with `pg_try_advisory_xact_lock`: a blue/green deploy runs two
 *     ingest containers, and both would otherwise sweep and raise the same alert twice;
 *   - the episode key in `alert_rule_state`, so a restart, or the next tick a minute later, does not raise
 *     what the previous one already raised.
 */
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { RuleSchedule } from '@awcit/core';
import { scheduleCovers } from '@awcit/core';
import { Prisma } from '@awcit/db';
import { ingestConfig } from '../../config/ingest.config';
import { PrismaService } from '../../persistence/prisma.service';
import { AlertPublisher } from '../alert-publisher.service';
import { RuleStateStore } from './rule-state.store';
import { RuleState } from './rule-engine';
import { alertMessage } from './messages';
import { AlertNotifier } from './alert-notifier.service';
import { AlertNotification, RuleNotifySettings } from './rule-notifications';
import { expiryKey, formatDate, offlineDue, outageKey, quietMinutes, simExpiryMatches, startOfDay } from './sweep-conditions';

/** The advisory lock this sweeper takes. Any constant works, as long as it is this one everywhere. */
const LOCK_KEY = 771_204_001;

/** The notification columns both sweep queries select beside the rule. */
interface NotifyRow {
  rule_name: string;
  email_enabled: boolean; emails: string | null;
  webhook_enabled: boolean; webhook_url: string | null; webhook_title: string | null;
  share_email_enabled: boolean; share_emails: string | null;
  command_enabled: boolean; command_type: string | null;
}

function notifyOf(row: NotifyRow): RuleNotifySettings {
  return {
    emailEnabled: row.email_enabled, emails: row.emails,
    webhookEnabled: row.webhook_enabled, webhookUrl: row.webhook_url, webhookTitle: row.webhook_title,
    shareEmailEnabled: row.share_email_enabled, shareEmails: row.share_emails,
    commandEnabled: row.command_enabled, commandType: row.command_type,
  };
}

/** A row the offline query answers: one rule and one vehicle it watches. */
interface OfflineRow extends NotifyRow {
  vehicle_id: string;
  rule_id: string;
  last_position_at: Date;
  last_lat: number | null;
  last_lon: number | null;
  offline_minutes: number;
  schedule_enabled: boolean;
  schedule: unknown;
}

/** A row the expiry query answers. */
interface ExpiryRow extends NotifyRow {
  vehicle_id: string;
  rule_id: string;
  sim_expires_at: Date;
  last_lat: number | null;
  last_lon: number | null;
  days: number;
  expiry_state: string;
  schedule_enabled: boolean;
  schedule: unknown;
}

/** What one tick did. */
export interface SweepResult { offline: number; expiry: number }

@Injectable()
export class AlertSweep implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(AlertSweep.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly states: RuleStateStore,
    private readonly alerts: AlertPublisher,
    private readonly notifier?: AlertNotifier,
  ) {}

  onModuleInit(): void {
    if (process.env.ALERT_SWEEP_ENABLED === '0') return;
    const everyMs = Math.max(5_000, ingestConfig.alertSweepSeconds * 1000);
    this.timer = setInterval(() => void this.tick(), everyMs);
    // A timer must not be the reason the process stays alive; the ingest has a listener that does that.
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * One sweep. Everything it decides happens inside one transaction that holds the advisory lock, so two
   * instances cannot both decide the same outage, and the state it writes is committed with the alerts
   * it raised.
   */
  async tick(now: Date = new Date()): Promise<SweepResult> {
    if (this.running) return { offline: 0, expiry: 0 };
    this.running = true;
    try {
      const pending: Array<{ settings: RuleNotifySettings; alert: AlertNotification }> = [];
      const result = await this.prisma.$transaction(async (tx) => {
        const lock = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(${LOCK_KEY}::bigint) AS locked`;
        if (!lock[0]?.locked) return null;
        const offline = await this.sweepOffline(tx, now, pending);
        const expiry = await this.sweepExpiry(tx, now, pending);
        return { offline, expiry };
      }, { timeout: 30_000 });
      // Notifications run after the commit, never inside it: an email about an alert a rollback
      // erased would announce an outage that was never recorded, and a slow relay must not hold
      // the advisory lock.
      if (result && this.notifier) {
        for (const item of pending) void this.notifier.notify(item.settings, item.alert).catch(() => undefined);
      }
      if (!result) {
        this.log.debug('sweep skipped: another instance is sweeping');
        return { offline: 0, expiry: 0 };
      }
      // A quiet system stays quiet in the logs: one debug line per tick, and one line only when this
      // tick actually raised something.
      this.log.debug(`sweep: ${result.offline} offline, ${result.expiry} expiry`);
      if (result.offline + result.expiry > 0) {
        this.log.log(`sweep raised ${result.offline + result.expiry} alert(s): ${result.offline} offline, ${result.expiry} expiry`);
      }
      return result;
    } catch (err) {
      this.log.error(`sweep failed: ${(err as Error).message}`);
      return { offline: 0, expiry: 0 };
    } finally {
      this.running = false;
    }
  }

  /** «المدة الغير متصلة»: vehicles that have gone quiet for longer than a rule allows. */
  private async sweepOffline(tx: Prisma.TransactionClient, now: Date, pending: Array<{ settings: RuleNotifySettings; alert: AlertNotification }>): Promise<number> {
    const rows = await tx.$queryRaw<OfflineRow[]>`
      SELECT v.id AS vehicle_id, r.id AS rule_id, v.last_position_at, v.last_lat, v.last_lon,
             (r.params->>'offlineMinutes')::int AS offline_minutes,
             r.name AS rule_name, r.email_enabled, r.emails, r.webhook_enabled, r.webhook_url, r.webhook_title, r.share_email_enabled, r.share_emails, r.command_enabled, r.command_type,
             r.schedule_enabled, r.schedule
        FROM alert_rules r
        JOIN vehicles v
          ON (NOT EXISTS (SELECT 1 FROM alert_rule_devices d WHERE d.rule_id = r.id)
              OR EXISTS (SELECT 1 FROM alert_rule_devices d WHERE d.rule_id = r.id AND d.vehicle_id = v.id))
       WHERE r.type = 'offline_duration'::"AlertType"
         AND r.enabled
         AND v.last_position_at IS NOT NULL
         AND (r.params->>'offlineMinutes')::int IS NOT NULL
         AND v.last_position_at <= ${now}::timestamptz - make_interval(mins => (r.params->>'offlineMinutes')::int)`;
    if (rows.length === 0) return 0;

    const states = await this.states.loadMany(rows.map((row) => row.vehicle_id), tx);
    let fired = 0;
    for (const row of rows) {
      const minutes = row.offline_minutes;
      // The query already asked this of the database; asking it again here keeps the decision in the
      // tested helper rather than split between SQL and TypeScript.
      if (!offlineDue(row.last_position_at, now, minutes)) continue;
      if (!this.armed(row.schedule_enabled, row.schedule, now)) continue;

      // One alert per outage: the instant the vehicle went quiet is what identifies the outage, so a
      // vehicle that comes back and goes quiet again is a new one.
      const key = outageKey(row.last_position_at);
      const previous = states.get(`${row.vehicle_id}:${row.rule_id}`) ?? {};
      const state: RuleState = previous.key === key
        ? previous
        : { ...previous, key, alerted: false, since: row.last_position_at.getTime() };
      if (state.alerted) continue;

      const quiet = quietMinutes(row.last_position_at, now) ?? minutes;
      const message = alertMessage('offline_duration', { minutes: quiet });
      const data = { minutes: quiet, offlineMinutes: minutes, lastPositionAt: row.last_position_at.toISOString() };
      const alertId = await this.alerts.publish({
        type: 'offline_duration',
        vehicleId: row.vehicle_id,
        occurredAt: now,
        lat: row.last_lat,
        lon: row.last_lon,
        ruleId: row.rule_id,
        message,
        speedKmh: 0,
        data,
      }, tx);
      if (alertId) {
        pending.push({
          settings: notifyOf(row),
          alert: {
            alertId, ruleId: row.rule_id, ruleName: row.rule_name, type: 'offline_duration',
            vehicleId: row.vehicle_id, occurredAt: now, message,
            lat: row.last_lat, lon: row.last_lon, speedKmh: 0, data,
          },
        });
      }
      await this.states.save(row.vehicle_id, [{ ruleId: row.rule_id, state: { ...state, alerted: true } }], tx);
      fired += 1;
    }
    return fired;
  }

  /** «انتهاء صلاحية الجهاز»: the SIM dates the rule asks about. */
  private async sweepExpiry(tx: Prisma.TransactionClient, now: Date, pending: Array<{ settings: RuleNotifySettings; alert: AlertNotification }>): Promise<number> {
    const today = startOfDay(now).toISOString().slice(0, 10);
    const rows = await tx.$queryRaw<ExpiryRow[]>`
      SELECT v.id AS vehicle_id, r.id AS rule_id, v.sim_expires_at, v.last_lat, v.last_lon,
             (r.params->>'days')::int AS days, r.params->>'expiryState' AS expiry_state,
             r.name AS rule_name, r.email_enabled, r.emails, r.webhook_enabled, r.webhook_url, r.webhook_title, r.share_email_enabled, r.share_emails, r.command_enabled, r.command_type,
             r.schedule_enabled, r.schedule
        FROM alert_rules r
        JOIN vehicles v
          ON (NOT EXISTS (SELECT 1 FROM alert_rule_devices d WHERE d.rule_id = r.id)
              OR EXISTS (SELECT 1 FROM alert_rule_devices d WHERE d.rule_id = r.id AND d.vehicle_id = v.id))
       WHERE r.type = 'device_expiry'::"AlertType"
         AND r.enabled
         AND v.sim_expires_at IS NOT NULL
         AND r.params->>'expiryState' IN ('sim_expired', 'sim_expiring')
         AND ((r.params->>'expiryState' = 'sim_expired' AND v.sim_expires_at < ${today}::date)
           OR (r.params->>'expiryState' = 'sim_expiring'
               AND v.sim_expires_at >= ${today}::date
               AND v.sim_expires_at <= (${today}::date + make_interval(days => (r.params->>'days')::int))))`;
    if (rows.length === 0) return 0;

    const states = await this.states.loadMany(rows.map((row) => row.vehicle_id), tx);
    let fired = 0;
    for (const row of rows) {
      if (!simExpiryMatches(row.sim_expires_at, now, row.days, row.expiry_state)) continue;
      if (!this.armed(row.schedule_enabled, row.schedule, now)) continue;

      // A date is true every day until it passes, so the alert is identified by the date and the state
      // it was raised for: it fires once, and again only if the date is edited.
      const key = expiryKey(row.sim_expires_at, row.expiry_state);
      const previous = states.get(`${row.vehicle_id}:${row.rule_id}`) ?? {};
      const state: RuleState = previous.key === key ? previous : { ...previous, key, alerted: false };
      if (state.alerted) continue;

      const message = alertMessage('device_expiry', {
        date: formatDate(row.sim_expires_at),
        expired: row.expiry_state === 'sim_expired',
      });
      const data = {
        simExpiresAt: startOfDay(row.sim_expires_at).toISOString().slice(0, 10),
        expiryState: row.expiry_state,
        days: row.days,
      };
      const alertId = await this.alerts.publish({
        type: 'device_expiry',
        vehicleId: row.vehicle_id,
        occurredAt: now,
        lat: row.last_lat,
        lon: row.last_lon,
        ruleId: row.rule_id,
        message,
        speedKmh: null,
        data,
      }, tx);
      if (alertId) {
        pending.push({
          settings: notifyOf(row),
          alert: {
            alertId, ruleId: row.rule_id, ruleName: row.rule_name, type: 'device_expiry',
            vehicleId: row.vehicle_id, occurredAt: now, message,
            lat: row.last_lat, lon: row.last_lon, speedKmh: null, data,
          },
        });
      }
      await this.states.save(row.vehicle_id, [{ ruleId: row.rule_id, state: { ...state, alerted: true } }], tx);
      fired += 1;
    }
    return fired;
  }

  /** Whether the rule's weekly grid lets it fire at this instant. */
  private armed(enabled: boolean, schedule: unknown, now: Date): boolean {
    if (!enabled) return true;
    return scheduleCovers(schedule as RuleSchedule | null, now, ingestConfig.alertScheduleUtcOffsetMinutes);
  }
}
