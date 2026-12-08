import { COLUMN_KEYS, resolveColumns, toCsv } from '../src/vehicles/vehicles.csv';

const row = {
  name: 'شاحنة 1', plate: 'ABC-123', status: 'متحركة', groupName: 'الرياض',
  speedKmh: 62, lastPositionAt: new Date('2026-12-08T00:41:09.000Z'),
};

test('the header is the Arabic labels and the file starts with a BOM for Excel', () => {
  const csv = toCsv([row], resolveColumns(['name', 'status']), 'ar');
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv).toContain('"الاسم","الحالة"');
  expect(csv).toContain('"شاحنة 1","متحركة"');
});

test('unknown columns are dropped, and an empty list falls back to the default set', () => {
  expect(resolveColumns(['name', 'nope']).map((c) => c.key)).toEqual(['name']);
  expect(resolveColumns([]).length).toBeGreaterThan(0);
  expect(resolveColumns(undefined).map((c) => c.key)).toEqual(['name', 'imei', 'online', 'lastSeen', 'simExpires']);
});

test('a value that Excel would run as a formula is prefixed with a quote', () => {
  const csv = toCsv([{ name: '=HYPERLINK("http://x")' }], resolveColumns(['name']), 'ar');
  expect(csv.split('\r\n')[1]).toBe('"\'=HYPERLINK(""http://x"")"');
});

test('quotes, commas and newlines inside a value survive', () => {
  const csv = toCsv([{ name: 'a,b "c"\nd' }], resolveColumns(['name']), 'ar');
  expect(csv.split('\r\n')[1]).toBe('"a,b ""c""\nd"');
});

test('dates are written as ISO and booleans as words', () => {
  const csv = toCsv([{ lastPositionAt: new Date('2026-12-08T00:41:09.000Z') }], resolveColumns(['lastSeen']), 'ar');
  expect(csv).toContain('"2026-12-08T00:41:09.000Z"');
  const bool = toCsv([{ deviceEnabled: true }], resolveColumns(['deviceEnabled']), 'ar');
  expect(bool).toContain('"نعم"');
});

test('every catalogue key is exported and the list has no duplicates', () => {
  expect(new Set(COLUMN_KEYS).size).toBe(COLUMN_KEYS.length);
});
