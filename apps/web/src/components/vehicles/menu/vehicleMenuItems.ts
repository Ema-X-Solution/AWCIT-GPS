import type { Strings } from '@/lib/i18n';
import { fromZone, zoneParts } from '@/lib/time-zone';
import type { Vehicle } from '@/lib/types';
import type { MenuAction } from '@/components/ui/RowMenu';

const iso = (d: Date) => d.toISOString();

/** The three trip-history shortcuts, worked out at click time. */
export function historyRanges(now: Date = new Date()) {
  // The platform's midnight, not the machine's: a phone in Cairo asks for the same day as the office.
  const p = zoneParts(now);
  const today = fromZone(p.year, p.month, p.day, 0, 0);
  const yesterday = new Date(today.getTime() - 86_400_000);
  return {
    lastHour: { from: iso(new Date(now.getTime() - 3_600_000)), to: iso(now) },
    today: { from: iso(today), to: iso(now) },
    yesterday: { from: iso(yesterday), to: iso(new Date(today.getTime() - 1)) },
  };
}

/**
 * The platform's own history deep link: the template says which day (today, yesterday, the last
 * hour), the device names the vehicle, and the tab names the parameter the chart opens on.
 */
export const tripsHref = (id: string, template: 'hour' | 'today' | 'yesterday', tab = 'speed') =>
  `/history?device=${encodeURIComponent(id)}&template=${template}${tab ? `&tab=${tab}` : ''}`;

export interface VehicleMenuHandlers {
  /** Opens the edit dialog; only the screens that have one pass it. */
  onEdit?: (id: string) => void;
  /** Keeps the map on this vehicle; only the map screen passes it. */
  onFollow?: (id: string) => void;
  /** The vehicle's alerts; every screen that lists vehicles can open them. */
  onAlerts?: (id: string) => void;
  /** Deletes the vehicle; only an admin's screens pass it, and the screen asks first. */
  onDelete?: (id: string) => void;
}

/**
 * One menu for every vehicle row, so the floating list, the table and the map panel cannot
 * drift apart. Entries whose screen does not exist yet stay visible and marked as coming.
 */
export function vehicleMenuItems(v: Vehicle, t: Strings, handlers: VehicleMenuHandlers = {}): MenuAction[] {
  // Order and glyphs follow the platform's row menu: the three history shortcuts first.
  const items: MenuAction[] = [
    { key: 'hour', label: t.menu.lastHour, href: tripsHref(v.id, 'hour'), icon: 'historyHour' },
    { key: 'today', label: t.menu.today, href: tripsHref(v.id, 'today'), icon: 'historyToday' },
    { key: 'yesterday', label: t.menu.yesterday, href: tripsHref(v.id, 'yesterday'), icon: 'historyYesterday' },
    { key: 'commands', label: t.menu.commands, icon: 'commands', soon: true },
    ...(handlers.onEdit ? [{ key: 'edit', label: t.menu.edit, icon: 'edit' as const, onSelect: () => handlers.onEdit?.(v.id) }] : []),
    ...(handlers.onFollow ? [{ key: 'follow', label: t.menu.follow, icon: 'follow' as const, onSelect: () => handlers.onFollow?.(v.id) }] : []),
    { key: 'share', label: t.menu.share, icon: 'share', soon: true },
    { key: 'sharings', label: t.menu.sharings, icon: 'sharings', soon: true },
    { key: 'activate', label: t.menu.activateGps, icon: 'activate', soon: true },
    // The alerts screen exists, so the screens that can open it pass onAlerts and the entry opens it.
    ...(handlers.onAlerts ? [{ key: 'alerts', label: t.menu.alerts, icon: 'alerts' as const, onSelect: () => handlers.onAlerts?.(v.id) }] : []),
    // Last, and in the danger colour: the one entry that removes the row.
    ...(handlers.onDelete ? [{ key: 'delete', label: t.menu.delete, icon: 'delete' as const, danger: true, onSelect: () => handlers.onDelete?.(v.id) }] : []),
  ];
  return items;
}
