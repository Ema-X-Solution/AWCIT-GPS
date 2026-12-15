// Classify every existing device as direct or gateway, and say why, before any routing is activated.
//
// The route a device takes decides who decodes it: `direct` devices are read by our own listener and
// Traccar never sees them; `gateway` devices are read by Traccar and forwarded to us. Defaulting every
// existing row to `direct` would mislabel the GT06 device that already works, so this script does not
// default anything: it looks at each device and decides, and anything it cannot decide is listed and
// left alone.
//
// The evidence it uses, in order:
//   1. the device's protocol, through the registry: a protocol we decode ourselves can only be direct,
//      a protocol Traccar decodes can only be gateway;
//   2. whether Traccar holds a device with the same identifier. A traccar_device_id on its own is not
//      evidence: it can point at a Traccar device that was deleted, or at the wrong one;
//   3. disagreement between the two is reported as undecided, never resolved by guessing.
//
//   node scripts/db/classify-device-routes.mjs --db <url>              report only
//   node scripts/db/classify-device-routes.mjs --db <url> --apply      write route and traccar_unique_id
//   --traccar-db <url>  Traccar's own database, to check its device table. Without it, step 2 is
//                       skipped and every device that needs it is reported as undecided.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const { protocolById, normalizeIdentifier } = require('@awcit/protocols');
const { createPrisma } = require('@awcit/db');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dbArg = args[args.indexOf('--db') + 1];
const traccarArg = args[args.indexOf('--traccar-db') + 1];
if (dbArg) process.env.DATABASE_URL = dbArg;

/** Traccar's device table, read only, purely to answer "does Traccar know this identifier". */
async function traccarDevices(url) {
  if (!url) return null;
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query('select id, uniqueid from tc_devices');
    return new Map(rows.map((r) => [String(r.uniqueid), Number(r.id)]));
  } finally {
    await client.end();
  }
}

function classify(device, traccar) {
  const entry = protocolById(device.protocol);
  if (!entry) {
    return { route: null, verdict: 'undecided', reason: `protocol "${device.protocol}" is not in the registry` };
  }
  const normalized = normalizeIdentifier(device.protocol, device.imei);
  const traccarId = traccar ? traccar.get(normalized) ?? null : null;
  const storedId = device.traccarDeviceId ?? null;

  if (entry.decoder === 'awcit-ingest') {
    if (traccarId !== null) {
      return {
        route: null,
        verdict: 'undecided',
        reason: `protocol ${entry.id} is ours to decode, but Traccar holds device ${traccarId} with this identifier`,
      };
    }
    return {
      route: 'direct',
      verdict: 'direct',
      reason: `protocol ${entry.id} is decoded by our own listener on ${entry.listener.port}`,
      clearTraccarId: storedId !== null ? storedId : null,
    };
  }

  if (traccar === null) {
    return {
      route: null,
      verdict: 'undecided',
      reason: `protocol ${entry.id} is a gateway protocol; pass --traccar-db to check Traccar's device table`,
    };
  }
  if (traccarId === null) {
    return {
      route: null,
      verdict: 'undecided',
      reason: `protocol ${entry.id} is a gateway protocol, but Traccar holds no device with this identifier`,
    };
  }
  if (storedId !== null && storedId !== traccarId) {
    return {
      route: null,
      verdict: 'undecided',
      reason: `stored traccar_device_id ${storedId} disagrees with Traccar's ${traccarId} for this identifier`,
    };
  }
  return {
    route: 'gateway',
    verdict: 'gateway',
    reason: `protocol ${entry.id} is decoded by Traccar, and Traccar holds device ${traccarId} with this identifier`,
    setTraccarId: traccarId,
    setTraccarUniqueId: normalized,
  };
}

const prisma = createPrisma();
const traccar = await traccarDevices(traccarArg);
const rows = [];

try {
  const devices = await prisma.device.findMany({ orderBy: { createdAt: 'asc' } });
  for (const d of devices) {
    const verdict = classify(d, traccar);
    rows.push({
      imei: d.imei,
      protocol: d.protocol,
      enabled: d.enabled,
      routeNow: d.route,
      traccarDeviceId: d.traccarDeviceId ?? null,
      ...verdict,
    });
  }

  if (apply) {
    for (const r of rows) {
      if (!r.route) continue;
      const device = devices.find((d) => d.imei === r.imei);
      const data = { route: r.route };
      if (r.setTraccarId !== undefined) {
        data.traccarDeviceId = r.setTraccarId;
        data.traccarUniqueId = r.setTraccarUniqueId;
      }
      await prisma.device.update({ where: { id: device.id }, data });
    }
  }

  const counts = rows.reduce((acc, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] ?? 0) + 1 }), {});
  console.log(
    JSON.stringify(
      {
        mode: apply ? 'apply' : 'dry-run',
        traccarChecked: traccar !== null,
        devices: rows.length,
        verdicts: counts,
        // A stored Traccar id that the verdict would clear is a correction, and it is only proposed.
        proposedCorrections: rows.filter((r) => r.clearTraccarId).map((r) => ({ imei: r.imei, clearTraccarDeviceId: r.clearTraccarId })),
        rows,
      },
      null,
      2,
    ),
  );
  if (apply) {
    const cleared = rows.filter((r) => r.clearTraccarId);
    for (const c of cleared) {
      const device = devices.find((d) => d.imei === c.imei);
      await prisma.device.update({ where: { id: device.id }, data: { traccarDeviceId: null, traccarUniqueId: null } });
    }
    if (cleared.length > 0) console.error(`cleared ${cleared.length} stale Traccar mapping(s)`);
  }
} finally {
  await prisma.$disconnect();
}
