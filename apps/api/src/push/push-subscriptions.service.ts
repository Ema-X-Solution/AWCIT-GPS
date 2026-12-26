import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { RegisterSubscriptionDto } from './push.dto';

/**
 * The installations that agreed to receive alerts: one row per browser or app.
 *
 * A row is written by the browser itself, so the only thing this service trusts about it is that
 * the person is signed in: the endpoint is theirs to hand over, and the row is always filed under
 * the account that made the call. Nothing here is admin-only, because a viewer receiving an alert
 * about its own vehicle is the point.
 */
@Injectable()
export class PushSubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Registers or refreshes one installation.
   *
   * Re-registering is the normal path, not an edge case: a browser hands back the same endpoint
   * after a reload, and a row that was switched off - because the push service had retired it, or
   * the person had turned it off - comes back on when they turn it on again. The row follows the
   * account that registered it last: a shared machine signed into another account must not keep
   * delivering the first person's alerts.
   */
  async register(userId: string, dto: RegisterSubscriptionDto, userAgent: string | undefined) {
    const platform = dto.platform ?? 'web';
    // Only a browser registers today. An app's row is written by the app, with a token a Firebase
    // SDK gave it; accepting a `token` from a browser would file a value the sender must never use,
    // because FCM does not know a registration the browser made with our own VAPID key.
    if (platform !== 'web') throw new BadRequestException('an app installation cannot register yet; only a browser can');
    if (!dto.keys?.p256dh || !dto.keys?.auth) throw new BadRequestException('a browser must send both of its subscription keys');
    const endpoint = dto.endpoint.trim();
    const data = {
      userId,
      endpoint,
      // Never filled from a browser endpoint: see the delivery rule in PushService.
      token: null,
      p256dh: dto.keys.p256dh,
      auth: dto.keys.auth,
      platform,
      userAgent: userAgent ? userAgent.slice(0, 300) : null,
      enabled: true,
    };
    const row = await this.prisma.pushSubscription.upsert({
      where: { endpoint },
      create: data,
      update: data,
      select: { id: true, platform: true, enabled: true },
    });
    return row;
  }

  /**
   * The caller's own installations, named by the endpoint that identifies them - the browser needs
   * it to find its own row when it is switched off. No key material ever leaves the api.
   */
  async list(userId: string) {
    const rows = await this.prisma.pushSubscription.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, endpoint: true, platform: true, userAgent: true, enabled: true, createdAt: true, updatedAt: true },
    });
    return { rows };
  }

  /** Switches one off. Scoped to the caller: another account's subscription is simply not there. */
  async disable(userId: string, id: string) {
    const result = await this.prisma.pushSubscription.updateMany({ where: { id, userId }, data: { enabled: false } });
    if (result.count === 0) throw new NotFoundException('subscription not found');
    return { enabled: false };
  }
}
