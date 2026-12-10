import { crc16x25 } from '../src/adapters/gt06/gt06.crc';
import { Gt06Session, ackFrame } from '../src/adapters/gt06/gt06.session';

/**
 * The login frame is the published GT06 example (start 7878, length 0D, protocol 01, IMEI
 * 0123456789012345, serial 0001, CRC 8CDD). It pins the checksum variant: CRC-16/X25.
 */
const LOGIN = '78780D01012345678901234500018CDD0D0A';

/** Location frames are built here from the published field layout (see buildLocation). */
function buildLocation(info: {
  year: number; month: number; day: number; hour: number; minute: number; second: number;
  satellites: number; lat: number; lon: number; speed: number; course: number;
  south?: boolean; west?: boolean; fixed?: boolean; serial?: number;
}): Buffer {
  const body = Buffer.alloc(18);
  body[0] = info.year - 2000;
  body[1] = info.month;
  body[2] = info.day;
  body[3] = info.hour;
  body[4] = info.minute;
  body[5] = info.second;
  body[6] = info.satellites;
  body.writeInt32BE(Math.round(info.lat * 1_800_000), 7);
  body.writeInt32BE(Math.round(info.lon * 1_800_000), 11);
  body[15] = info.speed;
  let flags = info.course & 0x03ff;
  if (info.south) flags |= 0x0400;
  if (info.west) flags |= 0x0800;
  if (info.fixed !== false) flags |= 0x1000;
  body.writeUInt16BE(flags, 16);
  const serial = info.serial ?? 1;
  const serialBuf = Buffer.alloc(2);
  serialBuf.writeUInt16BE(serial, 0);
  const length = 1 + body.length + 2 + 2;
  const crcInput = Buffer.concat([Buffer.from([length, 0x12]), body, serialBuf]);
  const crc = Buffer.alloc(2);
  crc.writeUInt16BE(crc16x25(crcInput), 0);
  return Buffer.concat([Buffer.from([0x78, 0x78, length, 0x12]), body, serialBuf, crc, Buffer.from([0x0d, 0x0a])]);
}

describe('Gt06Session', () => {
  test('the published login frame checksums to 8CDD with CRC-16/X25', () => {
    const raw = Buffer.from(LOGIN, 'hex');
    expect(crc16x25(raw.subarray(2, raw.length - 4))).toBe(0x8cdd);
  });

  test('login frame yields a 15 digit IMEI and a well formed ack', () => {
    const [frame] = new Gt06Session().push(Buffer.from(LOGIN, 'hex'));
    expect(frame.kind).toBe('login');
    if (frame.kind !== 'login') return;
    expect(frame.imei).toBe('123456789012345');
    const ack = frame.ack(true);
    expect(ack.subarray(0, 4)).toEqual(Buffer.from([0x78, 0x78, 0x05, 0x01]));
    expect(ack.subarray(ack.length - 2)).toEqual(Buffer.from([0x0d, 0x0a]));
    expect(ack.readUInt16BE(ack.length - 4)).toBe(crc16x25(ack.subarray(2, ack.length - 4)));
  });

  test('location frame decodes time, coordinates, speed and heading', () => {
    const packet = buildLocation({
      year: 2026, month: 12, day: 10, hour: 9, minute: 30, second: 15,
      satellites: 9, lat: 24.7136, lon: 46.6753, speed: 62, course: 145,
    });
    const [frame] = new Gt06Session().push(packet);
    expect(frame.kind).toBe('records');
    if (frame.kind !== 'records') return;
    const [p] = frame.records;
    expect(p.timestamp.toISOString()).toBe('2026-12-10T09:30:15.000Z');
    expect(p.latitude).toBeCloseTo(24.7136, 4);
    expect(p.longitude).toBeCloseTo(46.6753, 4);
    expect(p.speedKmh).toBe(62);
    expect(p.heading).toBe(145);
    expect(p.satellites).toBe(9);
    expect(p.gpsValid).toBe(true);
  });

  test('south and west status bits flip the sign', () => {
    const packet = buildLocation({
      year: 2026, month: 1, day: 2, hour: 3, minute: 4, second: 5,
      satellites: 7, lat: 33.9, lon: 18.4, speed: 0, course: 0, south: true, west: true,
    });
    const [frame] = new Gt06Session().push(packet);
    if (frame.kind !== 'records') throw new Error('expected records');
    expect(frame.records[0].latitude).toBeCloseTo(-33.9, 4);
    expect(frame.records[0].longitude).toBeCloseTo(-18.4, 4);
  });

  test('a corrupted checksum is dropped without an ack', () => {
    const packet = buildLocation({
      year: 2026, month: 1, day: 2, hour: 3, minute: 4, second: 5,
      satellites: 7, lat: 24.7, lon: 46.6, speed: 10, course: 90,
    });
    packet[10] = packet[10] ^ 0xff;
    const frames = new Gt06Session().push(packet);
    expect(frames).toEqual([]);
  });

  test('a frame split across two chunks is still parsed once complete', () => {
    const packet = buildLocation({
      year: 2026, month: 5, day: 6, hour: 7, minute: 8, second: 9,
      satellites: 5, lat: 30.0444, lon: 31.2357, speed: 33, course: 12, serial: 77,
    });
    const s = new Gt06Session();
    expect(s.push(packet.subarray(0, 10))).toEqual([]);
    const [frame] = s.push(packet.subarray(10));
    expect(frame.kind).toBe('records');
    if (frame.kind !== 'records') return;
    expect(frame.records[0].latitude).toBeCloseTo(30.0444, 4);
    expect(frame.ack()).toEqual(ackFrame(0x12, 77));
  });

  test('heartbeat is acked with no records', () => {
    const serial = Buffer.from([0x00, 0x05]);
    const crcInput = Buffer.concat([Buffer.from([0x05, 0x13]), serial]);
    const crc = Buffer.alloc(2);
    crc.writeUInt16BE(crc16x25(crcInput), 0);
    const packet = Buffer.concat([Buffer.from([0x78, 0x78, 0x05, 0x13]), serial, crc, Buffer.from([0x0d, 0x0a])]);
    const [frame] = new Gt06Session().push(packet);
    expect(frame.kind).toBe('records');
    if (frame.kind !== 'records') return;
    expect(frame.records).toEqual([]);
    expect(frame.ack().readUInt16BE(4)).toBe(5);
  });
});
