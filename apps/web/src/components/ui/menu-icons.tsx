/** The glyphs every menu row uses, one map for the whole app, so a command looks the same
 *  wherever it appears. Outlined and solid shapes are mixed the way the platform's own menu is. */
import type { ComponentType } from 'react';

export type MenuIconKey = 'historyHour' | 'historyToday' | 'historyYesterday' | 'commands' | 'edit' | 'follow' | 'share' | 'sharings' | 'activate' | 'alerts' | 'delete';

type P = { className?: string };
const line = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const solid = { viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true } as const;

/** The last hour: a clock with a broken ring. */
const HistoryHour = ({ className }: P) => (
  <svg {...line} className={className}>
    <circle cx="12" cy="12" r="8.8" strokeDasharray="1.7 2.7" />
    <path d="M12 7.4V12l3.1 2" />
  </svg>
);

/** Today: a plain clock. */
const HistoryToday = ({ className }: P) => (
  <svg {...line} className={className}>
    <circle cx="12" cy="12" r="8.8" />
    <path d="M12 7.4V12l3.1 2" />
  </svg>
);

/** Yesterday: a clock with the arrow that turns the day back. */
const HistoryYesterday = ({ className }: P) => (
  <svg {...line} className={className}>
    <path d="M3.4 12a8.6 8.6 0 1 0 2.5-6.1" />
    <path d="M3 4.2v5h5" />
    <path d="M12 7.4V12l3.1 2" />
  </svg>
);

/** Send commands: the platform's own submenu arrow, which is the item's glyph. */
const Commands = ({ className }: P) => (
  <svg {...line} strokeWidth={2.6} className={className}>
    <path d="m9.4 4.8 7.2 7.2-7.2 7.2" />
  </svg>
);

const Edit = ({ className }: P) => (
  <svg {...line} className={className}>
    <rect x="3.4" y="3.4" width="17.2" height="17.2" rx="2.6" />
    <path d="M8.4 15.6l.9-3.4 6.4-6.4 2.4 2.4-6.4 6.4-3.3 1Z" />
  </svg>
);

/** Follow: the solid arrow that moves the map onto the vehicle. */
const Follow = ({ className }: P) => (
  <svg {...solid} className={className}>
    <path d="M3.6 12h13.6" />
    <path d="M12.6 6.4 18.8 12l-6.2 5.6" />
  </svg>
);

/** Share: the solid share nodes with the plus that adds someone. */
const Share = ({ className }: P) => (
  <svg {...solid} className={className}>
    <circle cx="5.8" cy="13.4" r="2.6" />
    <circle cx="14.9" cy="7.2" r="2.6" />
    <circle cx="14.9" cy="18.2" r="2.6" />
    <path d="m8 12.3 5-2.9.85 1.5-5 2.9zM8 14.5l.85-1.5 5 2.9-.85 1.5z" />
    <path d="M19.9 1.6h1.7v4.6h-1.7zM18.45 3.05h4.6v1.7h-4.6z" />
  </svg>
);

/** One entry per command, so a menu never invents its own drawing. */
/** Sharings: two people, one behind the other. */
const Sharings = ({ className }: P) => (
  <svg {...line} className={className}>
    <circle cx="6" cy="12" r="2.4" />
    <circle cx="18" cy="6.2" r="2.4" />
    <circle cx="18" cy="17.8" r="2.4" />
    <path d="M8.2 10.9 15.8 7.3" />
    <path d="M8.2 13.1 15.8 16.7" />
  </svg>
);

/** Activating a device: a signal going out. */
const Activate = ({ className }: P) => (
  <svg {...line} className={className}>
    <path d="M21 3 3.4 10.2l7 3.1 3.1 7L21 3Z" />
  </svg>
);

/** Alerts: a bell. */
const Alerts = ({ className }: P) => (
  <svg {...line} className={className}>
    <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
    <path d="M10.4 20a2 2 0 0 0 3.2 0" />
  </svg>
);

/** Deleting a row: the bin the platform puts beside «حذف». */
const Delete = ({ className }: P) => (
  <svg {...line} className={className}>
    <path d="M4 6.5h16" />
    <path d="M9.5 6.5V4.6h5v1.9" />
    <path d="M6.6 6.5l.9 12.3a1.6 1.6 0 0 0 1.6 1.5h5.8a1.6 1.6 0 0 0 1.6-1.5l.9-12.3" />
    <path d="M10.2 10.4v6.2M13.8 10.4v6.2" />
  </svg>
);

export const MENU_ICONS: Record<MenuIconKey, ComponentType<P>> = {
  historyHour: HistoryHour,
  historyToday: HistoryToday,
  historyYesterday: HistoryYesterday,
  commands: Commands,
  edit: Edit,
  follow: Follow,
  share: Share,
  sharings: Sharings,
  activate: Activate,
  alerts: Alerts,
  delete: Delete,
};
