/**
 * The protocol registry: the single source of truth for what a protocol is, who decodes it, where it
 * listens, which route its devices take, and how far it has got with us.
 *
 * The catalog it is built on (`catalog.generated.ts`) is a fact about Traccar, generated from a pinned
 * tag's own source. The overlay (`overlay.ts`) is the part only a person can write: which protocols we
 * accept, how a device of one names itself, which models we have seen, and what has been proven.
 * Everything else that needs these facts reads them from here: the device writer takes a new device's
 * default route from it, the sync script projects it into the database, and the forward path checks a
 * gateway device against it.
 *
 * Four rules this file exists to keep:
 *  - a device's route follows from its protocol and from evidence about the device, never from
 *    `traccar_device_id` alone, which can point at a Traccar device that no longer exists;
 *  - a decoder is either ours or Traccar's, never both, and the listener follows from that;
 *  - being catalogued is not support: only a protocol with an overlay entry can be used to register a
 *    device, and the four lifecycle states are never collapsed into one "supported" flag;
 *  - a port is a fact with an owner, and two enabled protocols can never claim the same one.
 */
import { TRACCAR_CATALOG, TRACCAR_CATALOG_VERSION } from './catalog.generated';
import { OVERLAY, ProtocolOverlay } from './overlay';
import {
  Decoder,
  DeviceModelEntry,
  IdentifierType,
  Lifecycle,
  ProtocolListener,
  Route,
  Transport,
} from './types';

export { TRACCAR_CATALOG, TRACCAR_CATALOG_VERSION };
export type { Decoder, DeviceModelEntry, IdentifierType, Lifecycle, ProtocolListener, Route, Transport };
export type { ProtocolOverlay } from './overlay';
export type { TraccarCatalogEntry } from './catalog.generated';

export interface ProtocolEntry {
  /** Stable key. It is what `devices.protocol` stores and what the catalog tables reference. */
  id: string;
  name: string;
  manufacturer: string;
  decoder: Decoder;
  /** The route a device of this protocol takes unless the device's own row says otherwise. */
  defaultRoute: Route;
  lifecycle: Lifecycle;
  /** The sockets this protocol can use, from Traccar's own source. */
  transports: readonly Transport[];
  /** Traccar's default port for it. 0 means it does not listen at all (an outbound client). */
  defaultPort: number;
  listener: ProtocolListener;
  identifierType: IdentifierType;
  /**
   * How an identifier of this protocol is compared: the value as the device sends it is stored
   * unchanged, and this rule produces the key used for uniqueness. It must preserve leading zeros.
   */
  normalize: (raw: string) => string;
  models: DeviceModelEntry[];
  /** Command types the protocol accepts, named the way Traccar's API names them. */
  commands: { data: readonly string[]; text: readonly string[] };
  /**
   * The protocol id Traccar reports for a device of this entry, checked on every forwarded and
   * replayed record. Equal to the id unless we ever register a family under another name.
   */
  traccarProtocol: string;
  /** True when the protocol can be used to register a device today. */
  enabled: boolean;
  /** True when a person has written down the facts this entry needs (see overlay.ts). */
  hasOverlay: boolean;
  notes?: string;
}

/** Digits only, leading zeros kept. IMEI and ICCID are digit strings, never numbers. */
const digits = (raw: string): string => raw.replace(/[^0-9]/g, '');

/** Trimmed and unchanged otherwise: the default for a protocol nobody has looked at yet. */
const asIs = (raw: string): string => raw.trim();

/** The lifecycle states in which a protocol may be used to register a device. */
const REGISTRABLE: readonly Lifecycle[] = ['enabled', 'tested', 'verified'];

function transportsOf(entry: (typeof TRACCAR_CATALOG)[number]): Transport[] {
  const out: Transport[] = [];
  if (entry.transport.tcp) out.push('tcp');
  if (entry.transport.udp) out.push('udp');
  if (entry.transport.http) out.push('http');
  if (entry.transport.outbound) out.push('outbound');
  return out;
}

function buildEntry(catalogEntry: (typeof TRACCAR_CATALOG)[number]): ProtocolEntry {
  const overlay = OVERLAY[catalogEntry.id];
  // A protocol with no overlay is catalogued and nothing else. Its route and listener describe what
  // Traccar would do with it, not what we do: no device can be registered against it, and the sync
  // script writes it as a row a person can see and decide about.
  const lifecycle: Lifecycle = overlay?.lifecycle ?? 'catalogued';
  const decoder: Decoder = overlay?.decoder ?? 'traccar';
  const route: Route = overlay?.route ?? 'gateway';
  const port = overlay?.listenerPort ?? catalogEntry.port;
  return {
    id: catalogEntry.id,
    name: overlay?.name ?? catalogEntry.id,
    manufacturer: overlay?.manufacturer ?? '',
    decoder,
    defaultRoute: route,
    lifecycle,
    transports: transportsOf(catalogEntry),
    defaultPort: catalogEntry.port,
    listener: { kind: decoder === 'awcit-ingest' ? 'tcp' : 'traccar', port, public: overlay?.public ?? false },
    identifierType: overlay?.identifierType ?? 'imei',
    normalize: overlay ? (overlay.identifierType === 'imei' || overlay.identifierType === 'iccid' ? digits : asIs) : asIs,
    models: overlay?.models ?? [],
    commands: { data: catalogEntry.commands.data, text: catalogEntry.commands.text },
    traccarProtocol: catalogEntry.id,
    enabled: REGISTRABLE.includes(lifecycle),
    hasOverlay: Boolean(overlay),
    notes: overlay?.notes,
  };
}

export const PROTOCOLS: readonly ProtocolEntry[] = Object.freeze(TRACCAR_CATALOG.map(buildEntry));

const BY_ID = new Map(PROTOCOLS.map((p) => [p.id, p]));

export function protocolById(id: string): ProtocolEntry | undefined {
  return BY_ID.get(id);
}

/** The protocols a device may be registered as today, in the order the catalog lists them. */
export function enabledProtocols(): ProtocolEntry[] {
  return PROTOCOLS.filter((p) => p.enabled);
}

/** True when this protocol can be used to register a device today. */
export function isEnabled(protocolId: string): boolean {
  return BY_ID.get(protocolId)?.enabled ?? false;
}

/**
 * The entry a new device may be created with, or the reason it may not.
 *
 * Being in the catalog is not enough: a catalogued protocol has no route we have agreed to, no
 * identity rule anyone has checked, and no port published. Registering a device against it would
 * produce a row that can never report, so it is refused here rather than at the first packet.
 */
export function protocolForRegistration(
  protocolId: string,
): { ok: true; entry: ProtocolEntry } | { ok: false; reason: 'unknown' | 'not-enabled'; entry?: ProtocolEntry } {
  const entry = BY_ID.get(protocolId);
  if (!entry) return { ok: false, reason: 'unknown' };
  if (!entry.enabled) return { ok: false, reason: 'not-enabled', entry };
  return { ok: true, entry };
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

/** The protocol id Traccar reports for a device of this protocol, for the forward and replay checks. */
export function traccarProtocolOf(protocolId: string): string {
  return BY_ID.get(protocolId)?.traccarProtocol ?? protocolId;
}

export type ModelResolution =
  | { status: 'known'; model: DeviceModelEntry }
  | { status: 'unknown-to-catalog' }
  | { status: 'belongs-to-another-protocol'; protocol: string };

/**
 * Where a model string the operator typed belongs.
 *
 * The catalog knows a few models per family, not every variant a manufacturer has ever shipped, so an
 * unrecognised string is not an error: it is stored as typed and the device is still usable. What is
 * an error is a model that the catalog knows under a *different* protocol, because that is a device
 * registered against the wrong decoder, and nothing downstream can tell.
 */
export function resolveModel(protocolId: string, model: string | undefined | null): ModelResolution {
  const wanted = (model ?? '').trim().toLowerCase();
  if (!wanted) return { status: 'unknown-to-catalog' };
  const own = BY_ID.get(protocolId);
  const inOwn = own?.models.find((m) => m.model.toLowerCase() === wanted);
  if (inOwn) return { status: 'known', model: inOwn };
  for (const entry of PROTOCOLS) {
    if (entry.id === protocolId) continue;
    if (entry.models.some((m) => m.model.toLowerCase() === wanted)) {
      return { status: 'belongs-to-another-protocol', protocol: entry.id };
    }
  }
  return { status: 'unknown-to-catalog' };
}

export interface PortAssignment {
  protocol: string;
  port: number;
  /**
   * The transports the protocol can use *according to Traccar's own source*. For teltonika this is
   * tcp and udp, because Traccar's Teltonika server implements both.
   */
  catalogTransports: readonly Transport[];
  /**
   * The transports we actually accept on this port. Traccar supporting udp says nothing about our
   * listener: `apps/ingest` is a TCP server, so teltonika on 5027 is tcp here and nowhere else.
   * A device configured for udp would send into a port that never answers it.
   */
  awcitTransports: readonly Transport[];
  owner: 'awcit-ingest' | 'traccar';
  public: boolean;
  lifecycle: Lifecycle;
  /** Where the published port is declared, so a check can go and read it. */
  portSource: 'docker-compose.yml' | 'traccar-config';
  /** Other protocols in the catalog whose default port is this number. */
  catalogConflicts: string[];
}

/**
 * The transports this system accepts for a protocol, which is not the same question as what the
 * protocol can do.
 *
 * Our own decoder is a TCP listener (`apps/ingest`), so a protocol we decode is tcp only, whatever
 * the catalog says. A protocol Traccar decodes is reachable on the transports Traccar opens for it,
 * which is the catalog's own tcp/udp flags: the port we name is Traccar's port.
 */
export function awcitTransportsFor(entry: ProtocolEntry): readonly Transport[] {
  if (entry.listener.kind === 'tcp') return ['tcp'];
  return entry.transports.filter((t) => t === 'tcp' || t === 'udp');
}

/**
 * Command types we can actually send, per protocol.
 *
 * Empty on purpose: nothing in this repository sends a command to a device. Traccar's catalog says
 * which command types a protocol *supports*, and that is a fact about Traccar, not a feature here.
 * A dropdown built from the catalog alone would offer `engineStop` on a fleet where no code path can
 * deliver it. An entry appears here only when the send path exists and has been exercised.
 */
export const AWCIT_IMPLEMENTED_COMMANDS: Readonly<Record<string, { data: readonly string[]; text: readonly string[] }>> =
  Object.freeze({});

export interface CommandSurface {
  /** What Traccar's source says the protocol accepts. Not a promise about us. */
  catalog: { data: readonly string[]; text: readonly string[] };
  /** What this repository can send. Empty until a send path exists. */
  implemented: { data: readonly string[]; text: readonly string[] };
  /** True only when something in this repository can deliver a command of this protocol. */
  canSend: boolean;
}

/** Both halves of the command question, kept apart so a UI cannot show one as the other. */
export function commandSurface(protocolId: string): CommandSurface {
  const entry = BY_ID.get(protocolId);
  if (!entry) throw new Error(`unknown protocol "${protocolId}"`);
  const implemented = AWCIT_IMPLEMENTED_COMMANDS[protocolId] ?? { data: [], text: [] };
  return {
    catalog: entry.commands,
    implemented,
    canSend: implemented.data.length > 0 || implemented.text.length > 0,
  };
}

/**
 * Every port this system listens on, from the registry rather than from a hand-written note.
 *
 * A conflict is not a mistake in itself: Traccar assigns one default port per protocol, and a port we
 * already own (5027) is a real conflict with Traccar's own teltonika row, which is why that row stays
 * DISABLED. What the check exists to stop is two *enabled* protocols on one number, and a number
 * chosen by hand that a future enable would then collide with.
 */
export function portInventory(): PortAssignment[] {
  return PROTOCOLS.filter((p) => p.enabled).map((p) => ({
    protocol: p.id,
    port: p.listener.port,
    catalogTransports: p.transports,
    awcitTransports: awcitTransportsFor(p),
    owner: p.listener.kind === 'tcp' ? 'awcit-ingest' : 'traccar',
    public: p.listener.public,
    lifecycle: p.lifecycle,
    portSource: p.listener.kind === 'tcp' ? 'docker-compose.yml' : 'traccar-config',
    catalogConflicts: PROTOCOLS.filter((o) => o.id !== p.id && o.defaultPort === p.listener.port).map((o) => o.id),
  }));
}

/**
 * The registry's own consistency rules, checked by the sync script, the API and the tests, so a bad
 * entry cannot reach the database, a listener or a device row.
 */
export function validateRegistry(entries: readonly ProtocolEntry[] = PROTOCOLS): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const enabledPorts = new Map<number, string>();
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
    // Being switched on is a decision someone wrote down, with the identity rule and the models.
    if (e.lifecycle !== 'catalogued' && !e.hasOverlay) {
      problems.push(`${e.id}: lifecycle "${e.lifecycle}" needs an overlay entry`);
    }
    if (e.enabled && e.listener.port <= 0) {
      problems.push(`${e.id}: enabled but has no listening port`);
    }
    if (e.enabled && e.transports.length === 0) {
      problems.push(`${e.id}: enabled but Traccar reports no transport for it`);
    }
    if (e.enabled && e.transports.length === 1 && e.transports[0] === 'outbound') {
      problems.push(`${e.id}: outbound-only, a device cannot connect to us`);
    }
    if (e.enabled) {
      const owner = enabledPorts.get(e.listener.port);
      if (owner) problems.push(`port ${e.listener.port} is claimed by both ${owner} and ${e.id}`);
      enabledPorts.set(e.listener.port, e.id);
    }
    const sample = e.normalize('000123');
    if (sample !== e.normalize('000123')) problems.push(`${e.id}: normalize is not stable`);
    if (sample !== '000123') problems.push(`${e.id}: normalize does not keep leading zeros (${sample})`);
  }
  return problems;
}
