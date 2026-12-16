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
 * How many devices a buffer may hold. A push for a device the list does not contain yet is either a
 * device registered a moment ago or a row the list will bring with it; either way it is worth keeping,
 * but an unbounded map fed by a busy fleet is not.
 */
export const MAX_BUFFERED_DEVICES = 500;

/**
 * Updates that arrived before the list that explains them.
 *
 * A push can beat the first fetch, or the fetch that follows a registration, and a delta for a row that
 * is not drawn yet would otherwise be dropped: the screen would then show a device as never connected
 * even though the server had already said it reported. The update is kept here and merged into the row
 * the moment the list arrives.
 */
export class DeviceSeenBuffer {
  private readonly pending = new Map<string, DeviceSeenUpdate>();

  record(updates: DeviceSeenUpdate[]): void {
    for (const update of updates) {
      const existing = this.pending.get(update.id);
      if (existing && !isLater(update.lastSeenAt, existing.lastSeenAt)) {
        // Keep the later time, but a valid fix learned from the older message is still true.
        if (update.validFix) this.pending.set(update.id, { ...existing, validFix: true });
        continue;
      }
      this.pending.set(update.id, {
        id: update.id,
        lastSeenAt: update.lastSeenAt,
        validFix: Boolean(update.validFix) || Boolean(existing?.validFix),
      });
    }
    // Oldest first out: a Map keeps insertion order, and the newest devices are the ones on screen.
    while (this.pending.size > MAX_BUFFERED_DEVICES) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }
  }

  /** Empties the buffer and returns what it held, so a fetch can apply it in one pass. */
  drain(): DeviceSeenUpdate[] {
    const updates = [...this.pending.values()];
    this.pending.clear();
    return updates;
  }

  /**
   * Returns the updates for devices the response actually contains, and keeps the rest.
   *
   * A fetch answers for the devices it knows about. Draining everything into it would throw away the
   * update of a device registered after that response was built - and that update would never come
   * back, because the push that carried it is gone. What stays here is bounded like everything else.
   */
  take(deviceIds: string[]): DeviceSeenUpdate[] {
    const known = new Set(deviceIds);
    const taken: DeviceSeenUpdate[] = [];
    for (const [id, update] of [...this.pending]) {
      if (!known.has(id)) continue;
      taken.push(update);
      this.pending.delete(id);
    }
    return taken;
  }

  size(): number {
    return this.pending.size;
  }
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
