/** Small line icons, all 24x24 and coloured by the surrounding text. */
type P = { className?: string };
const base = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const MapIcon = ({ className }: P) => <svg {...base} className={className}><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14" /></svg>;
export const TripsIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="6" r="2.2" /><path d="M8 18h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h5" /></svg>;
export const FenceIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10z" /><circle cx="12" cy="11" r="2.2" /></svg>;
export const BellIcon = ({ className }: P) => <svg {...base} className={className}><path d="M6 17V11a6 6 0 1 1 12 0v6l1.5 2h-15zM10 21h4" /></svg>;
export const GearIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></svg>;
export const KeyIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="8" cy="15.5" r="4" /><path d="m11 12.5 8.5-8.5M16 7.5l2.5 2.5" /></svg>;
export const LogoutIcon = ({ className }: P) => <svg {...base} className={className}><path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" /></svg>;
export const ChevronIcon = ({ className }: P) => <svg {...base} className={className}><path d="m9 6 6 6-6 6" /></svg>;
export const MenuIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
export const FitIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="12" r="3.5" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></svg>;
export const LayersIcon = ({ className }: P) => <svg {...base} className={className}><path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5" /></svg>;
export const ListIcon = ({ className }: P) => <svg {...base} className={className}><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg>;
/** The vehicle bubble switch: the platform's filled vehicle arrow with three name lines beside it. */
export const BubbleIcon = ({ className }: P) => <svg {...base} fill="currentColor" stroke="none" className={className}>
  <path d="M4.2 3.4a.9.9 0 0 1 1.2-.5l9.9 4.8a.9.9 0 0 1-.1 1.7l-4.3 1.3-1.4 4.2a.9.9 0 0 1-1.7.1z" />
  <rect x="12.9" y="12.6" width="7" height="2" rx="1" />
  <rect x="12.9" y="16" width="7" height="2" rx="1" />
  <rect x="12.9" y="19.4" width="7" height="2" rx="1" />
</svg>;
export const FullscreenIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>;
export const ReportIcon = ({ className }: P) => <svg {...base} className={className}><path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7M9 9h2" /></svg>;
export const PlusIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 5v14M5 12h14" /></svg>;
export const MinusIcon = ({ className }: P) => <svg {...base} className={className}><path d="M5 12h14" /></svg>;
export const CarIcon = ({ className }: P) => <svg {...base} className={className}><path d="M5 16h14M4 16v-3.2l2-5A2 2 0 0 1 7.9 6.5h8.2a2 2 0 0 1 1.9 1.3l2 5V16M4 16v2.5h3V16M17 16v2.5h3V16M7 12.5h10" /></svg>;
export const SearchIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>;
export const SlidersIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 8h10M18 8h2M4 16h4M12 16h8" /><circle cx="16" cy="8" r="2" /><circle cx="10" cy="16" r="2" /></svg>;
export const FunnelIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 5h16l-6 7v6l-4 2v-8z" /></svg>;
export const KebabIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="5" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="12" cy="19" r="1.4" /></svg>;
export const GaugeIcon = ({ className }: P) => <svg {...base} className={className}><path d="M8.3 19.6a8.6 8.6 0 1 1 7.4 0" /><path d="m12 11.2 3.4-3.6" /><path d="M12 12.8 14.9 17.6H9.1z" /><path d="M12 14.6v1" /></svg>;
/**
 * «تجاوز السرعه»: the reference's speedometer, drawn to its own measurements. A ring open at the
 * bottom (its arc stops at 163° and 60°), the needle up and to the right, and a filled warning
 * triangle inside the ring with its mark knocked out - the triangle's base sits on the box floor and
 * runs past the left edge, which is how the reference draws it too.
 *
 * Every number is measured off the reference's glyph rendered at 400px in its 20x20 box: ring
 * radius 9.05 with a 1.9 stroke, needle 2 wide, triangle apex (6.45, 6.7) with a 1.15 corner.
 */
export const OverspeedIcon = ({ className }: P) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
    <path d="M1.34 12.65A9.05 9.05 0 1 1 14.53 17.84" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    <path d="M10.15 10 14.05 5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path fill="currentColor" fillRule="evenodd" clipRule="evenodd" d="M6.98 7.72 Q6.45 6.7 5.88 7.7 L-0.53 18.95 Q-1.1 19.95 0.05 19.95 L12.25 19.95 Q13.4 19.95 12.87 18.93 L6.98 7.72 Z M5.65 12.43 a0.675 0.675 0 0 1 1.35 0 v2.64 a0.675 0.675 0 0 1 -1.35 0 Z M5.52 17.25 a0.78 0.78 0 1 0 1.56 0 a0.78 0.78 0 1 0 -1.56 0 Z" />
  </svg>
);
export const ClockIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>;
export const FolderIcon = ({ className }: P) => <svg {...base} className={className}><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h9A1.5 1.5 0 0 1 21 10v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" /></svg>;
export const SendIcon = ({ className }: P) => <svg {...base} className={className}><path d="M21 3 3 10.5l7 2.5 2.5 7z" /><path d="m10 13 5-5" /></svg>;
export const CameraIcon = ({ className }: P) => <svg {...base} className={className}><path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h3l1.5-2h6L16.5 7h3A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" /><circle cx="12" cy="13" r="3.2" /></svg>;
export const ShareIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="6" cy="12" r="2.4" /><circle cx="18" cy="6" r="2.4" /><circle cx="18" cy="18" r="2.4" /><path d="m8.2 10.9 7.6-3.8M8.2 13.1l7.6 3.8" /></svg>;
export const DeviceIcon = ({ className }: P) => <svg {...base} className={className}><rect x="4" y="3.5" width="16" height="13" rx="2" /><path d="M9 20.5h6M12 16.5v4M8.5 8.5h7" /></svg>;
export const WrenchIcon = ({ className }: P) => <svg {...base} className={className}><path d="M14.5 3.5a5 5 0 0 0-6.1 6.1L3.5 14.5 6 17l4.9-4.9a5 5 0 0 0 6.1-6.1L14 8l-2-2z" /></svg>;
export const TasksIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 6.5 5.8 8.3 9 5M4 17.5l1.8 1.8L9 16M12 7h8M12 18h8" /></svg>;
export const DriversIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.6M17.5 20a5.4 5.4 0 0 0-1.6-3.8" /></svg>;
export const RoadIcon = ({ className }: P) => <svg {...base} className={className}><path d="M7 3 4 21M17 3l3 18M12 4v3M12 11v3M12 18v3" /></svg>;
export const CasesIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="12" r="8.5" /><path d="M12 8v5M12 16h.01" /></svg>;
export const SummaryIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>;
export const InfoIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="12" r="8.5" /><path d="M12 10.5V16M12 8h.01" /></svg>;
export const CloseIcon = ({ className }: P) => <svg {...base} className={className}><path d="m6 6 12 12M18 6 6 18" /></svg>;
export const CheckIcon = ({ className }: P) => <svg {...base} className={className}><path d="m4 12.5 5 5L20 6.5" /></svg>;
export const EyeIcon = ({ className }: P) => <svg {...base} className={className}><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>;
export const EyeOffIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 4l16 16M9.9 5.7A10.6 10.6 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3.3 4.1M6.2 7.8A16.7 16.7 0 0 0 2 12s3.6 6.5 10 6.5a10.7 10.7 0 0 0 3.5-.6M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>;

export const ClusterIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="12" r="7.6" /><circle cx="12" cy="12" r="2.2" /></svg>;
export const RouteIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="5.5" cy="18.5" r="2" /><circle cx="18.5" cy="5.5" r="2" /><path d="M7.6 18.5h4.9a3.5 3.5 0 0 0 0-7h-1a3.5 3.5 0 0 1 0-7h4.9" /></svg>;
export const PoiIcon = ({ className }: P) => <svg {...base} className={className}><path d="m2.5 19.5 6-9.5 3.6 5.7 2.2-3.2 5.2 7z" /><circle cx="7" cy="6.5" r="1.9" /></svg>;
export const TrailIcon = ({ className }: P) => <svg {...base} className={className}><path d="M6.5 19.5c0-4.2 5.5-3.6 5.5-7.5S17.5 8 17.5 4.5" strokeDasharray="2.2 2.6" /><circle cx="6.5" cy="19.5" r="1.5" /><circle cx="17.5" cy="4.5" r="1.5" /></svg>;
export const PinIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 21v-6M8 3h8l-1 6 3 3H6l3-3z" /></svg>;
export const WidgetsIcon = ({ className }: P) => <svg {...base} className={className}><rect x="3" y="5" width="8" height="14" rx="1.6" /><rect x="14" y="5" width="7" height="6" rx="1.6" /><rect x="14" y="14" width="7" height="5" rx="1.6" /></svg>;

export const SunIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
export const MoonIcon = ({ className }: P) => <svg {...base} className={className}><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /></svg>;
export const RefreshIcon = ({ className }: P) => <svg {...base} className={className}><path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v4.5h-4.5" /></svg>;
export const DownloadIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 4v10M8 10.5l4 4 4-4M5 19h14" /></svg>;
export const PencilIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" /></svg>;
export const TrashIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>;

/**
 * The glyph the platform's object form puts before its title: the filled device arrow from the
 * platform's own icon font (drawn here from that font's outline, so the shape is the same).
 */
export const ObjectArrowIcon = ({ className }: P) => <svg className={className} viewBox="0 0 1024 1024" fill="currentColor" stroke="none" aria-hidden="true">
  <g transform="translate(0 1024) scale(1 -1)">
    <path d="M510 448H128Q138 448 115 448Q107 448 102 448Q94 449 89 451Q82 452 78 456Q62 469 51 482Q37 499 34 514Q34 515 34 516V517Q34 529 43 547Q49 559 60 576Q64 583 75 588Q82 592 94 596Q352 702 481 755Q697 843 870 912Q874 914 882 917Q890 920 894 922Q900 924 906 925Q912 926 918 926Q932 926 945 920Q957 915 968 904Q979 892 984 881Q990 868 990 855Q990 849 988 842Q987 835 984 828Q971 793 953 749Q942 722 920 668Q877 564 792 355Q707 146 664 42Q662 38 656 26Q652 16 649 11Q644 2 640 -4Q629 -17 615 -24Q600 -30 585 -30Q563 -30 545 -19Q526 -7 518 14Q514 25 512 39Q510 51 510 64Z" />
  </g>
</svg>;
export const CalendarIcon = ({ className }: P) => <svg {...base} className={className}><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></svg>;
export const UploadIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 16V4M7.5 8.5 12 4l4.5 4.5M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" /></svg>;
export const FilterIcon = ({ className }: P) => <svg {...base} className={className}><path d="M3.5 5.5h17l-6.5 8v6l-4 2v-8z" /></svg>;

/** A device that lost its link: the same waves as the signal glyph, struck through. */
export const WifiOffIcon = ({ className }: P) => <svg {...base} className={className}><path d="M2 4l20 16" /><path d="M5.5 9.5a13 13 0 0 1 4.2-2.1M18.5 9.5a13 13 0 0 0-3.2-1.7" /><path d="M8.5 13.2a7.5 7.5 0 0 1 3-1.2M15.5 13.2a7.5 7.5 0 0 0-1.6-.9" /><circle cx="12" cy="17.5" r="1" fill="currentColor" stroke="none" /></svg>;
/** A heartbeat line: movement while it lasts. */
export const ActivityIcon = ({ className }: P) => <svg {...base} className={className}><path d="M3 12h3.5l2.5-6 4 12 2.5-6H21" /></svg>;
/** A stopwatch: the duration of something that is running. */
export const TimerIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="12" cy="13.5" r="7.5" /><path d="M12 10v3.5l2.4 1.6M9 2.5h6M12 2.5v3" /></svg>;
/** An hourglass: time passing with nothing happening. */
export const HourglassIcon = ({ className }: P) => <svg {...base} className={className}><path d="M7 3h10M7 21h10M8 3v3.2c0 1.6 1.2 2.6 4 5.8 2.8-3.2 4-4.2 4-5.8V3M8 21v-3.2c0-1.6 1.2-2.6 4-5.8 2.8 3.2 4 4.2 4 5.8V21" /></svg>;
/** The ignition, on. */
export const PowerIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 3v9" /><path d="M7.1 6.3a7.5 7.5 0 1 0 9.8 0" /></svg>;
/** The ignition, off: the same ring broken at the top. */
export const PowerOffIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 3v6" /><path d="M6.8 6.6a7.5 7.5 0 1 0 10.4 0" strokeDasharray="2.4 2.2" /></svg>;
/** A heading arrow: the moment a vehicle starts moving. */
export const NavigationIcon = ({ className }: P) => <svg {...base} className={className}><path d="m12 3 6.5 17-6.5-4.2L5.5 20z" /></svg>;
/** A driver with the cog beside them: the driver changed. */
export const UserCogIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="9" cy="7.5" r="3.5" /><path d="M3 20.5c0-3.3 2.7-5.5 6-5.5 1 0 1.9.2 2.7.6" /><circle cx="17.5" cy="16.5" r="2.2" /><path d="M17.5 12.6v1.7M17.5 18.7v1.7M13.6 16.5h1.7M19.7 16.5h1.7" /></svg>;
/** A driver with a tick: the driver is authorised. */
export const UserCheckIcon = ({ className }: P) => <svg {...base} className={className}><circle cx="9" cy="7.5" r="3.5" /><path d="M3 20.5c0-3.3 2.7-5.5 6-5.5 1.3 0 2.5.3 3.5 1M15.5 18l2 2 4-4.5" /></svg>;
/** A fuel pump: the nozzle beside the body. */
export const FuelIcon = ({ className }: P) => <svg {...base} className={className}><path d="M4 20.5V5.5A1.5 1.5 0 0 1 5.5 4h5A1.5 1.5 0 0 1 12 5.5v15M3 20.5h10" /><path d="M4 10h8" /><path d="M15 8.5h2.2a1.8 1.8 0 0 1 1.8 1.8v6.2a1.6 1.6 0 0 0 3.2 0V9.8l-2.4-2.4" /></svg>;
/** A pin: inside the zone. */
export const MapPinIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10z" /><circle cx="12" cy="11" r="1.6" /></svg>;
/** The same pin, struck through: outside the zone. */
export const MapPinOffIcon = ({ className }: P) => <svg {...base} className={className}><path d="M12 21s-6-5.4-6-10a6 6 0 0 1 9.5-4.9" /><path d="M18 10.2c0 4.4-6 10.8-6 10.8" /><path d="M4 3l16 18" /></svg>;
/** Two pins with the line between them: in and out. */
export const MapPinnedIcon = ({ className }: P) => <svg {...base} className={className}><path d="M8 14s-3.5-3.2-3.5-6a3.5 3.5 0 1 1 7 0c0 2.8-3.5 6-3.5 6z" /><circle cx="8" cy="8" r="1.1" /><path d="M16 21s-3.5-3.2-3.5-6a3.5 3.5 0 1 1 7 0c0 2.8-3.5 6-3.5 6z" /><circle cx="16" cy="15" r="1.1" /></svg>;
/** A pin with a tick: the vehicle stopped at a landmark. */
export const MapPinCheckIcon = ({ className }: P) => <svg {...base} className={className}><path d="M10.5 20.5s-5-4.6-5-8.5a5 5 0 0 1 8.6-3.5" /><circle cx="10.5" cy="12" r="1.3" /><path d="M15 18.5l2 2 4-4.5" /></svg>;
/** A pin with a dash: the vehicle idled at a landmark. */
export const MapPinMinusIcon = ({ className }: P) => <svg {...base} className={className}><path d="M10.5 20.5s-5-4.6-5-8.5a5 5 0 0 1 8.6-3.5" /><circle cx="10.5" cy="12" r="1.3" /><path d="M15.5 18.5h5" /></svg>;
/** A siren: the SOS. */
export const SirenIcon = ({ className }: P) => <svg {...base} className={className}><path d="M6 20.5V12a6 6 0 0 1 12 0v8.5M4 20.5h16" /><path d="M12 3V1.5M4.5 6 3.3 4.8M19.5 6l1.2-1.2" /></svg>;
/** A clipboard with lines: the task's status. */
export const ClipboardListIcon = ({ className }: P) => <svg {...base} className={className}><rect x="5" y="4.5" width="14" height="16" rx="2" /><path d="M9 4.5V3h6v1.5" /><path d="M9 10h6M9 14h6M9 18h3" /></svg>;
/** A clipboard with a plus: a new task. */
export const ClipboardPlusIcon = ({ className }: P) => <svg {...base} className={className}><rect x="5" y="4.5" width="14" height="16" rx="2" /><path d="M9 4.5V3h6v1.5" /><path d="M12 9.5v6M9 12.5h6" /></svg>;
