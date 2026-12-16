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
 * Every protocol we have looked at. Two entries today, both on the paths the client is using.
 *
 * Teltonika is ours: 5027 is the port the client was given and it must not move, and our own decoder
 * is what lets a Teltonika device resend when we do not acknowledge. GT06 goes through Traccar on
 * 5023, which is also a promised port.
 */
export const OVERLAY: Readonly<Record<string, ProtocolOverlay>> = Object.freeze({
  teltonika: {
    lifecycle: 'verified',
    name: 'Teltonika (codec 8 / 8 extended)',
    manufacturer: 'Teltonika',
    decoder: 'awcit-ingest',
    route: 'direct',
    listenerPort: 5027,
    public: true,
    identifierType: 'imei',
    models: [
      { manufacturer: 'Teltonika', model: 'FMB920' },
      { manufacturer: 'Teltonika', model: 'FMB130' },
      { manufacturer: 'Teltonika', model: 'FMC130' },
    ],
    notes:
      'The port the client was promised (awcit.tech:5027, TCP, Codec 8). Decoded by apps/ingest so the ' +
      'acknowledgement is ours: a device only resends what we have not acknowledged. Traccar\'s own ' +
      'teltonika row stays DISABLED so no second decoder can read the same device.',
  },
  gt06: {
    lifecycle: 'tested',
    name: 'Concox GT06',
    manufacturer: 'Concox',
    decoder: 'traccar',
    route: 'gateway',
    listenerPort: 5023,
    public: true,
    identifierType: 'imei',
    models: [
      { manufacturer: 'Concox', model: 'GT06N' },
      { manufacturer: 'Concox', model: 'GT06E' },
      { manufacturer: 'Concox', model: 'GT02' },
    ],
    notes:
      'Decoded by Traccar 6.18.1 on 5023 and forwarded to us. Exercised end to end on the isolated ' +
      'environment and by the simulator. The live check that the client\'s own GT06 device still reports ' +
      'through the gateway after the migration is still open (docs/PROTOCOL-ROUTING-ACCEPTANCE.md §2), ' +
      'which is why this is tested rather than verified.',
  },
});
