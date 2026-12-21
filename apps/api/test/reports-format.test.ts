import { distanceCell, duration, mapCell, speed } from '../src/reports/report-doc';

/**
 * How a figure is written in a report: the reference's own shapes, kept in one place so the table,
 * the summary and the PDF cannot drift apart.
 */
describe('report formats', () => {
  it('writes a duration with the number against its unit, and always shows the seconds', () => {
    expect(duration(5 * 3600 + 45 * 60 + 30, 'ar')).toBe('5ساعة 45دقيقة 30ثانية');
    expect(duration(43 * 60 + 54, 'ar')).toBe('43دقيقة 54ثانية');
    expect(duration(24, 'ar')).toBe('24ثانية');
    expect(duration(0, 'ar')).toBe('0ثانية');
  });

  it('writes a speed with the unit the reference prints beside it', () => {
    expect(speed(116)).toBe('kph 116');
    expect(speed(68.6)).toBe('kph 69');
  });

  it('names the kilometre in the table and keeps km for the summary', () => {
    expect(distanceCell(14270, 'ar')).toBe('14.27 كيلومتر');
    expect(distanceCell(14270, 'en')).toBe('14.27 km');
  });

  it('writes a coordinate pair to five or six decimals with the zeros dropped', () => {
    expect(mapCell(26.28472, 50.19068)).toMatchObject({ text: '50.19068 , 26.28472' });
    expect(mapCell(26.369995, 50.239043)).toMatchObject({ text: '50.239043 , 26.369995' });
    // A whole degree keeps its digits and loses the point.
    expect(mapCell(26, 50)).toMatchObject({ text: '50 , 26' });
  });
});
