/** The glyphs every menu row uses, one map for the whole app, so a command looks the same
 *  wherever it appears. Solid shapes like the platform's own icons, coloured by the text. */
import type { ComponentType } from 'react';

export type MenuIconKey = 'history' | 'commands' | 'edit' | 'follow' | 'share';

type P = { className?: string };
const box = { viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true } as const;

const History = ({ className }: P) => (
  <svg {...box} className={className}>
    <path fillRule="evenodd" d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2.6a6.4 6.4 0 1 1 0 12.8 6.4 6.4 0 0 1 0-12.8z" />
    <path d="M11.1 7.1h1.8v5.5l3.6 2.1-.9 1.55-4.5-2.65z" />
  </svg>
);

const Commands = ({ className }: P) => (
  <svg {...box} className={className}>
    <path d="M9.3 5.6 10.9 4l8.9 8-8.9 8-1.6-1.6L16.5 12z" />
  </svg>
);

const Edit = ({ className }: P) => (
  <svg {...box} className={className}>
    <path d="M3.6 20.4v-3.9L15.4 4.7l3.9 3.9L7.5 20.4zM20.9 6.9l-3.9-3.9 1.2-1.2a1.2 1.2 0 0 1 1.7 0l2.2 2.2a1.2 1.2 0 0 1 0 1.7z" />
  </svg>
);

const Follow = ({ className }: P) => (
  <svg {...box} className={className}>
    <path fillRule="evenodd" d="M12 4.4a7.6 7.6 0 1 0 0 15.2 7.6 7.6 0 0 0 0-15.2zm0 1.9a5.7 5.7 0 1 1 0 11.4 5.7 5.7 0 0 1 0-11.4z" />
    <circle cx="12" cy="12" r="2.3" />
    <path d="M11.1 1.4h1.8v3.9h-1.8zM11.1 18.7h1.8v3.9h-1.8zM1.4 11.1h3.9v1.8H1.4zM18.7 11.1h3.9v1.8h-3.9z" />
  </svg>
);

const Share = ({ className }: P) => (
  <svg {...box} className={className}>
    <circle cx="6" cy="12" r="2.7" />
    <circle cx="17.3" cy="6.1" r="2.7" />
    <circle cx="17.3" cy="17.9" r="2.7" />
    <path d="m8.4 10.8 6.6-3.6.85 1.6-6.6 3.6zM8.4 13.2l.85-1.6 6.6 3.6-.85 1.6z" />
  </svg>
);

/** One entry per command, so a menu never invents its own drawing. */
export const MENU_ICONS: Record<MenuIconKey, ComponentType<P>> = {
  history: History,
  commands: Commands,
  edit: Edit,
  follow: Follow,
  share: Share,
};
