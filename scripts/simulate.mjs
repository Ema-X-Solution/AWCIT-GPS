// Fake FMB920 for demos and tests: sends Codec 8E packets over TCP along a route.
// Usage: node scripts/simulate.mjs <imei> [host] [port] [startLat] [startLon] [speedKmh] [intervalMs] [batteryPct] [externalVoltageMv] [batteryVoltageMv]
// Pass externalVoltageMv 0 to act like a tracker running on its back-up cell (vehicle supply cut).
import net from 'node:net';

const [imei, host = '127.0.0.1', port = '5027', lat0 = '31.2001', lon0 = '29.9187', speed = '60', interval = '2000', battery = '85', externalMv = '12400', batteryMv = '4100'] = process.argv.slice(2);
if (!imei) { console.error('imei required'); process.exit(1); }

function crc16(buf) {
  let crc = 0;
  for (const b of buf) { crc ^= b; for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1; }
  return crc & 0xffff;
}
// Builds one Codec 8E packet (one record, IO: 239 ignition + 113 battery level (1B), 66 external + 67 battery voltage (2B)).
function build(rec) {
  const w = (v, n) => { const b = Buffer.alloc(n); b.writeUIntBE(v, 0, n); return b; };
  const ts = Buffer.alloc(8); ts.writeBigUInt64BE(BigInt(rec.ts));
  const c = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(Math.round(v * 1e7)); return b; };
  const data = Buffer.concat([
    Buffer.from([0x8e, 1]), ts, Buffer.from([1]), c(rec.lon), c(rec.lat), w(10, 2), w(rec.heading, 2), Buffer.from([9]), w(rec.speed, 2),
    w(0, 2), w(2, 2),
    w(2, 2), w(239, 2), w(rec.speed > 3 ? 1 : 0, 1), w(113, 2), w(Number(battery), 1),
    w(2, 2), w(66, 2), w(Number(externalMv), 2), w(67, 2), w(Number(batteryMv), 2),
    w(0, 2), w(0, 2), w(0, 2),
    Buffer.from([1]),
  ]);
  return Buffer.concat([Buffer.alloc(4), w(data.length, 4), data, w(crc16(data), 4)]);
}

let lat = Number(lat0), lon = Number(lon0), heading = 45;
const sock = net.connect(Number(port), host, () => {
  sock.write(Buffer.concat([Buffer.from([0, 15]), Buffer.from(imei)]));
  setInterval(() => {
    const v = Number(speed);
    const meters = (v / 3.6) * (Number(interval) / 1000);
    heading = (heading + (Math.random() * 20 - 10) + 360) % 360;
    lat += (meters * Math.cos((heading * Math.PI) / 180)) / 111320;
    lon += (meters * Math.sin((heading * Math.PI) / 180)) / (111320 * Math.cos((lat * Math.PI) / 180));
    sock.write(build({ ts: Date.now(), lat, lon, speed: v, heading: Math.round(heading) }));
  }, Number(interval));
});
sock.on('data', (d) => process.stdout.write(`ack ${d.toString('hex')}\n`));
sock.on('close', () => process.exit(0));
sock.on('error', (e) => { console.error(e.message); process.exit(1); });
