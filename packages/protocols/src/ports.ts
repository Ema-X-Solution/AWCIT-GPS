/**
 * Which port a protocol listens on, decided in one place.
 *
 * Traccar's catalog gives every protocol a default port and no two protocols share one, so a batch
 * normally needs no negotiation. What a batch does need is a check: a port that another protocol
 * already owns, a port the deployment reserves, a port something else on the host is listening on, or
 * two protocols in the same batch asking for the same number. Each of those is a conflict a person has
 * to settle before a manifest is written, and none of them is visible by reading one manifest alone.
 *
 * This module is pure: it takes the facts and answers with ports and conflicts. The generator, the
 * sync script and the tests all call it, so the same rule decides a port everywhere.
 */

export interface PortRequest {
  /** The protocol id, which is what a conflict is reported against. */
  id: string;
  /** The port the catalog gives this protocol, when it has one. */
  preferred?: number;
}

/** A port nobody may take, and the protocol that may: a reservation is a fact with an owner. */
export type PortReservation = number | { port: number; owner?: string };

export interface PortAllocationOptions {
  /**
   * Ports no batch may take, each optionally owned. 5023 belongs to GT06 and 5027 to our own ingest;
   * 5004 is held for GL200. A reservation with an owner lets that protocol - and only that one - claim
   * its port: reserving 5004 must not stop GL200 itself from being the protocol on 5004.
   */
  reserved?: readonly PortReservation[];
  /** The band a batch may allocate inside. Outside it, a port needs a decision, not an allocator. */
  band?: readonly [number, number];
  /** Ports already owned by an enabled protocol: `[{ protocol: 'gt06', port: 5023 }]`. */
  taken?: readonly { protocol: string; port: number }[];
  /** Ports another service on the host listens on, so publishing one would collide. */
  hostPorts?: readonly number[];
}

export interface PortConflict {
  id: string;
  port: number | null;
  reason: string;
}

export interface PortAllocation {
  /** One entry per protocol that could be allocated. */
  ports: Record<string, number>;
  /** One entry per protocol that could not, with the reason a person has to settle. */
  conflicts: PortConflict[];
}

export const DEFAULT_RESERVED_PORTS: readonly PortReservation[] = [
  { port: 5023, owner: 'gt06' },
  { port: 5027, owner: 'teltonika' },
  { port: 5004, owner: 'gl200' },
];
export const DEFAULT_BAND: readonly [number, number] = [5001, 5269];

/**
 * Allocates a port per request, or says why it cannot.
 *
 * The order matters: a reserved port is reported as reserved even if a protocol also claims it, and a
 * port already owned by an enabled protocol is reported against the owner rather than silently
 * re-used. Two protocols in one batch asking for one port is a conflict for the second one, never a
 * quiet second assignment.
 */
export function allocatePorts(
  requests: readonly PortRequest[],
  options: PortAllocationOptions = {},
): PortAllocation {
  const reservations = new Map<number, string | undefined>();
  for (const entry of options.reserved ?? DEFAULT_RESERVED_PORTS) {
    if (typeof entry === 'number') reservations.set(entry, undefined);
    else reservations.set(entry.port, entry.owner);
  }
  const [low, high] = options.band ?? DEFAULT_BAND;
  const owners = new Map<number, string>();
  for (const entry of options.taken ?? []) owners.set(entry.port, entry.protocol);
  const hostPorts = new Set(options.hostPorts ?? []);

  const ports: Record<string, number> = {};
  const conflicts: PortConflict[] = [];
  const claimed = new Map<number, string>();

  for (const request of requests) {
    const port = request.preferred;
    if (!port || !Number.isInteger(port) || port < 1 || port > 65535) {
      // A protocol with no listener (an outbound client, say) has no port to allocate, and inventing
      // one would create a listener Traccar never opens.
      conflicts.push({ id: request.id, port: null, reason: 'the catalog gives this protocol no port, so it does not listen' });
      continue;
    }
    if (reservations.has(port) && reservations.get(port) !== request.id) {
      const owner = reservations.get(port);
      conflicts.push({
        id: request.id,
        port,
        reason: owner ? `port ${port} is reserved for ${owner}` : `port ${port} is reserved`,
      });
      continue;
    }
    if (port < low || port > high) {
      conflicts.push({ id: request.id, port, reason: `port ${port} is outside the band ${low}-${high}` });
      continue;
    }
    const owner = owners.get(port);
    if (owner && owner !== request.id) {
      conflicts.push({ id: request.id, port, reason: `port ${port} already belongs to ${owner}` });
      continue;
    }
    if (hostPorts.has(port)) {
      conflicts.push({ id: request.id, port, reason: `port ${port} is already listened on by another service on this host` });
      continue;
    }
    const earlier = claimed.get(port);
    if (earlier) {
      conflicts.push({ id: request.id, port, reason: `port ${port} is also claimed by ${earlier} in this batch` });
      continue;
    }
    claimed.set(port, request.id);
    ports[request.id] = port;
  }

  return { ports, conflicts };
}
