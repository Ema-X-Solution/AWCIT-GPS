import { tailPoints } from '../src/lib/trail';

const pts = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => [31 + i * 0.001, 29.9]);

describe('trail length', () => {
  test('keeps the last points, in order', () => {
    expect(tailPoints(pts(10), 3)).toEqual(pts(10).slice(-3));
  });

  test('a length longer than the route keeps the whole route', () => {
    expect(tailPoints(pts(3), 10)).toEqual(pts(3));
  });

  test('zero draws no tail, and an unset length uses the dialog default of 5', () => {
    expect(tailPoints(pts(10), 0)).toEqual([]);
    expect(tailPoints(pts(10), undefined)).toEqual(pts(10).slice(-5));
  });
});
