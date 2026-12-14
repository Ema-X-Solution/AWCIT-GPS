import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

export interface KnownDevice {
  id: string;
  imei: string;
  vehicleId: string | null;
  enabled: boolean;
  /** Traccar's id for this device, learned from the forwarded records. */
  traccarDeviceId?: number | null;
}

@Injectable()
export class DeviceRepo {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns the registered device for this IMEI, or null (unregistered devices are rejected). */
  async findByImei(imei: string): Promise<KnownDevice | null> {
    const d = await this.prisma.device.findUnique({
      where: { imei },
      select: { id: true, imei: true, vehicleId: true, enabled: true, traccarDeviceId: true },
    });
    return d;
  }

  /**
   * Remembers Traccar's id for a device, learned from a forwarded record. Written only when it
   * changes, so the hot path does not pay for an update per record.
   */
  async rememberTraccarId(device: KnownDevice, traccarDeviceId: number | null): Promise<void> {
    if (traccarDeviceId === null || traccarDeviceId === device.traccarDeviceId) return;
    await this.prisma.device.update({ where: { id: device.id }, data: { traccarDeviceId } });
    device.traccarDeviceId = traccarDeviceId;
  }

  /**
   * Enabled devices Traccar has no id for yet: the linker's work list.
   *
   * Ordered by when the linker last tried them, oldest first, so a device that fails every attempt
   * goes to the back of the queue instead of holding up every device behind it.
   */
  async listUnlinked(limit: number): Promise<Array<{ id: string; imei: string; name: string }>> {
    const rows = await this.prisma.device.findMany({
      where: { enabled: true, traccarDeviceId: null },
      select: { id: true, imei: true, vehicle: { select: { name: true } } },
      take: limit,
      orderBy: [{ linkAttemptedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    });
    return rows.map((r) => ({ id: r.id, imei: r.imei, name: r.vehicle?.name ?? r.imei }));
  }

  /** How many enabled devices still have no Traccar id: the size of the queue, not of one batch. */
  async countUnlinked(): Promise<number> {
    return this.prisma.device.count({ where: { enabled: true, traccarDeviceId: null } });
  }

  /** Records that the linker tried these devices just now, whatever the outcome. */
  async markLinkAttempts(deviceIds: string[]): Promise<void> {
    if (deviceIds.length === 0) return;
    await this.prisma.$executeRaw`
      UPDATE devices SET link_attempted_at = now() WHERE id = ANY(${deviceIds}::uuid[])`;
  }

  /** Every enabled device Traccar has an id for: the replay job's work list, keyed by our own id. */
  async listForReplay(): Promise<Array<{ id: string; imei: string; traccarDeviceId: number }>> {
    const rows = await this.prisma.device.findMany({
      where: { enabled: true, traccarDeviceId: { not: null } },
      select: { id: true, imei: true, traccarDeviceId: true },
    });
    return rows.map((r) => ({ id: r.id, imei: r.imei, traccarDeviceId: r.traccarDeviceId as number }));
  }

  /**
   * Enabled devices with no Traccar id. The replay job cannot ask Traccar about these, so their
   * positions are invisible to it; they are recorded as waiting for recovery rather than skipped.
   */
  async listUnmapped(): Promise<Array<{ id: string; imei: string }>> {
    return this.prisma.device.findMany({
      where: { enabled: true, traccarDeviceId: null },
      select: { id: true, imei: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async touch(deviceId: string): Promise<void> {
    await this.prisma.device.update({ where: { id: deviceId }, data: { lastSeenAt: new Date() } });
  }
}
