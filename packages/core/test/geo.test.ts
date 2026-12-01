import { distanceMeters } from '../src';

test('distance between two nearby points', () => {
  const d = distanceMeters(31.2001, 29.9187, 31.2101, 29.9187);
  expect(d).toBeGreaterThan(1100);
  expect(d).toBeLessThan(1120);
});
