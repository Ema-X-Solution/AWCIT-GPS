/** The glyphs every menu row uses, one map for the whole app, so a command looks the same
 *  wherever it appears. Outlined and solid shapes are mixed the way the platform's own menu is. */
import type { ComponentType } from 'react';

export type MenuIconKey = 'historyHour' | 'historyToday' | 'historyYesterday' | 'commands' | 'edit' | 'follow' | 'share';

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
    <path d="M4 20h4.2L20 8.2a2.1 2.1 0 0 0 0-3l-1.2-1.2a2.1 2.1 0 0 0-3 0L4 15.8z" />
    <path d="m14.6 5.6 3.8 3.8" />
  </svg>
);

/** Follow: the solid arrow that moves the map onto the vehicle. */
const Follow = ({ className }: P) => (
  <svg {...solid} className={className}>
    <path d="M13.6 4.4 21.2 12l-7.6 7.6v-4.8c-3.3 0-5.9 1.4-7.8 4.1.2-6.6 3.4-11 7.8-11.9z" />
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
export const MENU_ICONS: Record<MenuIconKey, ComponentType<P>> = {
  historyHour: HistoryHour,
  historyToday: HistoryToday,
  historyYesterday: HistoryYesterday,
  commands: Commands,
  edit: Edit,
  follow: Follow,
  share: Share,
};
