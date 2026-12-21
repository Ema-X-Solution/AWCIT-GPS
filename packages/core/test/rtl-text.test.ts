import { hasArabic, shapeArabic, visualOrder, pdfText } from '../src/rtl-text';

/** The PDF draws left to right, so Arabic has to arrive joined and already in reading order. */
describe('rtl text for the pdf', () => {
  it('knows which cells need the treatment', () => {
    expect(hasArabic('حركة وتوقف')).toBe(true);
    expect(hasArabic('21-12-2026 00:00')).toBe(false);
    expect(hasArabic('ALBASET 1027')).toBe(false);
  });

  it('reverses Arabic but keeps numbers, dates and Latin words whole', () => {
    // Right to left: حركة وتوقف, then 103, then كم/س. Reversing the digits would print "301".
    expect(visualOrder('حركة وتوقف 103 كم/س')).toBe('س/مك 103 فقوتو ةكرح');
    expect(visualOrder('21-12-2026')).toBe('21-12-2026');
    expect(visualOrder('ALBASET 1027')).toBe('ALBASET 1027');
    expect(visualOrder('جهاز: ALBASET 1027')).toBe('ALBASET 1027 :زاهج');
  });

  it('joins a letter to both neighbours when both allow it', () => {
    // Beh joins on both sides: initial then final.
    expect(shapeArabic('بب')).toBe('\uFE91\uFE90');
    // Alef joins only to what precedes it, so the beh before it takes its final form.
    expect(shapeArabic('با')).toBe('\uFE90\uFE8E');
    // A word on its own keeps its isolated shapes.
    expect(shapeArabic('ب')).toBe('\uFE8F');
    // A space breaks the join.
    expect(shapeArabic('ب ب')).toBe('\uFE8F \uFE8F');
  });

  it('keeps a mark with its letter instead of breaking the join', () => {
    // بَ between two joining letters still takes the medial form.
    expect(shapeArabic('بَب')).toBe('\uFE92\u064E\uFE90');
  });

  it('shapes for the pdf without reordering, because the engine reorders', () => {
    // Reversing here as well printed every word mirrored: "الحركة" came out as "ةكرحلا".
    expect(pdfText('الحركة')).toBe(shapeArabic('الحركة'));
    expect(pdfText('الحركة')).not.toBe(visualOrder(shapeArabic('الحركة')));
  });

  it('leaves latin and numbers alone and shapes only what is Arabic', () => {
    expect(pdfText('21-12-2026')).toBe('21-12-2026');
    const shaped = pdfText('جهاز: ALBASET 1027');
    expect(shaped).toContain('ALBASET 1027');
    expect(shaped).not.toMatch(/[\u0621-\u064A]/); // no base letters left: all shaped
  });
});
