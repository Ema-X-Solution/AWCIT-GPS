import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PROTOCOLS, protocolById } from '@awcit/protocols';
import { PrismaService } from '../common/prisma.service';
import { apiConfig } from '../config/api.config';
import { ProtocolStatusReader } from './protocol-status.service';
import { ListenerProbe } from './listener-probe';

export type OperationalStatus = 'active' | 'suspended';

/** What the admin screen needs to decide, without offering a control that cannot work. */
export interface ActivationView {
  id: string;
  name: string;
  lifecycle: string;
  operationalStatus: OperationalStatus;
  statusReason: string | null;
  statusChangedAt: Date | null;
  /** The technical facts, shown and never editable here: they live in the protocol's manifest. */
  decoder: string;
  route: string;
  listenerPort: number;
  listenerPublic: boolean;
  /**
   * The five facts behind "can a device of this protocol reach us", kept apart instead of collapsed
   * into one switch. Each has a different owner and a different fix:
   *   configured  - the deployment names the ports it publishes (an operator's setting)
   *   published   - this protocol's port is one of them
   *   listenerHealthy - something actually answers on that port right now (measured, not assumed)
   *   operationalStatus - the operator's decision for the fleet
   *   receivable  - all of the above, together: the only state in which a device can report
   */
  readiness: {
    configured: boolean;
    published: boolean;
    listenerHealthy: boolean;
    /** configured && published && listenerHealthy: the deployment can carry this protocol at all. */
    infrastructureReady: boolean;
    operationalStatus: OperationalStatus;
    /** infrastructureReady && the operator's switch is on && the build can decode it. */
    receivable: boolean;
  };
  /**
   * Whether a device of this protocol could actually report right now. This is the same answer as
   * `readiness.receivable` - one number, computed once - so a screen can never show "receivable: true"
   * next to "readiness.receivable: false".
   */
  receivable: boolean;
  /** Whether the deployment could carry it at all: the condition for switching it on. */
  canActivate: boolean;
  /** Why it cannot receive, when it cannot. Shown instead of a switch that would do nothing. */
  notReceivableReason: string | null;
  models: number;
  devices: number;
  lastReceivedAt: Date | null;
}

/**
 * Switching a protocol on or off for the fleet.
 *
 * This is an operational decision, and it is deliberately the only thing an admin can change here: the
 * decoder, the route, the port and the identity rule come from the protocol's manifest file in the
 * repository, where a change is reviewed and tested. A dashboard that could repoint a port would be a
 * way to stop a whole device family from reporting without a diff anybody reads.
 *
 * Turning a protocol on cannot make the infrastructure ready. If the port is not published by this
 * deployment, the activation is refused with the reason, because a switch that reports success and
 * leaves the port closed is worse than no switch at all.
 */
@Injectable()
export class ProtocolActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly status: ProtocolStatusReader,
    private readonly probe: ListenerProbe,
  ) {}

  /** The ports this deployment publishes to the outside, from configuration. */
  private publishedPorts(): Set<number> {
    return new Set(
      apiConfig.publishedDevicePorts
        .split(',')
        .map((p) => Number(p.trim()))
        .filter((p) => Number.isInteger(p) && p > 0),
    );
  }

  /** Where this deployment reaches a protocol's device port, by protocol id. */
  private probeHosts(): Map<string, string> {
    const hosts = new Map<string, string>();
    for (const pair of apiConfig.deviceProbeHosts.split(',')) {
      const [id, host] = pair.split('=').map((part) => part?.trim() ?? '');
      if (id && host) hosts.set(id, host);
    }
    return hosts;
  }

  /**
   * The readiness facts for one protocol, each measured rather than inferred.
   *
   * A list of published ports is a statement of intent: it says nothing about whether a container is
   * running behind them. So the last fact is a TCP connect, and readiness is refused when it cannot be
   * proved - never assumed because the configuration looks complete.
   */
  async readiness(protocolId: string): Promise<ActivationView['readiness']> {
    const entry = protocolById(protocolId);
    const host = this.probeHosts().get(protocolId);
    const configured = Boolean(host);
    // Publication is a deployment fact, not the manifest's intention and not an internal TCP connect.
    const published = Boolean(entry) && this.publishedPorts().has(entry!.listener.port);
    const listenerHealthy = configured ? await this.probe.probe(entry!.listener.port, host!) : false;
    const row = await this.prisma.protocol.findUnique({
      where: { id: protocolId },
      select: { operationalStatus: true },
    });
    const operationalStatus = ((row?.operationalStatus as OperationalStatus | undefined) ?? 'suspended') as OperationalStatus;
    const infrastructureReady = configured && published && listenerHealthy;
    return {
      configured,
      published,
      listenerHealthy,
      infrastructureReady,
      operationalStatus,
      // Receivable is the whole question: the deployment can carry it, the build decodes it, and an
      // operator has switched it on.
      receivable: infrastructureReady && operationalStatus === 'active' && Boolean(entry?.enabled),
    };
  }

  /**
   * One evaluation of one protocol: the five facts, whether it can receive, and why not.
   *
   * A list request asks this once per protocol, so the probe is made once and the answer is used for
   * both the facts and the switch that depends on them.
   */
  async evaluate(protocolId: string): Promise<{
    readiness: ActivationView['readiness'];
    /** The infrastructure can carry it: the condition for an activation request to be allowed. */
    canActivate: boolean;
    /** It can receive right now: `canActivate` and the operator's switch is on. */
    receivable: boolean;
    reason: string | null;
  }> {
    const readiness = await this.readiness(protocolId);
    const entry = protocolById(protocolId);
    const no = (reason: string) => ({ readiness, canActivate: false, receivable: false, reason });
    if (!entry) return no('this build has no manifest for the protocol');
    if (!entry.enabled) return no(`its lifecycle is "${entry.lifecycle}"; nothing may be registered against it`);
    const host = this.probeHosts().get(protocolId);
    if (!host) {
      return no('this deployment does not say where to reach this protocol (DEVICE_PROBE_HOSTS has no entry for it)');
    }
    if (!this.publishedPorts().has(entry.listener.port)) {
      return no(`port ${entry.listener.port} is not published by this deployment`);
    }
    if (!readiness.listenerHealthy) {
      return no(`nothing answers on ${host}:${entry.listener.port}, so a device of it could not report`);
    }
    return { readiness, canActivate: true, receivable: readiness.receivable, reason: null };
  }

  /** Whether a device of this protocol could reach us right now, and the reason when it could not. */
  async receivable(protocolId: string): Promise<{ ok: boolean; reason: string | null }> {
    const { canActivate, reason } = await this.evaluate(protocolId);
    return { ok: canActivate, reason };
  }


  async list(): Promise<ActivationView[]> {
    const rows = await this.prisma.protocol.findMany({
      where: { id: { in: PROTOCOLS.filter((p) => p.hasOverlay).map((p) => p.id) } },
      select: {
        id: true, name: true, lifecycle: true, operationalStatus: true, statusReason: true,
        statusChangedAt: true, decoder: true, defaultRoute: true, listenerPort: true, listenerPublic: true,
      },
    });
    const counts = await this.prisma.device.groupBy({
      by: ['protocol'],
      _count: { _all: true },
    });
    const devicesByProtocol = new Map(counts.map((c) => [c.protocol, c._count._all]));
    // Last contact is the device's own live mark, not `max(positions.received_at)`.
    //
    // The position table holds replayed history and rows whose origin is unknown, so a maximum over it
    // says when a row was last written - including a backfill of last week's data - and it scans every
    // position in the deployment to answer a question about a protocol. `devices.last_seen_at` is
    // written only when a live socket delivered a record, which is what "last contact" means here.
    const lastSeen = await this.prisma.device.groupBy({ by: ['protocol'], _max: { lastSeenAt: true } });
    const lastByProtocol = new Map(lastSeen.map((r) => [r.protocol, r._max.lastSeenAt]));
    const models = await this.prisma.deviceModelCatalog.groupBy({ by: ['protocolId'], _count: { _all: true } });
    const modelsByProtocol = new Map(models.map((m) => [m.protocolId, m._count._all]));

    return Promise.all(
      rows.map(async (row) => {
        const { readiness, canActivate, receivable, reason: notReceivableReason } = await this.evaluate(row.id);
        return {
          id: row.id,
          name: row.name,
          lifecycle: row.lifecycle,
          operationalStatus: row.operationalStatus as OperationalStatus,
          statusReason: row.statusReason,
          statusChangedAt: row.statusChangedAt,
          decoder: row.decoder,
          route: row.defaultRoute,
          listenerPort: row.listenerPort,
          listenerPublic: row.listenerPublic,
          readiness,
          receivable,
          canActivate,
          notReceivableReason,
          models: modelsByProtocol.get(row.id) ?? 0,
          devices: devicesByProtocol.get(row.id) ?? 0,
          lastReceivedAt: lastByProtocol.get(row.id) ?? null,
        };
      }),
    ).then((views) => views.sort((a, b) => a.id.localeCompare(b.id)));
  }

  /**
   * Sets the operational status.
   *
   * Refusals, each with the reason a person can act on:
   *  - activating a protocol this deployment cannot receive is refused (the port is not published);
   *  - suspending a protocol that has devices needs an explicit confirmation, because it stops them
   *    from registering and reporting and there is no way to see that from the switch;
   *  - a protocol this build has no manifest for is not the dashboard's to switch.
   */
  async setStatus(
    protocolId: string,
    status: OperationalStatus,
    actor: { id: string; email?: string | null },
    options: { reason?: string | null; confirm?: boolean } = {},
  ): Promise<ActivationView> {
    const row = await this.prisma.protocol.findUnique({ where: { id: protocolId } });
    if (!row) throw new NotFoundException('protocol not found');
    const entry = protocolById(protocolId);
    if (!entry?.hasOverlay) throw new BadRequestException('this build has no manifest for that protocol');

    if (status === 'active') {
      const reach = await this.receivable(protocolId);
      if (!reach.ok) throw new BadRequestException(`cannot activate: ${reach.reason}`);
    }
    if (row.operationalStatus === status) {
      // Idempotent, and no audit row for a change that did not happen.
      const [view] = (await this.list()).filter((v) => v.id === protocolId);
      return view;
    }

    const now = new Date();
    // One transaction, and the row is locked before its state is read again.
    //
    // Two admins pressing "suspend" at the same moment used to both read `active`, both decide the
    // change was needed, and write two audit rows that each claimed to come from `active` - the second
    // one a lie about the state it replaced. `FOR UPDATE` makes the second request wait, re-read
    // `suspended`, and become the idempotent no-op it always was.
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ operational_status: string }>>`
        SELECT operational_status FROM protocols WHERE id = ${protocolId} FOR UPDATE`;
      const from = (locked[0]?.operational_status ?? row.operationalStatus) as OperationalStatus;
      if (from === status) return;
      // The device count is read after the lock, not before it. A registration holds a share lock on
      // this row for the length of its transaction, so by the time this `FOR UPDATE` is granted every
      // registration that was in flight has committed - and the count the warning names is the count
      // the suspension is about to stop.
      if (status === 'suspended') {
        const devices = await tx.device.count({ where: { protocol: protocolId } });
        if (devices > 0 && options.confirm !== true) {
          throw new BadRequestException(
            `suspending ${protocolId} stops ${devices} registered device(s); send confirm: true to proceed`,
          );
        }
      }
      await tx.protocol.update({
        where: { id: protocolId },
        data: {
          operationalStatus: status,
          statusReason: options.reason ?? null,
          statusChangedAt: now,
          statusChangedBy: actor.id,
        },
      });
      await tx.protocolStatusAudit.create({
        data: {
          protocolId,
          fromStatus: from,
          toStatus: status,
          reason: options.reason ?? null,
          actorId: actor.id,
          actorEmail: actor.email ?? null,
        },
      });
    });
    // The readers that gate registration cache the answer for a few seconds; a change must be visible
    // on the next request, not after the cache expires.
    this.status.forget(protocolId);
    const [view] = (await this.list()).filter((v) => v.id === protocolId);
    return view;
  }

  /** The history of a protocol's operational status, newest first. */
  async history(protocolId: string) {
    return this.prisma.protocolStatusAudit.findMany({
      where: { protocolId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  /** Only an admin may change this, whatever the token says. */
  assertAdmin(role: string | undefined): void {
    if (role !== 'admin') throw new ForbiddenException('only an admin can change a protocol');
  }
}
