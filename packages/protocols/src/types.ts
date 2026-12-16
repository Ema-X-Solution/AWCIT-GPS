/** Who decodes the protocol. `awcit-ingest` is our own socket listener; `traccar` is the gateway. */
export type Decoder = 'awcit-ingest' | 'traccar';

/**
 * How a device of this protocol reaches us. `direct` devices are decoded by our ingest on their own
 * listener and Traccar never sees them; `gateway` devices are decoded by Traccar and delivered to us
 * on the forward endpoint. The two are exclusive.
 */
export type Route = 'direct' | 'gateway';

/** The identifier a protocol uses to name a device. Only `imei` is an IMEI; nothing is renamed to one. */
export type IdentifierType = 'imei' | 'serial' | 'iccid';

/**
 * How far a protocol has got with us. The four states are separate on purpose: being in the catalog is
 * not support, being switched on is not proof, and only a real device makes a protocol verified.
 */
export type Lifecycle = 'catalogued' | 'enabled' | 'tested' | 'verified';

/** The sockets a protocol can use. `outbound` means we connect out; a device cannot point at us. */
export type Transport = 'tcp' | 'udp' | 'http' | 'outbound';

export interface DeviceModelEntry {
  manufacturer: string;
  model: string;
  notes?: string;
}

export interface ProtocolListener {
  /** `tcp` is one of our own listeners; `traccar` is a port Traccar opens for us. */
  kind: 'tcp' | 'traccar';
  port: number;
  /** True when the port is published on the host, false when it is reachable only inside the network. */
  public: boolean;
}
