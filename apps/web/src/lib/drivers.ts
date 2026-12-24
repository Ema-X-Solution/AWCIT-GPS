import type { Driver } from './types';

/**
 * The drivers screen, in the shape the platform AWCIT compares with draws it: the columns, their
 * order and their widths, the words of the two form errors, and the settings the gear icon holds.
 *
 * The arithmetic lives here rather than in the component so the table, the dialog and the settings
 * dialog cannot drift apart, and so each rule can be tested without a browser.
 */

/** One column of the table, as the gear's settings list it and the table draws it. */
export type DriverColumnKey =
  | 'nationalId' | 'name' | 'currentVehicle' | 'rfid' | 'phone' | 'email' | 'description' | 'vehicles';

export interface DriverColumn {
  key: DriverColumnKey;
  /** Width in pixels, from the platform's own table. */
  width: number;
  /** The platform shows a sort glyph on these. */
  sortable: boolean;
  /** «هوية شخصية» is in the platform's settings and its table never shows it. */
  hiddenByDefault?: boolean;
}

/**
 * The columns in the platform's order, right to left in Arabic: الاسم, الجهاز الحالي, بطاقة السائق
 * RFID, هاتف, البريد الإلكترونى, الوصف, الاجهزة. The personal-ID column has no form field anywhere in
 * the platform, so it starts hidden; the list still offers it, and a row shows a dash when it is on.
 */
export const DRIVER_COLUMNS: DriverColumn[] = [
  { key: 'nationalId', width: 140, sortable: false, hiddenByDefault: true },
  { key: 'name', width: 149, sortable: true },
  { key: 'currentVehicle', width: 123, sortable: true },
  { key: 'rfid', width: 162, sortable: true },
  { key: 'phone', width: 103, sortable: true },
  { key: 'email', width: 224, sortable: true },
  { key: 'description', width: 399, sortable: false },
  { key: 'vehicles', width: 157, sortable: false },
];

/** The narrow column that holds the gear in the header and the ⋮ on each row. */
export const DRIVER_ACTION_WIDTH = 36;

export interface DriverPrefs {
  /** The columns the table draws, in the platform's order. */
  columns: DriverColumnKey[];
  /** The column the search box filters on, as the settings dialog offers it. */
  filterColumn: DriverColumnKey | '';
  /** The column the rows are ordered by; the platform opens on the name. */
  sort: DriverColumnKey;
  dir: 'asc' | 'desc';
  pageSize: number;
}

export const DRIVER_PREFS_KEY = 'awcit.drivers.prefs';

export const DEFAULT_DRIVER_PREFS: DriverPrefs = {
  columns: DRIVER_COLUMNS.filter((c) => !c.hiddenByDefault).map((c) => c.key),
  filterColumn: '',
  sort: 'name',
  dir: 'asc',
  pageSize: 20,
};

/** A saved value that no longer fits (a column removed, a page size nobody offers) falls back. */
export function readDriverPrefs(raw: string | null): DriverPrefs {
  if (!raw) return DEFAULT_DRIVER_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<DriverPrefs>;
    const known = new Set(DRIVER_COLUMNS.map((c) => c.key));
    const columns = (parsed.columns ?? []).filter((c): c is DriverColumnKey => known.has(c as DriverColumnKey));
    const sort = parsed.sort && DRIVER_SORTABLE.includes(parsed.sort) ? parsed.sort : DEFAULT_DRIVER_PREFS.sort;
    return {
      columns: columns.length ? orderColumns(columns) : DEFAULT_DRIVER_PREFS.columns,
      filterColumn: parsed.filterColumn && known.has(parsed.filterColumn) ? parsed.filterColumn : '',
      sort,
      dir: parsed.dir === 'desc' ? 'desc' : 'asc',
      pageSize: [20, 100, 200].includes(Number(parsed.pageSize)) ? Number(parsed.pageSize) : 20,
    };
  } catch {
    return DEFAULT_DRIVER_PREFS;
  }
}

/** Whatever order the settings were ticked in, the table keeps the platform's own order. */
export function orderColumns(keys: DriverColumnKey[]): DriverColumnKey[] {
  const wanted = new Set(keys);
  return DRIVER_COLUMNS.filter((c) => wanted.has(c.key)).map((c) => c.key);
}

/** The columns the table draws, with their widths, in the platform's order. */
export function drawnColumns(prefs: DriverPrefs): DriverColumn[] {
  const wanted = new Set(orderColumns(prefs.columns));
  return DRIVER_COLUMNS.filter((c) => wanted.has(c.key));
}

/** The table's own width: the drawn columns plus the action column. */
export function tableWidth(prefs: DriverPrefs): number {
  return drawnColumns(prefs).reduce((sum, c) => sum + c.width, DRIVER_ACTION_WIDTH);
}

/** The cars a row is on, as one cell reads them. */
export function vehicleNames(driver: Driver): string {
  return driver.vehicles.map((v) => v.name).filter(Boolean).join('، ');
}

/** The one value a column shows for a row; an empty cell is a dash, as the platform draws it. */
export function cellValue(driver: Driver, key: DriverColumnKey): string {
  switch (key) {
    case 'nationalId': return driver.nationalId ?? '—';
    case 'name': return driver.name || '—';
    // The platform's own «تعيين كسائق حالي» control is off, so nothing writes the field; the car the
    // driver is assigned to is the device the row is on, and showing a dash for it read as empty.
    case 'currentVehicle': return driver.currentVehicleName ?? (vehicleNames(driver) || '—');
    case 'rfid': return driver.rfid ?? '—';
    case 'phone': return driver.phone ?? '—';
    case 'email': return driver.email ?? '—';
    case 'description': return driver.description ?? '—';
    case 'vehicles': return vehicleNames(driver) || '—';
  }
}

/** Where one page of rows starts and ends, for the "1–20 من 37" line. */
export function pageBounds(total: number, page: number, perPage: number): { first: number; last: number; pages: number } {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(Math.max(1, page), pages);
  const first = total === 0 ? 0 : (current - 1) * perPage + 1;
  return { first, last: Math.min(current * perPage, total), pages };
}

/** The two messages the platform's form shows, word for word. */
export const NAME_REQUIRED = 'حقل الاسم مطلوب';
export const EMAIL_INVALID = 'البريد الإلكترونى يجب أن يكون عنوان بريد إلكتروني صالحًا';

export interface DriverFormErrors { name?: string; email?: string }

/**
 * The platform's own validation, before anything is sent: the name is required, an email that is
 * there has to look like one, and everything else may be empty. A blank email is not an error.
 */
export function validateDriverForm(form: { name: string; email: string }): DriverFormErrors {
  const errors: DriverFormErrors = {};
  if (form.name.trim() === '') errors.name = NAME_REQUIRED;
  const email = form.email.trim();
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = EMAIL_INVALID;
  return errors;
}

/** The columns the api can sort by, which are the table's sortable ones. */
export const DRIVER_SORTABLE: DriverColumnKey[] = ['name', 'currentVehicle', 'rfid', 'phone', 'email', 'description', 'nationalId'];

/** The query the screen sends: the search, its column, the «مع الأجهزة» cars, the sort and the page. */
export function driverQuery(input: {
  q: string; vehicleIds: string[]; limit: number; offset: number;
  field?: DriverColumnKey | ''; sort?: DriverColumnKey; dir?: 'asc' | 'desc';
}): string {
  const params = new URLSearchParams();
  const q = input.q.trim();
  if (q) params.set('q', q);
  // The filter column only means something while there is a search to apply it to.
  if (q && input.field) params.set('field', input.field);
  for (const id of input.vehicleIds) params.append('vehicleIds', id);
  if (input.sort && DRIVER_SORTABLE.includes(input.sort)) params.set('sort', input.sort);
  if (input.dir) params.set('dir', input.dir);
  params.set('limit', String(input.limit));
  params.set('offset', String(input.offset));
  return params.toString();
}
