import { NormalizedPosition, ParsedFrame, ProtocolSession } from '@awcit/core';
import { crc16x25 } from './gt06.crc';

const START_SHORT = 0x7878;
const START_LONG = 0x7979;
const STOP = Buffer.from([0x0d, 0x0a]);

const PROTOCOL_LOGIN = 0x01;
const PROTOCOL_LOCATION = 0x12;
const PROTOCOL_LOCATION_LBS = 0x22;
const PROTOCOL_HEARTBEAT = 0x13;
const PROTOCOL_ALARM = 0x16;
const PROTOCOL_ALARM_LBS = 0x26;

/** A frame the device sent: protocol number, its serial, and the payload after the protocol byte. */
type Frame = { protocol: number; serial: number; body: Buffer; raw: Buffer };

/**
 * Concox GT06 family parser. Frames are 78 78 <len> <protocol> <info> <serial> <crc16> 0D 0A,
 * or 79 79 <len16> ... for long frames; <len> counts protocol..crc inclusive.
 */
export class Gt06Session implements ProtocolSession {
  private buffer = Buffer.alloc(0);

  push(chunk: Buffer): ParsedFrame[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const out: ParsedFrame[] = [];
    for (;;) {
      const frame = this.takeFrame();
      if (!frame) break;
      const parsed = this.parseFrame(frame);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  /** Pulls one complete frame off the buffer, or null when more bytes are needed. */
  private takeFrame(): Frame | null {
    if (this.buffer.length < 5) return null;
    const start = this.buffer.readUInt16BE(0);
    const long = start === START_LONG;
    if (!long && start !== START_SHORT) {
      // Resync: drop one byte and look for the next start marker.
      this.buffer = this.buffer.subarray(1);
      return null;
    }
    const lengthSize = long ? 2 : 1;
    if (this.buffer.length < 2 + lengthSize) return null;
    const length = long ? this.buffer.readUInt16BE(2) : this.buffer.readUInt8(2);
    const total = 2 + lengthSize + length + 2;
    if (this.buffer.length < total) return null;
    const raw = this.buffer.subarray(0, total);
    this.buffer = this.buffer.subarray(total);
    if (raw[total - 2] !== STOP[0] || raw[total - 1] !== STOP[1]) return null;
    const crcOffset = 2 + lengthSize + length - 2;
    const expected = raw.readUInt16BE(crcOffset);
    const actual = crc16x25(raw.subarray(2, crcOffset));
    if (expected !== actual) return null;
    const protocol = raw.readUInt8(2 + lengthSize);
    const serial = raw.readUInt16BE(crcOffset - 2);
    const body = raw.subarray(2 + lengthSize + 1, crcOffset - 2);
    return { protocol, serial, body, raw };
  }

  private parseFrame(frame: Frame): ParsedFrame | null {
    switch (frame.protocol) {
      case PROTOCOL_LOGIN: {
        const imei = readImei(frame.body);
        if (!imei) return { kind: 'invalid', reason: 'GT06 login without a readable IMEI', fatal: true };
        return {
          kind: 'login',
          imei,
          ack: (accepted: boolean) => (accepted ? ackFrame(frame.protocol, frame.serial) : Buffer.alloc(0)),
        };
      }
      case PROTOCOL_LOCATION:
      case PROTOCOL_ALARM: {
        const position = readLocation(frame.body);
        if (!position) return { kind: 'invalid', reason: 'GT06 location frame too short', fatal: false };
        return {
          kind: 'records',
          records: [position],
          rawHex: frame.raw.toString('hex'),
          ack: () => ackFrame(frame.protocol, frame.serial),
        };
      }
      case PROTOCOL_HEARTBEAT:
      case PROTOCOL_LOCATION_LBS:
      case PROTOCOL_ALARM_LBS:
        return { kind: 'records', records: [], rawHex: frame.raw.toString('hex'), ack: () => ackFrame(frame.protocol, frame.serial) };
      default:
        return { kind: 'invalid', reason: `unsupported GT06 protocol 0x${frame.protocol.toString(16)}`, fatal: false };
    }
  }
}

/** The server's reply repeats the device's protocol number and serial with an empty payload. */
export function ackFrame(protocol: number, serial: number): Buffer {
  const serialBuf = Buffer.alloc(2);
  serialBuf.writeUInt16BE(serial & 0xffff, 0);
  const crcInput = Buffer.concat([Buffer.from([0x05, protocol]), serialBuf]);
  const crc = Buffer.alloc(2);
  crc.writeUInt16BE(crc16x25(crcInput), 0);
  return Buffer.concat([Buffer.from([0x78, 0x78, 0x05, protocol]), serialBuf, crc, STOP]);
}

/** Login carries the IMEI as 8 packed BCD bytes (16 digits, leading zero) or as ASCII digits. */
function readImei(body: Buffer): string | null {
  const ascii = body.subarray(0, Math.min(body.length, 16)).toString('ascii');
  if (/^\d{15,16}$/.test(ascii)) return ascii.slice(-15);
  if (body.length >= 8) {
    let digits = '';
    for (let i = 0; i < 8; i++) digits += String(body[i] >> 4) + String(body[i] & 0x0f);
    if (/^\d{16}$/.test(digits)) return digits.slice(-15);
  }
  return null;
}

/**
 * Location payload: time(6) satellites(1) latitude(4) longitude(4) speed(1) course/status(2).
 * Coordinates are 1/1800000 degree units; status bits 10 and 11 mark south and west.
 */
export function readLocation(body: Buffer): NormalizedPosition | null {
  if (body.length < 18) return null;
  const timestamp = new Date(Date.UTC(2000 + body[0], body[1] - 1, body[2], body[3], body[4], body[5]));
  const satellites = body[6];
  const latRaw = body.readInt32BE(7);
  const lonRaw = body.readInt32BE(11);
  const speedKmh = body[15];
  const flags = body.readUInt16BE(16);
  const south = (flags & 0x0400) !== 0;
  const west = (flags & 0x0800) !== 0;
  const gpsValid = (flags & 0x1000) !== 0;
  return {
    timestamp,
    latitude: (Math.abs(latRaw) / 1_800_000) * (south ? -1 : 1),
    longitude: (Math.abs(lonRaw) / 1_800_000) * (west ? -1 : 1),
    altitude: 0,
    heading: flags & 0x03ff,
    satellites,
    speedKmh,
    gpsValid,
    attributes: {},
  };
}
