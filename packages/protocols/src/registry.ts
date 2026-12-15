/**
 * The protocol registry: the single source of truth for what a protocol is, who decodes it, where it
 * listens, and which route its devices take.
 *
 * Everything else that needs these facts reads them from here: the device writer takes a new
 * device's default route from it, and the catalog tables in the database are a projection of it that
 * `scripts/db/sync-protocols.mjs` writes and audits. No second list of protocols, ports or routes
 * exists anywhere.
 *
 * Two rules this file exists to keep:
 *  - a device's route follows from its protocol and from evidence about the device, never from
 *    `traccar_device_id` alone, which can point at a Traccar device that no longer exists;
 *  - a decoder is either ours or Traccar's, never both, and the listener follows from that.
 */

/** Who decodes the protocol. `awcit-ingest` is our own socket listener; `traccar` is the gateway. */
export type Decoder = 'awcit-ingest' | 'traccar';

/**
 * How a device of this protocol reaches us. `direct` devices are decoded by our ingest on their own
 * listener and Traccar never sees them; `gateway` devices are decoded by Traccar and delivered to us
 * on the forward endpoint. The two are exclusive: a direct device is refused by the forward path and
 * a gateway device is refused by the direct listeners.
 */
export type Route = 'direct' | 'gateway';

/** The identifier a protocol uses to name a device. Only `imei` is an IMEI; nothing is renamed to one. */
export type IdentifierType = 'imei' | 'serial' | 'iccid';

export interface ProtocolListener {
  /** `tcp` is one of our own listeners; `traccar` is a port Traccar opens for us. */
  kind: 'tcp' | 'traccar';
  port: number;
  /** True when the port is published on the host, false when it is reachable only inside the network. */
  public: boolean;
}

export interface DeviceModelEntry {
  manufacturer: string;
  model: string;
  notes?: string;
}

export interface ProtocolEntry {
  /** Stable key. It is what `devices.protocol` stores and what the catalog tables reference. */
  id: string;
  name: string;
  manufacturer: string;
  decoder: Decoder;
  /** The route a device of this protocol takes unless the device's own row says otherwise. */
  defaultRoute: Route;
  listener: ProtocolListener;
  identifierType: IdentifierType;
  /**
   * How an identifier of this protocol is compared: the value as the device sends it is stored
   * unchanged, and this rule produces the key used for uniqueness. It must preserve leading zeros.
   */
  normalize: (raw: string) => string;
  models: DeviceModelEntry[];
}

/** Digits only, leading zeros kept. IMEI and ICCID are digit strings, never numbers. */
const digits = (raw: string): string => raw.replace(/[^0-9]/g, '');

export const PROTOCOLS: readonly ProtocolEntry[] = Object.freeze([
  {
    id: 'teltonika',
    name: 'Teltonika (codec 8 / 8 extended)',
    manufacturer: 'Teltonika',
    decoder: 'awcit-ingest',
    defaultRoute: 'direct',
    listener: { kind: 'tcp', port: 5027, public: true },
    identifierType: 'imei',
    normalize: digits,
    models: [
      { manufacturer: 'Teltonika', model: 'FMB920' },
      { manufacturer: 'Teltonika', model: 'FMB130' },
      { manufacturer: 'Teltonika', model: 'FMC130' },
    ],
  },
  {
    id: 'gt06',
    name: 'Concox GT06',
    manufacturer: 'Concox',
    decoder: 'traccar',
    defaultRoute: 'gateway',
    listener: { kind: 'traccar', port: 5023, public: true },
    identifierType: 'imei',
    normalize: digits,
    models: [
      { manufacturer: 'Concox', model: 'GT06N' },
      { manufacturer: 'Concox', model: 'GT06E' },
      { manufacturer: 'Concox', model: 'GT02' },
    ],
  },
]);

const BY_ID = new Map(PROTOCOLS.map((p) => [p.id, p]));

export function protocolById(id: string): ProtocolEntry | undefined {
  return BY_ID.get(id);
}

/** The route a new device of this protocol takes. Throws on an unknown protocol rather than guessing. */
export function defaultRouteFor(protocolId: string): Route {
  const entry = BY_ID.get(protocolId);
  if (!entry) throw new Error(`unknown protocol "${protocolId}": add it to the registry before using it`);
  return entry.defaultRoute;
}

/** Normalizes an identifier for comparison. Leading zeros are kept; nothing is parsed as a number. */
export function normalizeIdentifier(protocolId: string, raw: string): string {
  const entry = BY_ID.get(protocolId);
  if (!entry) throw new Error(`unknown protocol "${protocolId}"`);
  return entry.normalize(raw);
}

/** The protocols whose listener is ours to bind. */
export function protocolsOnOwnListeners(): ProtocolEntry[] {
  return PROTOCOLS.filter((p) => p.listener.kind === 'tcp');
}

/**
 * The registry's own consistency rules, checked by the sync script and by its tests, so a bad entry
 * cannot reach the database or a listener.
 */
export function validateRegistry(entries: readonly ProtocolEntry[] = PROTOCOLS): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const ports = new Map<number, string>();
  for (const e of entries) {
    if (ids.has(e.id)) problems.push(`duplicate protocol id "${e.id}"`);
    ids.add(e.id);
    if (e.decoder === 'awcit-ingest' && e.listener.kind !== 'tcp') {
      problems.push(`${e.id}: our own decoder must listen on a tcp port`);
    }
    if (e.decoder === 'traccar' && e.listener.kind !== 'traccar') {
      problems.push(`${e.id}: a Traccar-decoded protocol must listen on a traccar port`);
    }
    if (e.decoder === 'traccar' && e.defaultRoute !== 'gateway') {
      problems.push(`${e.id}: a Traccar-decoded protocol cannot default to direct`);
    }
    if (e.decoder === 'awcit-ingest' && e.defaultRoute !== 'direct') {
      problems.push(`${e.id}: a protocol we decode ourselves cannot default to gateway`);
    }
    const owner = ports.get(e.listener.port);
    if (owner) problems.push(`port ${e.listener.port} is claimed by both ${owner} and ${e.id}`);
    ports.set(e.listener.port, e.id);
    const sample = e.normalize('000123');
    if (sample !== e.normalize('000123')) problems.push(`${e.id}: normalize is not stable`);
    if (sample !== '000123') problems.push(`${e.id}: normalize does not keep leading zeros (${sample})`);
  }
  return problems;
}
