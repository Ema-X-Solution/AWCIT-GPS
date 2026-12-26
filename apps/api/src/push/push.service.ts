import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { apiConfig } from '../config/api.config';
import { FcmClient } from './fcm.client';
import { PushKeys, PushMessage, PushOutcome, WebPushClient } from './web-push.client';

/** What one alert's fan-out came to. `skipped` names the reason when nothing was attempted. */
export interface PushTally {
  sent: number;
  gone: number;
  failed: number;
  skipped: string | null;
}

type Subscriber = {
  id: string;
  endpoint: string;
  token: string | null;
  p256dh: string | null;
  auth: string | null;
  platform: string;
};

/**
 * The words a notification carries.
 *
 * The title is the vehicle, because that is what a person recognises on a lock screen, and the body
 * is what the rule said when it fired. A rule that wrote no message leaves its own type as the
 * body: a notification that says nothing at all would be worse than the bare word.
 */
export function alertMessage(alert: {
  id: string;
  type: string;
  message: string | null;
  vehicle: { name: string; plate: string | null };
}): PushMessage {
  const title = alert.vehicle.plate ? `${alert.vehicle.name} · ${alert.vehicle.plate}` : alert.vehicle.name;
  return { title, body: alert.message?.trim() || alert.type, url: '/alerts', tag: alert.id };
}

/**
 * Alerts, out to the installations that asked for them.
 *
 * This is the whole send path: one alert in, one message per installation out, and a tally back so
 * the caller - the listener on the alerts channel - has something to log that is not a stack trace.
 *
 * Who receives one is the same question the screens answer: an admin sees the fleet, a viewer sees
 * the vehicles shared with it and nothing else. A subscription whose account may not see the
 * vehicle is not a delivery this ever attempts.
 */
@Injectable()
export class PushService {
  private readonly log = new Logger(PushService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly webPush: WebPushClient,
    private readonly fcm: FcmClient,
  ) {}

  /** On when a push can be signed at all. False is the deployment's default and changes nothing. */
  get enabled(): boolean {
    return this.webPush.configured;
  }

  /**
   * What a browser needs before it asks its person for permission.
   *
   * The public key is the only part of the configuration that is safe to hand out, and it is handed
   * out only when the feature is on: a browser that received it while the server had no private half
   * would subscribe to nothing.
   */
  config(): { enabled: boolean; publicKey: string | null } {
    return { enabled: this.enabled, publicKey: this.enabled ? apiConfig.push.publicKey : null };
  }

  /** One alert to every installation whose account may see the vehicle it is about. */
  async sendAlert(alertId: string): Promise<PushTally> {
    const tally: PushTally = { sent: 0, gone: 0, failed: 0, skipped: null };
    if (!this.enabled) {
      tally.skipped = 'unconfigured';
      return tally;
    }
    const alert = await this.prisma.alert
      .findUnique({
        where: { id: alertId },
        select: { id: true, type: true, message: true, vehicleId: true, vehicle: { select: { name: true, plate: true } } },
      })
      .catch(() => null);
    if (!alert) {
      tally.skipped = 'missing';
      return tally;
    }
    const now = new Date();
    const subscribers = await this.prisma.pushSubscription.findMany({
      where: {
        enabled: true,
        user: {
          OR: [
            { role: 'admin' },
            { vehicleAccess: { some: { vehicleId: alert.vehicleId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } } },
          ],
        },
      },
      select: { id: true, endpoint: true, token: true, p256dh: true, auth: true, platform: true },
    });
    if (subscribers.length === 0) {
      tally.skipped = 'no-subscriptions';
      return tally;
    }
    const message = alertMessage(alert);
    for (const subscriber of subscribers) {
      const outcome = await this.deliver(subscriber, message);
      if (outcome === 'sent') tally.sent++;
      else if (outcome === 'gone') {
        tally.gone++;
        // The push service says this installation is finished. Keeping the row enabled would mean
        // asking it again for every alert from now on.
        await this.prisma.pushSubscription.update({ where: { id: subscriber.id }, data: { enabled: false } }).catch(() => undefined);
      } else if (outcome === 'failed') tally.failed++;
    }
    if (tally.failed > 0) this.log.warn(`alert ${alertId}: ${tally.sent} sent, ${tally.failed} failed`);
    return tally;
  }

  /**
   * One installation, by the transport its row names.
   *
   * A native app's row carries an FCM token and is sent through FCM. A browser's row carries an
   * endpoint; when that endpoint is FCM's and a service account is configured, FCM is the shorter
   * road - the same one the apps take - and otherwise the standard Web Push transport carries it.
   * The fallback is not decoration: it is what lets a deployment reach Firefox, and Chrome before
   * any Firebase project exists.
   */
  private async deliver(subscriber: Subscriber, message: PushMessage): Promise<PushOutcome> {
    const keys: PushKeys = { p256dh: subscriber.p256dh ?? '', auth: subscriber.auth ?? '' };
    if (subscriber.token && (subscriber.platform !== 'web' || this.fcm.configured)) {
      const outcome = await this.fcm.send(subscriber.token, message);
      if (outcome !== 'unconfigured') return outcome;
    }
    return this.webPush.send(subscriber.endpoint, keys, message);
  }
}
