// Sends a 20 minute fake trip (Codec 8E, 10 s apart, ending 10 minutes ago, then parked) for demos.
// Usage: node scripts/send-history.mjs <imei> [host] [port]
import net from 'node:net';

const [imei, host = '127.0.0.1', port = '5027'] = process.argv.slice(2);
const crc16 = (buf) => { let c = 0; for (const b of buf) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1; } return c & 0xffff; };
const w = (v, n) => { const b = Buffer.alloc(n); b.writeUIntBE(v, 0, n); return b; };
const coord = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(Math.round(v * 1e7)); return b; };

function record(ts, lat, lon, speed, heading) {
  const t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(ts));
  return Buffer.concat([t, Buffer.from([1]), coord(lon), coord(lat), w(10, 2), w(heading, 2), Buffer.from([9]), w(speed, 2),
    w(0, 2), w(2, 2), w(1, 2), w(239, 2), w(speed > 3 ? 1 : 0, 1), w(1, 2), w(66, 2), w(12400, 2), w(0, 2), w(0, 2), w(0, 2)]);
}
function packet(records) {
  const data = Buffer.concat([Buffer.from([0x8e, records.length]), ...records, Buffer.from([records.length])]);
  return Buffer.concat([Buffer.alloc(4), w(data.length, 4), data, w(crc16(data), 4)]);
}

const start = Date.now() - 32 * 60_000;
const recs = [];
for (let i = 0; i < 120; i++) {
  recs.push(record(start + i * 10_000, 31.19 + i * 0.0009, 29.9 + i * 0.0007 + 0.004 * Math.sin(i / 10), Math.round(40 + 15 * Math.sin(i / 7)), Math.round(40 + 25 * Math.cos(i / 10))));
}
for (let i = 120; i < 160; i++) recs.push(record(start + i * 10_000, 31.19 + 119 * 0.0009, 29.9 + 119 * 0.0007 + 0.004 * Math.sin(11.9), 0, 40));

const sock = net.connect(Number(port), host, async () => {
  sock.write(Buffer.concat([Buffer.from([0, 15]), Buffer.from(imei)]));
  for (let i = 0; i < recs.length; i += 25) {
    await new Promise((r) => setTimeout(r, 300));
    sock.write(packet(recs.slice(i, i + 25)));
  }
  await new Promise((r) => setTimeout(r, 800));
  sock.end();
});
sock.on('close', () => process.exit(0));
sock.on('error', (e) => { console.error(e.message); process.exit(1); });
