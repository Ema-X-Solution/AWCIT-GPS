import { TeltonikaSession } from '../src/adapters/teltonika/teltonika.session';
import { buildPacket, loginPacket } from './helpers';

const rec = { ts: 1700000000000, lat: 31.2001, lon: 29.9187, speed: 57, io1: [[239, 1], [113, 85]] as Array<[number, number]>, io2: [[66, 12345], [67, 4100]] as Array<[number, number]> };

// Example packet from Teltonika's Codec 8 documentation (1 record).
const DOC_PACKET = '000000000000003608010000016B40D8EA30010000000000000000000000000000000105021503010101425E0F01F10000601A014E0000000000000000010000C7CF';

describe('TeltonikaSession', () => {
  test('login accepts a 15 digit IMEI and acks 0x01', () => {
    const [f] = new TeltonikaSession().push(loginPacket('356307042441013'));
    expect(f.kind).toBe('login');
    if (f.kind === 'login') {
      expect(f.imei).toBe('356307042441013');
      expect(f.ack(true)).toEqual(Buffer.from([1]));
      expect(f.ack(false)).toEqual(Buffer.from([0]));
    }
  });

  test.each([[0x08], [0x8e]] as const)('parses codec %i records and acks the count', (codec) => {
    const s = new TeltonikaSession();
    s.push(loginPacket('356307042441013'));
    const [f] = s.push(buildPacket(codec, [rec, { ...rec, ts: rec.ts + 1000, speed: 60 }]));
    expect(f.kind).toBe('records');
    if (f.kind !== 'records') return;
    expect(f.records).toHaveLength(2);
    const p = f.records[0];
    expect(p.timestamp.getTime()).toBe(1700000000000);
    expect(p.latitude).toBeCloseTo(31.2001, 6);
    expect(p.longitude).toBeCloseTo(29.9187, 6);
    expect(p.speedKmh).toBe(57);
    expect(p.attributes.ignition).toBe(true);
    expect(p.attributes.externalVoltageMv).toBe(12345);
    expect(p.attributes.batteryVoltageMv).toBe(4100);
    expect(p.attributes.batteryLevelPct).toBe(85);
    expect(p.attributes.io_113).toBe(85);
    expect(f.ack()).toEqual(Buffer.from([0, 0, 0, 2]));
  });

  test('parses the documented Teltonika example packet', () => {
    const s = new TeltonikaSession();
    s.push(loginPacket('356307042441013'));
    const [f] = s.push(Buffer.from(DOC_PACKET, 'hex'));
    expect(f.kind).toBe('records');
    if (f.kind === 'records') {
      expect(f.records).toHaveLength(1);
      expect(f.records[0].timestamp.toISOString()).toBe('2019-06-10T10:04:46.000Z');
      expect(f.records[0].gpsValid).toBe(false); // no fix in the example
    }
  });

  test('waits for the rest of a packet split across chunks', () => {
    const s = new TeltonikaSession();
    s.push(loginPacket('356307042441013'));
    const pkt = buildPacket(0x08, [rec]);
    expect(s.push(pkt.subarray(0, 20))).toHaveLength(0);
    expect(s.push(pkt.subarray(20))).toHaveLength(1);
  });

  test('two packets in one chunk give two frames', () => {
    const s = new TeltonikaSession();
    s.push(loginPacket('356307042441013'));
    const pkt = buildPacket(0x08, [rec]);
    expect(s.push(Buffer.concat([pkt, pkt]))).toHaveLength(2);
  });

  test('bad CRC is reported, not fatal, so no ack is sent', () => {
    const s = new TeltonikaSession();
    s.push(loginPacket('356307042441013'));
    const pkt = buildPacket(0x08, [rec]);
    pkt[pkt.length - 1] ^= 0xff;
    const [f] = s.push(pkt);
    expect(f).toMatchObject({ kind: 'invalid', fatal: false });
  });

  test('oversize length and bad IMEI are fatal', () => {
    const a = new TeltonikaSession();
    a.push(loginPacket('356307042441013'));
    const big = Buffer.alloc(8); big.writeUInt32BE(10 * 1024 * 1024, 4);
    expect(a.push(big)[0]).toMatchObject({ kind: 'invalid', fatal: true });
    expect(new TeltonikaSession().push(Buffer.from([0, 15, ...Buffer.from('35630704244101x')]))[0]).toMatchObject({ fatal: true });
  });
});
