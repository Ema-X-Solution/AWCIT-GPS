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
  // A correction is only a correction if it changes something. Handing back the binding
  // unconditionally made an applied run look unapplied: the next dry run read the same verdict,
  // printed the same `setTraccarDeviceId`, and the runbook that reads proposedCorrections before
  // deciding to apply could not tell "already applied" from "not applied yet".
  const storedUniqueId = device.traccarUniqueId ?? null;
  return {
    route: 'gateway',
    verdict: 'gateway',
    reason: `protocol ${entry.id} is decoded by Traccar, and Traccar holds device ${traccarId} with this identifier`,
    ...(storedId !== traccarId ? { setTraccarId: traccarId } : {}),
    ...(storedUniqueId !== normalized ? { setTraccarUniqueId: normalized } : {}),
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
    const data = { route: r.route };
    let movesBinding = false;
    // The two columns move together when both are stale, but a verdict that only corrects one of
    // them (a device already bound by id, still missing its unique id) writes only what it named.
    if (bindings && (r.setTraccarId !== undefined || r.setTraccarUniqueId !== undefined)) {
      if (r.setTraccarId !== undefined) data.traccarDeviceId = r.setTraccarId;
      if (r.setTraccarUniqueId !== undefined) data.traccarUniqueId = r.setTraccarUniqueId;
      movesBinding = true;
    }
    if (bindings && r.clearTraccarId) {
      data.traccarDeviceId = null;
      data.traccarUniqueId = null;
      movesBinding = true;
    }
    // The write is conditional on the state the verdict was computed from - the identifier, the
    // protocol, the route and both binding columns - inside the statement itself, so a concurrent
    // change cannot slip between a check and a write. A row that no longer matches is not written.
    const written = await prisma.device.updateMany({
      where: {
        id: r.id,
        imei: r.imei,
        protocol: r.protocol,
        route: r.routeNow,
        traccarDeviceId: r.traccarDeviceId ?? null,
        traccarUniqueId: r.traccarUniqueId ?? null,
      },
      data,
    });
    if (written.count === 0) {
      skipped.push({ imei: r.imei, why: 'changed since the check' });
      continue;
    }
    applied += 1;
    if (movesBinding) bindingsApplied += 1;
  }
  return { applied, bindingsApplied, skipped };
}
