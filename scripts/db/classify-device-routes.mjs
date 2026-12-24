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
const { createPrisma } = require('@awcit/db');

// Arguments are read by name, and a missing value is a missing value: `argv[indexOf('--db') + 1]`
// silently picked up the next flag when --db was not passed at all, which is how a dry run ends up
// pointing DATABASE_URL at "--apply".
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const value = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const next = argv[i + 1];
  return next === undefined || next.startsWith('--') ? undefined : next;
};

const apply = flag('apply');
const applyBindings = flag('apply-bindings');
const dbArg = value('db');
const traccarArg = value('traccar-db');

if (dbArg === undefined && !process.env.DATABASE_URL) {
  console.error('--db <url> is required (or set DATABASE_URL)');
  process.exit(2);
}
if (dbArg !== undefined) process.env.DATABASE_URL = dbArg;
if (apply && traccarArg === undefined) {
  // Without Traccar's table a gateway device cannot be told apart from a direct one, and a direct
  // verdict clears the stored binding. Refusing here is the difference between a classification and
  // a guess.
  console.error('--apply needs --traccar-db: a route is decided against Traccar, never without it');
  process.exit(2);
}
if (applyBindings && !apply) {
  console.error('--apply-bindings only means something with --apply');
  process.exit(2);
}

const { classify, applyVerdicts } = await import('./lib/classify-plan.mjs');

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


const prisma = createPrisma();
const traccar = await traccarDevices(traccarArg);
const rows = [];

try {
  const devices = await prisma.device.findMany({ orderBy: { createdAt: 'asc' } });
  for (const d of devices) {
    const verdict = classify(d, traccar);
    rows.push({
      id: d.id,
      imei: d.imei,
      protocol: d.protocol,
      enabled: d.enabled,
      routeNow: d.route,
      traccarDeviceId: d.traccarDeviceId ?? null,
      traccarUniqueId: d.traccarUniqueId ?? null,
      ...verdict,
    });
  }

  // Applying a route and moving a Traccar binding are two decisions, so they are two flags. A route
  // alone is what this script was written to do; a binding is a pairing with another system, and it
  // only moves when --apply-bindings says so.
  const outcome = apply
    ? await applyVerdicts(prisma, rows, { bindings: applyBindings })
    : { applied: 0, bindingsApplied: 0, skipped: [] };
  const skipped = outcome.skipped;

  const counts = rows.reduce((acc, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] ?? 0) + 1 }), {});
  console.log(
    JSON.stringify(
      {
        mode: apply ? 'apply' : 'dry-run',
        traccarChecked: traccar !== null,
        devices: rows.length,
        verdicts: counts,
        // A stored Traccar id that the verdict would clear, or one it would set, is a correction, and
        // it is only proposed: --apply writes routes, --apply-bindings is what moves a pairing. A row
        // whose stored binding already matches Traccar is not a correction and is not listed, so a
        // run that has been applied proposes nothing the next time it is read.
        proposedCorrections: rows
          .filter((r) => r.clearTraccarId || r.setTraccarId !== undefined || r.setTraccarUniqueId !== undefined)
          .map((r) => ({
            imei: r.imei,
            ...(r.clearTraccarId ? { clearTraccarDeviceId: r.clearTraccarId } : {}),
            ...(r.setTraccarId !== undefined ? { setTraccarDeviceId: r.setTraccarId } : {}),
            ...(r.setTraccarUniqueId !== undefined ? { setTraccarUniqueId: r.setTraccarUniqueId } : {}),
          })),
        applied: outcome.applied,
        bindingsApplied: outcome.bindingsApplied,
        skipped,
        rows: rows.map(({ id, ...rest }) => rest),
      },
      null,
      2,
    ),
  );
  if (skipped.length > 0) console.error(`skipped ${skipped.length} device(s) that changed since the check`);
} finally {
  await prisma.$disconnect();
}
