import { NormalizedPosition, resolveFix } from '@awcit/core';
import { mapIo } from './io-map';

export const CODEC_8 = 0x08;
export const CODEC_8_EXTENDED = 0x8e;

/** Reads big-endian values and throws RangeError when the buffer ends early. */
class Reader {
  private pos = 0;
  constructor(private readonly buf: Buffer) {}
  u8(): number { const v = this.buf.readUInt8(this.pos); this.pos += 1; return v; }
  u16(): number { const v = this.buf.readUInt16BE(this.pos); this.pos += 2; return v; }
  u32(): number { const v = this.buf.readUInt32BE(this.pos); this.pos += 4; return v; }
  i16(): number { const v = this.buf.readInt16BE(this.pos); this.pos += 2; return v; }
  i32(): number { const v = this.buf.readInt32BE(this.pos); this.pos += 4; return v; }
  u64(): number { const v = this.buf.readBigUInt64BE(this.pos); this.pos += 8; return Number(v); }
  skip(n: number): void {
    if (this.pos + n > this.buf.length) throw new RangeError('skip past end');
    this.pos += n;
  }
}

/** Parses the AVL records of a Codec 8 / 8 Extended data field (after codec id and record count). */
export function parseRecords(codec: number, body: Buffer, count: number): NormalizedPosition[] {
  const r = new Reader(body);
  const extended = codec === CODEC_8_EXTENDED;
  const readId = () => (extended ? r.u16() : r.u8());
  const readCount = () => (extended ? r.u16() : r.u8());
  const records: NormalizedPosition[] = [];

  for (let n = 0; n < count; n++) {
    const timestamp = new Date(r.u64());
    r.u8(); // priority
    const longitude = r.i32() / 1e7;
    const latitude = r.i32() / 1e7;
    const altitude = r.i16();
    const heading = r.u16();
    const satellites = r.u8();
    const speedKmh = r.u16();

    const attributes: Record<string, number | boolean | string> = {};
    const eventIoId = readId();
    if (eventIoId !== 0) attributes.eventIoId = eventIoId;
    readCount(); // total IO count, not needed

    for (const size of [1, 2, 4, 8]) {
      const ioCount = readCount();
      for (let i = 0; i < ioCount; i++) {
        const id = readId();
        const value = size === 1 ? r.u8() : size === 2 ? r.u16() : size === 4 ? r.u32() : r.u64();
        mapIo(id, value, attributes);
      }
    }
    if (extended) {
      const xCount = r.u16();
      for (let i = 0; i < xCount; i++) {
        const id = r.u16();
        const len = r.u16();
        r.skip(len); // variable-length IO: not used yet
        attributes[`io_${id}`] = 'variable';
      }
    }

    // One rule for both ingest paths, in packages/core: a zero count is no fix, speed is only kept
    // for a usable fix, and the placeholder (0, 0) is never a position.
    const fix = resolveFix({ latitude, longitude, speedKmh, satellites });
    records.push({
      timestamp, latitude, longitude, altitude, heading,
      satellites: fix.satellites,
      speedKmh: fix.speedKmh,
      gpsValid: fix.gpsValid,
      attributes,
    });
  }
  return records;
}
