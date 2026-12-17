/**
 * The facts Traccar does not hold, written down per protocol by a person.
 *
 * The catalog (`catalog.generated.ts`) says what Traccar can decode, on which port, and with which
 * command types. It says nothing about us: whether we accept devices of that protocol, how a device
 * of it names itself, which models we have seen, or whether anyone has ever proved it works here.
 * That is this file.
 *
 * The rule that keeps it honest: a protocol may leave `catalogued` only through an entry here, and an
 * entry that is not `catalogued` must name the identity rule, the decoder, the route and the evidence.
 * A protocol with no entry is catalogued: visible in the table, refused for registration.
 */
import { DeviceModelEntry, IdentifierType, Lifecycle, Route } from './types';

export interface ProtocolOverlay {
  /**
   * How far this protocol has got with us:
   * - `catalogued`: Traccar decodes it, we have never run it. Cannot be used to register a device.
   * - `enabled`: switched on (its port is published and its Traccar row is not DISABLED), usable for
   *   device registration, but nothing in this repository exercises it.
   * - `tested`: our own tests or simulator drive it end to end on a disposable database.
   * - `verified`: a real device of this protocol has reported through it to the live system.
   */
  lifecycle: Lifecycle;
  /** Display name. Defaults to the catalog id. */
  name?: string;
  manufacturer?: string;
  /** Who decodes it. `awcit-ingest` means our own socket listener, and then `listenerPort` is ours. */
  decoder: 'awcit-ingest' | 'traccar';
  route: Route;
  /**
   * The port a device connects to. For a Traccar-decoded protocol this must be the port Traccar's
   * own row carries, which is the catalog default unless a conflict forced a decision.
   */
  listenerPort: number;
  /** Whether the port is published on the host. False means "reachable inside the network only". */
  public: boolean;
  identifierType: IdentifierType;
  models?: DeviceModelEntry[];
  /** What a person decided, why, and what is still unproven. Required for anything not catalogued. */
  notes?: string;
}

/**
 * Every protocol we have looked at, read from `protocols/<id>.json`.
 *
 * The entries are files rather than a literal so that adding a family is a reviewable diff of one
 * JSON document - and so that the same files can be checked by a script, by CI and by the release
 * without any of them owning a copy of the facts.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { ProtocolManifest, readManifest } from './manifest';

function loadManifests(): { overlay: Record<string, ProtocolOverlay>; manifests: ProtocolManifest[] } {
  // The compiled package keeps this directory next to dist, and the tests read the source tree: both
  // paths are tried rather than assumed, so the same loader works in either.
  const candidates = [
    path.resolve(__dirname, '../protocols'),
    path.resolve(__dirname, '../../protocols'),
  ];
  const dir = candidates.find((candidate) => {
    try {
      return readdirSync(candidate).length > 0;
    } catch {
      return false;
    }
  });
  if (!dir) throw new Error(`no protocol manifests found (looked in ${candidates.join(', ')})`);

  const entries: Record<string, ProtocolOverlay> = {};
  const manifests: ProtocolManifest[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as unknown;
    const { manifest, problems } = readManifest(raw);
    if (!manifest) throw new Error(`${file}: ${problems.join('; ')}`);
    if (manifest.id !== path.basename(file, '.json')) {
      throw new Error(`${file}: the manifest id "${manifest.id}" must match its file name`);
    }
    if (entries[manifest.id]) throw new Error(`${file}: ${manifest.id} is defined twice`);
    entries[manifest.id] = toOverlay(manifest);
    manifests.push(manifest);
  }
  return { overlay: Object.freeze(entries), manifests: Object.freeze(manifests) as ProtocolManifest[] };
}

function toOverlay(manifest: ProtocolManifest): ProtocolOverlay {
  return {
    lifecycle: manifest.lifecycle,
    name: manifest.name,
    manufacturer: manifest.manufacturer,
    decoder: manifest.decoder,
    route: manifest.route,
    listenerPort: manifest.listenerPort,
    public: manifest.public,
    identifierType: manifest.identifierType,
    models: manifest.models,
    notes: manifest.notes,
  };
}

const LOADED = loadManifests();

export const OVERLAY: Readonly<Record<string, ProtocolOverlay>> = LOADED.overlay;

/** The manifests themselves, for the code that needs the id and the decoder key, not only the facts. */
export function protocolManifests(): ProtocolManifest[] {
  return LOADED.manifests;
}
