/**
 * Executes a fired rule's notification settings: email, webhook, share email, device command.
 *
 * Everything here is best-effort beside the alert, which is already stored: a channel that fails
 * is logged and the others still run, and nothing throws back into the position path or the
 * sweeper. Email needs the SMTP_* environment (see smtp-mailer.ts); without it the log says the
 * mail was not sent rather than the operator believing it was. The command goes through Traccar
 * exactly as the commands screen sends one - a `device_commands` row written first, then the call -
 * using the ingest's own TRACCAR_URL/TRACCAR_TOKEN; the only command type the form offers is the
 * photo request.
 */
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../persistence/prisma.service';
import {
  AlertNotification, parseAddresses, RuleNotifySettings, sendWebhook,
} from './rule-notifications';
import { Mailer } from './smtp-mailer';

/** The photo request as it travels on the wire (both cameras), as the commands screen sends it. */
const PHOTO_PAYLOAD = 'camreq:1,3';

@Injectable()
export class AlertNotifier {
  private readonly log = new Logger(AlertNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer = new Mailer(),
  ) {}

  /** Runs every channel the rule enabled. Never throws. */
  async notify(settings: RuleNotifySettings, alert: AlertNotification): Promise<void> {
    const jobs: Array<Promise<void>> = [];
    if (settings.webhookEnabled && settings.webhookUrl) jobs.push(this.webhook(settings, alert));
    if (settings.emailEnabled) jobs.push(this.email(parseAddresses(settings.emails), alert, false));
    if (settings.shareEmailEnabled) jobs.push(this.email(parseAddresses(settings.shareEmails), alert, true));
    if (settings.commandEnabled) jobs.push(this.command(settings, alert));
    await Promise.allSettled(jobs);
  }

  private async webhook(settings: RuleNotifySettings, alert: AlertNotification): Promise<void> {
    try {
      const status = await sendWebhook(settings, alert);
      if (status < 200 || status >= 300) {
        this.log.warn(`alert webhook for rule ${alert.ruleId} answered HTTP ${status}`);
      }
    } catch (err) {
      // The reason, never the URL: a webhook URL can carry a secret in its path or query.
      this.log.warn(`alert webhook for rule ${alert.ruleId} not delivered: ${(err as Error).message}`);
    }
  }

  private async email(recipients: string[], alert: AlertNotification, share: boolean): Promise<void> {
    if (!recipients.length) return;
    const where = alert.lat !== null && alert.lon !== null ? `${alert.lat}, ${alert.lon}` : '-';
    const sent = await this.mailer.send({
      to: recipients,
      subject: `AWCIT GPS: ${alert.ruleName}`,
      text: [
        alert.message ?? alert.type,
        '',
        `Rule: ${alert.ruleName}`,
        `Vehicle: ${alert.vehicleId}`,
        `At: ${alert.occurredAt.toISOString()}`,
        `Position: ${where}`,
        ...(share
          ? ['', 'This alert was shared with you by the fleet operator.']
          : []),
      ].join('\n'),
    });
    if (!sent) {
      this.log.warn(`alert email for rule ${alert.ruleId} was not sent (SMTP unconfigured or relay refused)`);
    }
  }

  private async command(settings: RuleNotifySettings, alert: AlertNotification): Promise<void> {
    if (settings.commandType !== 'photo') {
      this.log.warn(`alert rule ${alert.ruleId} asks for command type "${settings.commandType}", which is not built; nothing sent`);
      return;
    }
    try {
      const device = await this.prisma.device.findFirst({
        where: { vehicleId: alert.vehicleId, enabled: true },
        select: { id: true, traccarDeviceId: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!device) {
        this.log.warn(`alert command for rule ${alert.ruleId}: vehicle ${alert.vehicleId} has no enabled device`);
        return;
      }
      // The log row first, completed after the call, exactly as the commands screen writes it:
      // a gateway that never answers still leaves an honest line.
      const row = await this.prisma.deviceCommand.create({
        data: {
          deviceId: device.id, kind: 'photo', payload: PHOTO_PAYLOAD, channel: 'gprs',
          status: 'failed', attempts: 0, createdById: null,
          createdByEmail: `alert-rule:${alert.ruleId}`,
        },
        select: { id: true },
      });
      const finish = (status: string, response: string, queuedId: number | null, attempts: number) =>
        this.prisma.deviceCommand.update({
          where: { id: row.id },
          data: {
            status, traccarResponse: response,
            queuedCommandId: queuedId === null ? null : BigInt(queuedId), attempts,
          },
        });
      const base = (process.env.TRACCAR_URL ?? '').trim().replace(/\/$/, '');
      const token = (process.env.TRACCAR_TOKEN ?? '').trim();
      if (!device.traccarDeviceId) {
        await finish('failed', 'الجهاز غير مربوط بتراكر، فلا يمكن إرسال أمر إليه', null, 0);
        return;
      }
      if (!base || !token) {
        await finish('failed', 'إعدادات تراكر غير مكتملة على السيرفر', null, 0);
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      try {
        const res = await fetch(`${base}/api/commands/send`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId: device.traccarDeviceId, type: 'custom', textChannel: false,
            attributes: { data: PHOTO_PAYLOAD },
          }),
          signal: controller.signal,
        });
        let queuedId: number | null = null;
        if (res.status === 202) {
          const body = (await res.json().catch(() => null)) as { id?: unknown } | null;
          if (typeof body?.id === 'number') queuedId = body.id;
        } else {
          await res.text().catch(() => '');
        }
        if (res.status === 200 || res.status === 202) {
          await finish(res.status === 202 ? 'queued' : 'sent', `HTTP ${res.status}`, queuedId, 1);
        } else {
          await finish('failed', `HTTP ${res.status}`, null, 1);
        }
      } catch (err) {
        await finish('failed', 'لم يصل رد من تراكر', null, 1);
        this.log.warn(`alert command for rule ${alert.ruleId} could not reach Traccar: ${(err as Error).name}`);
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      this.log.warn(`alert command for rule ${alert.ruleId} failed: ${(err as Error).message}`);
    }
  }
}
