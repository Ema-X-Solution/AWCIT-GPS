import { ReportDoc } from '../src/reports/report-doc';
import { renderReportHtml } from '../src/reports/render/html';

/**
 * What an empty report looks like.
 *
 * The reference prints an empty report as a bordered box with the message in it and no table at all,
 * so there is no header over nothing. The test pins that shape, because a header that reappears over
 * an empty table is invisible in a screenshot of a report that has rows.
 */

const base: ReportDoc = {
  lang: 'ar',
  from: new Date('2026-12-21T00:00:00+03:00'),
  to: new Date('2026-12-22T00:00:00+03:00'),
  offsetMinutes: 180,
  tz: 'Asia/Riyadh',
  typeId: 3,
  typeAr: 'الحركة و التوقف',
  typeEn: 'Movement and stops',
  title: 'الحركة و التوقف',
  devices: [{ id: 'v1', name: 'ALBASET 1027', plate: null }],
  columns: [
    { key: 'start', ar: 'بداية', en: 'Start' },
    { key: 'end', ar: 'النهاية', en: 'End' },
  ],
  rows: [],
  summary: [],
  generatedAt: new Date('2026-12-21T03:00:00Z'),
};

describe('an empty report', () => {
  it('has no table header to head nothing', () => {
    const html = renderReportHtml(base);
    expect(html).not.toContain('<thead>');
    expect(html).not.toContain('<th>');
  });

  it('carries the message in a box of its own', () => {
    const html = renderReportHtml(base);
    expect(html).toContain('class="empty"');
    expect(html).toContain('لم يتم العثور على أي شيء في طلبك');
  });

  it('still prints the header once there is a row to head', () => {
    const html = renderReportHtml({ ...base, rows: [['21-12-2026 00:04:51', '21-12-2026 05:50:21']] });
    expect(html).toContain('<thead>');
    expect(html).not.toContain('class="empty"');
  });
});
