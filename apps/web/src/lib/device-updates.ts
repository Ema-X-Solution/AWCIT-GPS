import { Device } from './types';

/** One device the server says reported, and when. */
export interface DeviceSeenUpdate {
  id: string;
  lastSeenAt: string;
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
  const byId = new Map(updates.map((u) => [u.id, u.lastSeenAt]));
  let changed = false;
  const next = devices.map((device) => {
    const lastSeenAt = byId.get(device.id);
    if (!lastSeenAt || device.lastSeenAt === lastSeenAt) return device;
    changed = true;
    return { ...device, lastSeenAt };
  });
  return changed ? next : devices;
}
