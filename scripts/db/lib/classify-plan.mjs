// The decisions this script makes, kept out of the command so a test can run them against a database
// it built by hand - including the case where a device changes between the check and the write.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const { protocolById, normalizeIdentifier } = require('@awcit/protocols');

export function classify(device, traccar) {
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

/**
 * Write the verdicts, re-reading every device first.
 *
 * A route and a Traccar binding are two different decisions: --apply writes routes, and a binding only
 * moves when `bindings` is true. A device whose protocol, route or binding changed between the check
 * and this call is skipped, because the verdict describes the device as it was read, not as it is now.
 */
export async function applyVerdicts(prisma, rows, { bindings }) {
  const skipped = [];
  let applied = 0;
  let bindingsApplied = 0;
  for (const r of rows) {
    if (!r.route) continue;
    const fresh = await prisma.device.findUnique({ where: { id: r.id } });
    if (!fresh) {
      skipped.push({ imei: r.imei, why: 'deleted since the check' });
      continue;
    }
    if (fresh.protocol !== r.protocol || (fresh.traccarDeviceId ?? null) !== r.traccarDeviceId || fresh.route !== r.routeNow) {
      skipped.push({ imei: r.imei, why: 'changed since the check' });
      continue;
    }
    const data = { route: r.route };
    if (bindings && r.setTraccarId !== undefined) {
      data.traccarDeviceId = r.setTraccarId;
      data.traccarUniqueId = r.setTraccarUniqueId;
      bindingsApplied += 1;
    }
    if (bindings && r.clearTraccarId) {
      data.traccarDeviceId = null;
      data.traccarUniqueId = null;
      bindingsApplied += 1;
    }
    await prisma.device.update({ where: { id: r.id }, data });
    applied += 1;
  }
  return { applied, bindingsApplied, skipped };
}
