import { ProtocolManifest, protocolManifests } from '@awcit/protocols';
import { crc16Ibm } from '../src/adapters/teltonika/crc16';

/**
 * The Teltonika manifest, shaped as the direct decoder this build still carries.
 *
 * Since 2026-12-22 the shipped manifest names Traccar as Teltonika's decoder and the gateway as its
 * route, because port 5027 belongs to Traccar (docs/TELTONIKA-VIA-TRACCAR.md). The socket decoder is
 * still compiled in as the rollback path, so the suites that exercise it open a listener with this
 * manifest explicitly - the rule they test (one decoder per device, the socket refuses a gateway
 * device, the protocol switch is fail-closed) has to keep holding for whichever protocol is decoded
 * here next.
 */
export const DIRECT_TELTONIKA: ProtocolManifest = {
  ...protocolManifests().find((m) => m.id === 'teltonika')!,
  decoder: 'awcit-ingest',
  decoderModule: 'teltonika',
  route: 'direct',
};

export interface TestRecord {
  ts: number; lat: number; lon: number; speed: number; sats?: number;
  io1?: Array<[number, number]>; io2?: Array<[number, number]>;
  /** The IO element that triggered this record, as the device reports it. */
  eventIoId?: number;
}

/** Builds a Codec 8 or 8E packet (with preamble, length and CRC) for tests. */
export function buildPacket(codec: 0x08 | 0x8e, records: TestRecord[]): Buffer {
  const ext = codec === 0x8e;
  const idSize = ext ? 2 : 1;
  const put = (v: number, size: number) => { const b = Buffer.alloc(size); b.writeUIntBE(v, 0, size); return b; };
  const parts: Buffer[] = [Buffer.from([codec, records.length])];
  for (const r of records) {
    const ts = Buffer.alloc(8); ts.writeBigUInt64BE(BigInt(r.ts));
    const coord = (v: number) => { const b = Buffer.alloc(4); b.writeInt32BE(Math.round(v * 1e7)); return b; };
    parts.push(ts, Buffer.from([1]), coord(r.lon), coord(r.lat), put(10, 2), put(90, 2), Buffer.from([r.sats ?? 8]), put(r.speed, 2));
    const io1 = r.io1 ?? [], io2 = r.io2 ?? [];
    parts.push(put(r.eventIoId ?? 0, idSize), put(io1.length + io2.length, idSize));
    parts.push(put(io1.length, idSize));
    for (const [id, v] of io1) parts.push(put(id, idSize), put(v, 1));
    parts.push(put(io2.length, idSize));
    for (const [id, v] of io2) parts.push(put(id, idSize), put(v, 2));
    parts.push(put(0, idSize), put(0, idSize));
    if (ext) parts.push(put(0, 2));
  }
  parts.push(Buffer.from([records.length]));
  const data = Buffer.concat(parts);
  return Buffer.concat([Buffer.alloc(4), put(data.length, 4), data, put(crc16Ibm(data), 4)]);
}

export function loginPacket(imei: string): Buffer {
  return Buffer.concat([Buffer.from([0, 15]), Buffer.from(imei, 'ascii')]);
}
