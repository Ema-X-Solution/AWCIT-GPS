import { ParsedFrame, ProtocolSession } from '@awcit/core';
import { CODEC_8, CODEC_8_EXTENDED, parseRecords } from './codec8.parser';
import { crc16Ibm } from './crc16';

/** Largest data field we accept. Teltonika sends at most about 1280 bytes. */
export const MAX_DATA_LENGTH = 4096;
const IMEI_LENGTH = 15;

/** Splits the TCP byte stream into login and data frames. */
export class TeltonikaSession implements ProtocolSession {
  private buffer = Buffer.alloc(0);
  private loggedIn = false;
  private dead = false;

  push(chunk: Buffer): ParsedFrame[] {
    if (this.dead) return [];
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const frames: ParsedFrame[] = [];
    for (;;) {
      const frame = this.loggedIn ? this.readData() : this.readLogin();
      if (frame === 'need-more') break;
      frames.push(frame);
      if (frame.kind === 'invalid' && frame.fatal) { this.dead = true; break; }
    }
    return frames;
  }

  private readLogin(): ParsedFrame | 'need-more' {
    if (this.buffer.length < 2) return 'need-more';
    const len = this.buffer.readUInt16BE(0);
    if (len !== IMEI_LENGTH) return { kind: 'invalid', reason: `bad IMEI length ${len}`, fatal: true };
    if (this.buffer.length < 2 + len) return 'need-more';
    const imei = this.buffer.subarray(2, 2 + len).toString('ascii');
    this.buffer = this.buffer.subarray(2 + len);
    if (!/^\d{15}$/.test(imei)) return { kind: 'invalid', reason: 'IMEI is not 15 digits', fatal: true };
    this.loggedIn = true;
    return { kind: 'login', imei, ack: (ok) => Buffer.from([ok ? 1 : 0]) };
  }

  private readData(): ParsedFrame | 'need-more' {
    if (this.buffer.length < 8) return 'need-more';
    if (this.buffer.readUInt32BE(0) !== 0) return { kind: 'invalid', reason: 'bad preamble', fatal: true };
    const dataLen = this.buffer.readUInt32BE(4);
    if (dataLen < 3 || dataLen > MAX_DATA_LENGTH) {
      return { kind: 'invalid', reason: `bad data length ${dataLen}`, fatal: true };
    }
    const total = 8 + dataLen + 4;
    if (this.buffer.length < total) return 'need-more';

    const packet = this.buffer.subarray(0, total);
    this.buffer = this.buffer.subarray(total);
    const data = packet.subarray(8, 8 + dataLen);
    const crc = packet.readUInt32BE(8 + dataLen);
    // A bad CRC is not fatal: we send no ack, so the device resends the packet.
    if (crc16Ibm(data) !== crc) return { kind: 'invalid', reason: 'CRC mismatch', fatal: false };

    const codec = data[0];
    const count = data[1];
    if (data[dataLen - 1] !== count) return { kind: 'invalid', reason: 'record count mismatch', fatal: false };
    if (codec !== CODEC_8 && codec !== CODEC_8_EXTENDED) {
      return { kind: 'invalid', reason: `unsupported codec 0x${codec.toString(16)}`, fatal: false };
    }
    try {
      const records = parseRecords(codec, data.subarray(2, dataLen - 1), count);
      return { kind: 'records', records, rawHex: packet.toString('hex'), ack: () => ackCount(count) };
    } catch {
      return { kind: 'invalid', reason: 'malformed records', fatal: false };
    }
  }
}

function ackCount(count: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(count);
  return b;
}
