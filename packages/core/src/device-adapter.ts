import { NormalizedPosition } from './position';

export type ParsedFrame =
  | { kind: 'login'; imei: string; ack: (accepted: boolean) => Buffer }
  | { kind: 'records'; records: NormalizedPosition[]; rawHex: string; ack: () => Buffer }
  | { kind: 'invalid'; reason: string; fatal: boolean };

/** Per-connection parser. Holds partial-frame buffers between chunks. */
export interface ProtocolSession {
  push(chunk: Buffer): ParsedFrame[];
}

/** One adapter per device protocol. Add a new device = add a new adapter. */
export interface DeviceAdapter {
  /** Stored in devices.protocol, e.g. "teltonika". */
  readonly protocol: string;
  createSession(): ProtocolSession;
}
