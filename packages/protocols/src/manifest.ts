/**
 * The technical definition of a protocol, as a file in the repository.
 *
 * One file per protocol under `packages/protocols/protocols/`, and nothing else: the decoder, the
 * route, the port and the identity rule are facts a person writes down and a reviewer reads in a diff.
 * They are deliberately not editable from the dashboard - a control that could repoint a port or a
 * decoder from a web form would be a way to break ingestion for every device of a family without a
 * code review.
 *
 * Operational state (whether the protocol is switched on for the fleet) is the database's, in
 * `protocols.operational_status`. The two are kept apart on purpose: a release can add a protocol
 * definition without switching it on, and an operator can switch one off without a deploy. Neither
 * overwrites the other.
 */
import { IdentifierType, Lifecycle, Route } from './types';

/** A decoder of our own that a manifest may name. A fixed list, never a path from data. */
export const DECODER_MODULES = { teltonika: 'TeltonikaAdapter' } as const;
export type DecoderModuleKey = keyof typeof DECODER_MODULES;

export interface ProtocolManifest {
  id: string;
  name: string;
  manufacturer: string;
  decoder: 'awcit-ingest' | 'traccar';
  /** Required when `decoder` is ours: the key of a decoder in DECODER_MODULES. */
  decoderModule?: DecoderModuleKey;
  route: Route;
  listenerPort: number;
  public: boolean;
  identifierType: IdentifierType;
  lifecycle: Lifecycle;
  models?: Array<{ manufacturer: string; model: string; notes?: string }>;
  notes?: string;
}

const LIFECYCLES: Lifecycle[] = ['catalogued', 'enabled', 'tested', 'verified'];
const ROUTES: Route[] = ['direct', 'gateway'];
const IDENTIFIERS: IdentifierType[] = ['imei', 'serial', 'iccid'];

/**
 * Everything wrong with one manifest, as a list a release can print and refuse on.
 *
 * The rules are the ones a person would check by hand: a protocol we decode names a decoder that
 * exists in this repository, a port is a port, and nothing leaves `catalogued` without the facts a
 * device needs (an identifier rule, a route, and a note saying what is proven).
 */
export function validateManifest(manifest: Partial<ProtocolManifest> & { id?: string }): string[] {
  const problems: string[] = [];
  const id = manifest.id ?? '<no id>';
  if (!manifest.id) problems.push(`${id}: id is required`);
  if (!manifest.name) problems.push(`${id}: name is required`);
  if (!manifest.manufacturer) problems.push(`${id}: manufacturer is required`);
  if (!manifest.decoder || !['awcit-ingest', 'traccar'].includes(manifest.decoder)) {
    problems.push(`${id}: decoder must be awcit-ingest or traccar`);
  }
  if (manifest.decoder === 'awcit-ingest') {
    const key = manifest.decoderModule;
    if (!key) problems.push(`${id}: a protocol we decode must name decoderModule`);
    else if (!(key in DECODER_MODULES)) {
      problems.push(`${id}: decoderModule "${key}" is not one of ${Object.keys(DECODER_MODULES).join(', ')}`);
    }
  } else if (manifest.decoderModule) {
    problems.push(`${id}: decoderModule is for protocols we decode; Traccar decodes this one`);
  }
  if (!manifest.route || !ROUTES.includes(manifest.route)) problems.push(`${id}: route must be direct or gateway`);
  if (!Number.isInteger(manifest.listenerPort) || (manifest.listenerPort ?? 0) < 1 || (manifest.listenerPort ?? 0) > 65535) {
    problems.push(`${id}: listenerPort must be a port number`);
  }
  if (typeof manifest.public !== 'boolean') problems.push(`${id}: public must be true or false`);
  if (!manifest.identifierType || !IDENTIFIERS.includes(manifest.identifierType)) {
    problems.push(`${id}: identifierType must be imei, serial or iccid`);
  }
  if (!manifest.lifecycle || !LIFECYCLES.includes(manifest.lifecycle)) {
    problems.push(`${id}: lifecycle must be one of ${LIFECYCLES.join(', ')}`);
  } else if (manifest.lifecycle !== 'catalogued' && !manifest.notes) {
    // The rule the overlay has always had: leaving `catalogued` is a claim, and a claim needs its
    // evidence written next to it.
    problems.push(`${id}: lifecycle "${manifest.lifecycle}" needs notes saying what is proven`);
  }
  return problems;
}

/** Reads one manifest file's JSON into a checked manifest, or reports why it cannot be used. */
export function readManifest(raw: unknown): { manifest?: ProtocolManifest; problems: string[] } {
  if (!raw || typeof raw !== 'object') return { problems: ['manifest is not an object'] };
  const manifest = raw as ProtocolManifest;
  const problems = validateManifest(manifest);
  return problems.length > 0 ? { problems } : { manifest, problems };
}
