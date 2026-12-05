/** Small line icons, all 24x24 and coloured by the surrounding text. */
type P = { className?: string };
const base = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const MapIcon = ({ className }: P) => <svg {...base} className={className}><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14" /></svg>;
export const TripsIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="6" r="2.2" /><path d="M8 18h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h5" /></svg>;
export const FenceIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10z" /><circle cx="12" cy="11" r="2.2" /></svg>;
export const BellIcon = ({ className }: P) => <svg {...base} className={className}><path d="M6 17V11a6 6 0 1 1 12 0v6l1.5 2h-15zM10 21h4" /></svg>;
export const GearIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></svg>;
export const LogoutIcon = ({ className }: P) => <svg {...base} className={className}><path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" /></svg>;
export const ChevronIcon = ({ className }: P) => <svg {...base} className={className}><path d="m9 6 6 6-6 6" /></svg>;
export const FitIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="12" r="3.5" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></svg>;
export const LayersIcon = ({ className }: P) => <svg {...base} className={className}><path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5" /></svg>;
export const ListIcon = ({ className }: P) => <svg {...base} className={className}><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg>;
export const FullscreenIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>;
export const ReportIcon = ({ className }: P) => <svg {...base} className={className}><path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7M9 9h2" /></svg>;
export const PlusIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 5v14M5 12h14" /></svg>;
export const MinusIcon = ({ className }: P) => <svg {...base} className={className}><path d="M5 12h14" /></svg>;
