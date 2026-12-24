import type { AlertRuleType } from '@awcit/core/browser';
import {
  ActivityIcon, ClipboardListIcon, ClipboardPlusIcon, ClockIcon, FuelIcon, GaugeIcon, HourglassIcon,
  MapPinCheckIcon, MapPinIcon, MapPinMinusIcon, MapPinOffIcon, MapPinnedIcon, NavigationIcon, OverspeedIcon, PoiIcon,
  PowerIcon, PowerOffIcon, RefreshIcon, RouteIcon, SirenIcon, TimerIcon, UserCheckIcon, UserCogIcon,
  WifiOffIcon,
} from '@/components/ui/icons';

/**
 * The glyph of each alert type, in one place.
 *
 * The platform gives every type its own small icon. We do not copy its artwork - that is theirs and
 * this is a commercial product - so each type is matched by shape with a glyph of our own, drawn in
 * `components/ui/icons.tsx` in the same 24×24 stroke as every other icon in the app: one family, one
 * weight, one size on a row.
 *
 * «مدة التوقف» is the one that matches the platform exactly (a clock), verified on screen. «تجاوز السرعه»
 * is a gauge with the ring open at the bottom and the needle up and to the right, which is the shape the
 * platform draws for it; ours used to be a half arc.
 */
export const ALERT_TYPE_ICONS: Record<AlertRuleType, (props: { className?: string }) => React.JSX.Element> = {
  overspeed: OverspeedIcon,
  stop_duration: ClockIcon,
  offline_duration: WifiOffIcon,
  move_duration: ActivityIcon,
  ignition_duration: TimerIcon,
  idle_duration: HourglassIcon,
  // «الاشتعال داخل المحرك ايقاف / تشغيل» is one type covering both states; `ignitionIcon` picks the
  // direction when the event carries one.
  ignition_change: PowerIcon,
  movement_start: NavigationIcon,
  driver_change: UserCogIcon,
  driver_change_permission: UserCheckIcon,
  fuel: FuelIcon,
  geofence_enter: MapPinIcon,
  geofence_exit: MapPinOffIcon,
  geofence_both: MapPinnedIcon,
  sos: SirenIcon,
  distance: RouteIcon,
  poi_stop_duration: MapPinCheckIcon,
  poi_idle_duration: MapPinMinusIcon,
  task_status: ClipboardListIcon,
  device_expiry: WifiOffIcon,
};

/** The two task states the panel draws differently, and the landmark glyph for the POI family. */
const TASK_STATE_ICONS: Record<string, (props: { className?: string }) => React.JSX.Element> = {
  in_progress: RefreshIcon,
  new: ClipboardPlusIcon,
};

/**
 * The glyph for a type. A task-status event that carries its state gets that state's own glyph;
 * everything else gets the type's. An unknown code still draws something, never nothing.
 */
export function AlertTypeIcon({ type, state, className }: { type: AlertRuleType; state?: string | null; className?: string }) {
  const Glyph = (type === 'task_status' && state ? TASK_STATE_ICONS[state] : undefined)
    ?? ALERT_TYPE_ICONS[type]
    ?? PoiIcon;
  return <Glyph className={className} />;
}
