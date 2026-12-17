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

/**
 * What proves a protocol is `verified`, in fields rather than in prose.
 *
 * `notes` is where a person explains a decision; it is not evidence, because a sentence can claim
 * anything. A real device reporting through this deployment leaves a reference to the device, the
 * date it happened and the result that was observed, and those three are checked here.
 */
export interface ManifestEvidence {
  /** The device that reported: an IMEI, a serial, or the identifier the record carried. */
  deviceRef: string;
  /** When it happened, `YYYY-MM-DD`. */
  testedAt: string;
  /** What was observed, in one line ("273 positions decoded and acknowledged"). */
  result: string;
  /**
   * What kind of proof this is, and it decides what the claim may be:
   * - `simulator`: our own tool sent the bytes. Proves the decoder, not the device.
   * - `capture`: a recorded byte stream from a device, replayed. Proves the decoder against real
   *   bytes, still not that the device reports here.
   * - `physical`: a real device of the protocol connected to this deployment and its positions
   *   arrived. This is the only kind that may be called `verified`.
   */
  kind: EvidenceKind;
}

export const EVIDENCE_KINDS = ['simulator', 'capture', 'physical'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/**
 * A calendar date that exists.
 *
 * A regex accepts `2026-02-31` and `2025-02-29`; the only way to know a date is real is to build it
 * and check the parts come back unchanged, which is what a leap year needs.
 */
export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
}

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
  /** Required for `verified`: the device, the date and the result. `notes` alone is not evidence. */
  evidence?: ManifestEvidence;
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
  // Required text is checked after trimming: a field of spaces is a missing field that looks present.
  const filled = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';
  if (!filled(manifest.id)) problems.push(`${id}: id is required`);
  if (!filled(manifest.name)) problems.push(`${id}: name is required`);
  if (!filled(manifest.manufacturer)) problems.push(`${id}: manufacturer is required`);
  if (!manifest.decoder || !['awcit-ingest', 'traccar'].includes(manifest.decoder)) {
    problems.push(`${id}: decoder must be awcit-ingest or traccar`);
  }
  if (manifest.decoder === 'awcit-ingest') {
    const key = manifest.decoderModule;
    if (!key) problems.push(`${id}: a protocol we decode must name decoderModule`);
    // Own keys only: `constructor` and `toString` exist on every object and are not decoders, and an
    // `in` check would have accepted them.
    else if (!Object.hasOwn(DECODER_MODULES, key)) {
      problems.push(`${id}: decoderModule "${key}" is not one of ${Object.keys(DECODER_MODULES).join(', ')}`);
    }
    // Our decoder reads the socket itself, so the device must reach us directly. A gateway route would
    // mean Traccar decodes it and this decoder never sees the bytes it claims to understand.
    if (manifest.route !== 'direct') {
      problems.push(`${id}: a protocol we decode must use the direct route, not "${manifest.route ?? 'none'}"`);
    }
  } else if (manifest.decoder === 'traccar') {
    if (manifest.decoderModule) problems.push(`${id}: decoderModule is for protocols we decode; Traccar decodes this one`);
    if (manifest.route !== 'gateway') {
      problems.push(`${id}: a protocol Traccar decodes must use the gateway route, not "${manifest.route ?? 'none'}"`);
    }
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
  } else if (manifest.lifecycle !== 'catalogued' && !filled(manifest.notes)) {
    // The rule the overlay has always had: leaving `catalogued` is a claim, and a claim needs its
    // evidence written next to it.
    problems.push(`${id}: lifecycle "${manifest.lifecycle}" needs notes saying what is proven`);
  }
  if (manifest.lifecycle === 'verified') {
    const evidence = manifest.evidence;
    if (!evidence) {
      problems.push(`${id}: lifecycle "verified" needs structured evidence (deviceRef, testedAt, result)`);
    } else {
      if (!filled(evidence.deviceRef)) problems.push(`${id}: evidence.deviceRef is required`);
      if (!isRealDate(evidence.testedAt ?? '')) {
        problems.push(`${id}: evidence.testedAt must be a real YYYY-MM-DD date`);
      }
      if (!filled(evidence.result)) problems.push(`${id}: evidence.result is required`);
      if (!EVIDENCE_KINDS.includes(evidence.kind)) {
        problems.push(`${id}: evidence.kind must be one of ${EVIDENCE_KINDS.join(', ')}`);
      } else if (evidence.kind !== 'physical') {
        // A simulator or a replay proves the decoder; only a real device proves the protocol works
        // here, and `verified` is exactly that claim.
        problems.push(`${id}: "verified" needs physical evidence; "${evidence.kind}" proves the decoder only`);
      }
    }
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
