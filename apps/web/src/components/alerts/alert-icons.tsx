import {
  Activity, ClipboardList, ClipboardPlus, Clock, Fuel, Gauge, Hourglass, MapPin, MapPinCheck,
  MapPinMinus, MapPinOff, MapPinned, Navigation, Power, PowerOff, RefreshCw, Route, Siren, Timer,
  UserCheck, UserCog, WifiOff,
} from 'lucide-react';
import type { AlertRuleType } from '@awcit/core/browser';

/**
 * The glyph of each alert type, in one place.
 *
 * The platform gives every type its own small icon. We do not copy its artwork - that is theirs and
 * this is a commercial product - so each type is matched by shape from lucide, the maintained icon
 * set, and the table below is the only place that decides which. A screen that draws a type asks this
 * file, so re-matching a type is one edit here.
 *
 * «مدة التوقف» is the one that matches the platform exactly (a clock), verified on screen.
 */
export const ALERT_TYPE_ICONS: Record<AlertRuleType, typeof Gauge> = {
  overspeed: Gauge,
  stop_duration: Clock,
  offline_duration: WifiOff,
  move_duration: Activity,
  ignition_duration: Timer,
  idle_duration: Hourglass,
  // «الاشتعال داخل المحرك ايقاف / تشغيل» is one type covering both states; the panel shows the
  // direction when the event carries one (see `ignitionIcon`).
  ignition_change: Power,
  movement_start: Navigation,
  driver_change: UserCog,
  driver_change_permission: UserCheck,
  fuel: Fuel,
  geofence_enter: MapPin,
  geofence_exit: MapPinOff,
  geofence_both: MapPinned,
  sos: Siren,
  distance: Route,
  poi_stop_duration: MapPinCheck,
  poi_idle_duration: MapPinMinus,
  task_status: ClipboardList,
  device_expiry: WifiOff,
};

/** The two task states the panel draws differently, and the fallback for the other two. */
const TASK_STATE_ICONS: Record<string, typeof Gauge> = {
  in_progress: RefreshCw,
  new: ClipboardPlus,
};

/**
 * The glyph for a type. A task-status event that carries its state gets that state's own glyph;
 * everything else gets the type's. An unknown code still draws something, never nothing.
 */
export function AlertTypeIcon({ type, state, className }: { type: AlertRuleType; state?: string | null; className?: string }) {
  const Glyph = (type === 'task_status' && state ? TASK_STATE_ICONS[state] : undefined) ?? ALERT_TYPE_ICONS[type] ?? Clock;
  return <Glyph className={className} aria-hidden />;
}
