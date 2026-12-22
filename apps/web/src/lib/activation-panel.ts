/**
 * The data and the rules behind the activation panel: the carriers' APN settings, the two
 * manufacturers AWCIT sells, their models, and the checks the form makes before it saves.
 *
 * Kept out of the component so the rules can be tested without a browser: which field is missing, and
 * what the panel should say about it, is the whole of the logic here.
 */
export interface ApnPreset {
  key: string;
  carrier: string;
  country: string;
  apn: string;
  username: string;
  password: string;
}

/**
 * The carriers the fleet runs on: Saudi Arabia and the Gulf, which is where AWCIT's customers are.
 * Egypt and the wider list are deliberately absent - a preset that has never been tested on a device
 * is worse than an empty field.
 */
export const APN_PRESETS: ApnPreset[] = [
  { key: 'zain-sa', carrier: 'زين', country: 'السعودية', apn: 'zain', username: '', password: '' },
  { key: 'stc-sa', carrier: 'STC', country: 'السعودية', apn: 'stc', username: '', password: '' },
  { key: 'mobily-sa', carrier: 'موبايلي', country: 'السعودية', apn: 'mobily', username: '', password: '' },
  { key: 'du-ae', carrier: 'du', country: 'الإمارات', apn: 'du', username: '', password: '' },
  { key: 'etisalat-ae', carrier: 'اتصالات', country: 'الإمارات', apn: 'etisalat', username: '', password: '' },
];

export interface Manufacturer { key: string; label: string; series: string[]; protocol: string }

/** Only the brands AWCIT actually supplies: a list of everything would be a list nobody can use. */
export const MANUFACTURERS: Manufacturer[] = [
  { key: 'teltonika', label: 'Teltonika', series: ['FM', 'FMB', 'FMT', 'GH', 'TMT250'], protocol: 'teltonika' },
  { key: 'concox', label: 'Concox (GT06)', series: ['GT06'], protocol: 'gt06' },
];

/** The models the panel offers, per manufacturer, in the order the brand lists them. */
export const DEVICE_MODELS: Record<string, string[]> = {
  teltonika: [
    'FMB920', 'FMB910', 'FMB002', 'FMB020', 'FMB120', 'FMB130', 'FMB140', 'FMB202', 'FMB204', 'FMB208',
    'FMC920', 'FMC130', 'FMC003', 'FMC00A', 'FMM920', 'FMM130', 'FMT100', 'FMT250', 'GH5200', 'TMT250',
  ],
  concox: ['GT06N', 'GT06E', 'GT06S', 'GT100', 'GT300', 'GT800', 'JM-VL01', 'JM-VL02', 'JM-VL03', 'JM-VL04'],
};

/** The manufacturer a model belongs to, so choosing the device can fill the brand in. */
export function manufacturerOf(model: string): string | null {
  for (const [key, models] of Object.entries(DEVICE_MODELS)) if (models.includes(model)) return key;
  return null;
}
