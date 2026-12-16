import { Device } from './types';

/** One device the server says reported, and when. */
export interface DeviceSeenUpdate {
  id: string;
  lastSeenAt: string;
  /** Set once a live connection delivered a valid fix, which is what completes an activation. */
  validFix?: boolean;
}

/** True when `candidate` is later than `current`. A missing time is older than any time. */
function isLater(candidate: string, current: string | null | undefined): boolean {
  if (!current) return true;
  return new Date(candidate).getTime() > new Date(current).getTime();
}

/**
 * Applies pushed "last contact" updates to the list already on screen.
 *
 * The row keeps its place: a device that reports does not reorder the table under the operator's
 * cursor. An id that is not in the list is ignored rather than appended - the push says a device
 * reported, not that the list is complete, and a row added here would be missing its vehicle and its
 * first-fix flag. A reconnect refetches the list for exactly that reason.
 */
export function applyDeviceSeen(devices: Device[], updates: DeviceSeenUpdate[]): Device[] {
  if (updates.length === 0) return devices;
  const byId = new Map(updates.map((u) => [u.id, u]));
  let changed = false;
  const next = devices.map((device) => {
    const update = byId.get(device.id);
    if (!update) return device;
    // A message can arrive out of order - two connections, two writes, one socket - and the column
    // only ever moves forward. A later message carrying an earlier moment is ignored.
    const lastSeenAt = isLater(update.lastSeenAt, device.lastSeenAt) ? update.lastSeenAt : device.lastSeenAt;
    const hasValidFix = device.hasValidFix || update.validFix === true;
    if (lastSeenAt === device.lastSeenAt && hasValidFix === device.hasValidFix) return device;
    changed = true;
    return { ...device, lastSeenAt, hasValidFix };
  });
  return changed ? next : devices;
}

/**
 * Reconciles a freshly fetched list with what is already on screen.
 *
 * The fetch is authoritative for every field except "last contact", which may have moved on through a
 * push while the request was in flight: a slow response must not put an older time back on the row.
 */
export function reconcileDevices(current: Device[], fetched: Device[]): Device[] {
  const previous = new Map(current.map((device) => [device.id, device]));
  return fetched.map((device) => {
    const before = previous.get(device.id);
    if (!before) return device;
    const lastSeenAt = isLater(before.lastSeenAt ?? '', device.lastSeenAt) && before.lastSeenAt ? before.lastSeenAt : device.lastSeenAt;
    return { ...device, lastSeenAt, hasValidFix: device.hasValidFix || before.hasValidFix };
  });
}
