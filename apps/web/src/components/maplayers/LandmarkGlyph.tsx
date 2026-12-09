'use client';
import type { JSX } from 'react';

const base = {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
} as const;

/** The pin glyphs the landmark form offers, keyed by the name the api stores. */
const GLYPHS: Record<string, JSX.Element> = {
  pin: <><path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10z" /><circle cx="12" cy="11" r="2.2" /></>,
  home: <><path d="M4 11 12 4l8 7v9H4z" /><path d="M10 20v-5h4v5" /></>,
  fuel: <><path d="M5 21V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v16M4 21h11" /><path d="M14 9h3a2 2 0 0 1 2 2v6a1.6 1.6 0 0 0 3 0v-6l-2-3" /><path d="M7 8h5" /></>,
  park: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 16V8h2.6a2.4 2.4 0 0 1 0 4.8H9" /></>,
  shop: <><path d="M4 9h16l-1.2 11H5.2z" /><path d="M8.5 9V6.5a3.5 3.5 0 0 1 7 0V9" /></>,
  work: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5h6v2M3 12h18" /></>,
  flag: <><path d="M6 21V4M6 4h11l-1.6 4L17 12H6" /></>,
  star: <><path d="m12 4 2.4 5 5.6.7-4 3.8 1 5.5-5-2.7-5 2.7 1-5.5-4-3.8 5.6-.7z" /></>,
  alert: <><path d="M12 4 2.8 20h18.4z" /><path d="M12 10v4M12 17h.01" /></>,
  truck: <><path d="M3 7h10v9H3zM13 11h4l3 3v2h-7z" /><circle cx="7" cy="18.5" r="1.6" /><circle cx="17" cy="18.5" r="1.6" /></>,
  person: <><circle cx="12" cy="8" r="3.2" /><path d="M5.5 20a6.5 6.5 0 0 1 13 0" /></>,
  camera: <><path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h3L9 5h6l1.5 2h3A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" /><circle cx="12" cy="13" r="3" /></>,
  wrench: <><path d="M14.5 3.5a5 5 0 0 0-6.1 6.1L3.5 14.5 6 17l4.9-4.9a5 5 0 0 0 6.1-6.1L14 8l-2-2z" /></>,
  phone: <><path d="M7 3.5h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 5 5.7 2 2 0 0 1 7 3.5z" /></>,
  mail: <><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></>,
  bank: <><path d="M3 10 12 4l9 6M5 10v9M19 10v9M9 19v-6M15 19v-6M3 20h18" /></>,
  hospital: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M12 8v8M8 12h8" /></>,
  school: <><path d="M3 9 12 4l9 5-9 5z" /><path d="M7 11v6c0 1.7 2.2 3 5 3s5-1.3 5-3v-6" /></>,
  gate: <><path d="M4 20V8l8-4 8 4v12M4 12h16M9 20v-5h6v5" /></>,
  water: <><path d="M12 3s6 6.4 6 10.5A6 6 0 0 1 6 13.5C6 9.4 12 3 12 3z" /></>,
};

export function LandmarkGlyph({ name, className }: { name: string; className?: string }) {
  return <svg {...base} className={className}>{GLYPHS[name] ?? GLYPHS.pin}</svg>;
}
