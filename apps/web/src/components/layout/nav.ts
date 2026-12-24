import {
  BellIcon, CarIcon, CameraIcon, ClockIcon, DeviceIcon, DriversIcon, FenceIcon, GearIcon,
  PoiIcon, ReportIcon, RoadIcon, SendIcon, ShareIcon, SummaryIcon, TasksIcon, WrenchIcon,
} from '../ui/icons';
import type { Strings } from '@/lib/i18n';

export type NavKey = keyof Omit<Strings['nav'], 'logout' | 'collapse' | 'expand' | 'soon' | 'soonHint'>;

export interface NavItem {
  key: NavKey;
  Icon: (p: { className?: string }) => React.JSX.Element;
  /** Screens that exist today. Items without a route are shown as not available yet. */
  href?: string;
  /** Admin-only screens: the api refuses them for a viewer, so the rail hides them too. */
  adminOnly?: boolean;
}

/**
 * Sidebar order, mirroring the platform AWCIT compares us with.
 * Only the items with an `href` open a screen; the rest are marked as not available yet
 * instead of linking to a blank page.
 */
export const NAV_ITEMS: NavItem[] = [
  { key: 'vehicles', Icon: CarIcon, href: '/' },
  { key: 'alerts', Icon: BellIcon, href: '/alerts' },
  { key: 'history', Icon: ClockIcon, href: '/history' },
  { key: 'reports', Icon: ReportIcon, href: '/reports' },
  { key: 'commands', Icon: SendIcon, href: '/commands' },
  { key: 'camera', Icon: CameraIcon },
  { key: 'sharing', Icon: ShareIcon, href: '/sharing', adminOnly: true },
  // «تفعيل جهاز GPS» is a route of its own that turns the map's list column into the panel; the devices
  // table is reached from the icon in that panel's header.
  { key: 'activation', Icon: DeviceIcon, href: '/activation' },
  { key: 'maintenance', Icon: WrenchIcon },
  { key: 'tasks', Icon: TasksIcon, href: '/tasks' },
  { key: 'drivers', Icon: DriversIcon, href: '/drivers' },
  { key: 'geofences', Icon: FenceIcon, href: '/geofences' },
  // «الطرق» sits above «المعالم المهمة», the order the platform AWCIT compares us with keeps.
  { key: 'roads', Icon: RoadIcon, href: '/roads', adminOnly: true },
  { key: 'landmarks', Icon: PoiIcon, href: '/landmarks', adminOnly: true },
];

/** Pinned to the bottom of the list, after a divider. */
export const NAV_FOOTER: NavItem[] = [{ key: 'summary', Icon: SummaryIcon, href: '/summary' }];

/** Small screens keep the five screens that exist today. */
export const NAV_MOBILE: NavItem[] = NAV_ITEMS.filter((i) => ['vehicles', 'alerts', 'history', 'reports', 'geofences'].includes(i.key));

export const isActive = (path: string, href: string) => (href === '/' ? path === '/' : path.startsWith(href));

export { GearIcon };
