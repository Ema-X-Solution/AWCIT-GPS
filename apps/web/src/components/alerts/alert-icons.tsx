import type { AlertRuleType } from '@awcit/core/browser';
import {
  BellIcon, CarIcon, ClockIcon, DeviceIcon, FenceIcon, GaugeIcon, PoiIcon, SendIcon, TasksIcon,
} from '@/components/ui/icons';

/**
 * The glyph of each alert type, in one place.
 *
 * The platform gives every type its own small icon. Amr is capturing those from the real account, so
 * the map below is a placeholder that already speaks in type ids: when the real artwork arrives it is
 * replaced here, in this one file, and every screen that draws a type (the panel, the table, the rules
 * list, the type picker) changes with it.
 */
export const ALERT_TYPE_ICONS: Record<AlertRuleType, (props: { className?: string }) => React.JSX.Element> = {
  overspeed: GaugeIcon,
  stop_duration: ClockIcon,
  offline_duration: DeviceIcon,
  move_duration: CarIcon,
  ignition_duration: ClockIcon,
  idle_duration: ClockIcon,
  ignition_change: CarIcon,
  movement_start: CarIcon,
  driver_change: CarIcon,
  driver_change_permission: CarIcon,
  fuel: GaugeIcon,
  geofence_enter: FenceIcon,
  geofence_exit: FenceIcon,
  geofence_both: FenceIcon,
  sos: BellIcon,
  distance: SendIcon,
  poi_stop_duration: PoiIcon,
  poi_idle_duration: PoiIcon,
  task_status: TasksIcon,
  device_expiry: DeviceIcon,
};

/** The glyph for a type, falling back to the bell so an unknown code still draws something. */
export function AlertTypeIcon({ type, className }: { type: AlertRuleType; className?: string }) {
  const Glyph = ALERT_TYPE_ICONS[type] ?? BellIcon;
  return <Glyph className={className} />;
}
