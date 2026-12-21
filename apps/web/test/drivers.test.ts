import {
  DEFAULT_DRIVER_PREFS, DRIVER_COLUMNS, cellValue, drawnColumns, driverQuery, orderColumns,
  pageBounds, readDriverPrefs, tableWidth, validateDriverForm, vehicleNames, EMAIL_INVALID, NAME_REQUIRED,
} from '@/lib/drivers';
import type { Driver } from '@/lib/types';

/**
 * The drivers screen's own arithmetic: the columns and their order, what a cell shows, the page line,
 * and the two sentences the form refuses with. The screen is meant to be the platform's own, so the
 * order and the wording are part of the contract, not decoration.
 */

const driver = (over: Partial<Driver> = {}): Driver => ({
  id: 'd1', name: 'سائق اختبار', rfid: null, phone: null, email: null, description: null, nationalId: null,
  currentVehicleId: null, currentVehicleName: null, vehicles: [],
  createdAt: '2026-12-21T00:00:00.000Z', updatedAt: '2026-12-21T00:00:00.000Z', ...over,
});

describe('the columns', () => {
  it('keeps the platform order even when the settings tick them in another', () => {
    expect(orderColumns(['vehicles', 'name', 'phone'])).toEqual(['name', 'phone', 'vehicles']);
  });

  it('starts with «هوية شخصية» hidden, as the platform does', () => {
    expect(DEFAULT_DRIVER_PREFS.columns).not.toContain('nationalId');
    expect(DRIVER_COLUMNS.find((c) => c.key === 'nationalId')?.hiddenByDefault).toBe(true);
  });

  it('draws only what is ticked, plus the action column', () => {
    const prefs = { ...DEFAULT_DRIVER_PREFS, columns: ['name', 'vehicles'] as const };
    const width = tableWidth({ ...prefs, columns: [...prefs.columns] });
    expect(drawnColumns({ ...prefs, columns: [...prefs.columns] }).map((c) => c.key)).toEqual(['name', 'vehicles']);
    expect(width).toBe(149 + 157 + 36);
  });

  it('falls back to the defaults when the saved value no longer fits', () => {
    expect(readDriverPrefs(null)).toEqual(DEFAULT_DRIVER_PREFS);
    expect(readDriverPrefs('not json')).toEqual(DEFAULT_DRIVER_PREFS);
    expect(readDriverPrefs(JSON.stringify({ columns: ['gone'], pageSize: 7 })).pageSize).toBe(20);
    expect(readDriverPrefs(JSON.stringify({ columns: ['gone'] })).columns).toEqual(DEFAULT_DRIVER_PREFS.columns);
  });
});

describe('a cell', () => {
  it('shows a dash for an empty field and the names for the cars', () => {
    expect(cellValue(driver(), 'rfid')).toBe('—');
    expect(cellValue(driver({ vehicles: [{ id: 'v1', name: 'AWCIT_1' }, { id: 'v2', name: 'AWCIT_2' }] }), 'vehicles')).toBe('AWCIT_1، AWCIT_2');
    expect(vehicleNames(driver())).toBe('');
  });

  it('leaves «الجهاز الحالي» empty, because nothing sets it', () => {
    expect(cellValue(driver(), 'currentVehicle')).toBe('—');
  });
});

describe('the page line', () => {
  it('counts from one and stops at the total', () => {
    expect(pageBounds(0, 1, 20)).toEqual({ first: 0, last: 0, pages: 1 });
    expect(pageBounds(37, 1, 20)).toEqual({ first: 1, last: 20, pages: 2 });
    expect(pageBounds(37, 2, 20)).toEqual({ first: 21, last: 37, pages: 2 });
    // A page past the end lands on the last page that exists, never on an empty one.
    expect(pageBounds(37, 9, 20)).toEqual({ first: 21, last: 37, pages: 2 });
  });
});

describe('the form', () => {
  it('refuses an empty name with the platform sentence', () => {
    expect(validateDriverForm({ name: '  ', email: '' })).toEqual({ name: NAME_REQUIRED });
  });

  it('accepts an empty email and refuses a malformed one', () => {
    expect(validateDriverForm({ name: 'سائق', email: '' })).toEqual({});
    expect(validateDriverForm({ name: 'سائق', email: 'abc' })).toEqual({ email: EMAIL_INVALID });
    expect(validateDriverForm({ name: 'سائق', email: 'qa@example.com' })).toEqual({});
  });
});

describe('the request', () => {
  it('carries the search, the cars and the page', () => {
    const query = driverQuery({ q: ' ali ', vehicleIds: ['v1', 'v2'], limit: 20, offset: 20 });
    expect(query).toBe('q=ali&vehicleIds=v1&vehicleIds=v2&limit=20&offset=20');
    expect(driverQuery({ q: '  ', vehicleIds: [], limit: 20, offset: 0 })).toBe('limit=20&offset=0');
  });

  it('carries the filter column only while there is a search', () => {
    expect(driverQuery({ q: 'ali', field: 'rfid', vehicleIds: [], limit: 20, offset: 0 })).toBe('q=ali&field=rfid&limit=20&offset=0');
    expect(driverQuery({ q: '', field: 'rfid', vehicleIds: [], limit: 20, offset: 0 })).toBe('limit=20&offset=0');
  });

  it('carries the sort the settings chose, and never one the api cannot sort by', () => {
    expect(driverQuery({ q: '', vehicleIds: [], limit: 20, offset: 0, sort: 'email', dir: 'desc' }))
      .toBe('sort=email&dir=desc&limit=20&offset=0');
    expect(driverQuery({ q: '', vehicleIds: [], limit: 20, offset: 0, sort: 'vehicles', dir: 'asc' }))
      .toBe('dir=asc&limit=20&offset=0');
  });
});
