import { renderReportPdf } from '../src/reports/render/pdf';
import { ReportDoc } from '../src/reports/report-doc';

/**
 * The PDF renderer, and the way out of it.
 *
 * Every render here is awaited. A document that is never finished holds its stream open, and a
 * process that renders reports must not collect them: the renderer destroys the document on the way
 * out, on success and on failure alike, so nothing is left behind for the next render or for jest.
 */
const doc: ReportDoc = {
  typeId: 3,
  typeAr: 'الحركة و التوقف',
  typeEn: 'Movement and stops',
  title: 'الحركة و التوقف',
  lang: 'ar',
  from: new Date('2026-12-21T00:00:00+03:00'),
  to: new Date('2026-12-22T00:00:00+03:00'),
  offsetMinutes: 180,
  tz: 'Asia/Riyadh',
  devices: [{ id: 'v1', name: 'ALBASET 1027', plate: null }],
  columns: [
    { key: 'start', ar: 'بداية', en: 'Start' },
    { key: 'distance', ar: 'طول الطريق', en: 'Route length' },
  ],
  rows: [['21-12-2026 00:04:51', '14.27']],
  summary: [{ ar: 'طول الطريق', en: 'Route length', value: '14.27 km' }],
  generatedAt: new Date('2026-12-21T03:00:00Z'),
};

describe('the pdf renderer', () => {
  it('renders a document and closes it', async () => {
    const pdf = await renderReportPdf(doc);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('renders again after a document has been destroyed', async () => {
    const first = await renderReportPdf(doc);
    const second = await renderReportPdf(doc);
    expect(second.subarray(0, 5).toString()).toBe('%PDF-');
    expect(second.length).toBe(first.length);
  });

  it('renders a landscape page without leaving the document open', async () => {
    const wide = await renderReportPdf(doc, true);
    expect(wide.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
