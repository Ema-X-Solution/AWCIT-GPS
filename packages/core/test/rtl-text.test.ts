import { hasArabic, layoutRuns, pdfPlacement, shapeArabic, visualOrder, pdfText } from '../src/rtl-text';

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
    // Alef joins only to what precedes it, so the alef takes the final form and the beh before it
    // keeps the initial form: there is no letter before that beh for it to join to.
    expect(shapeArabic('با')).toBe('\uFE91\uFE8E');
    // A word on its own keeps its isolated shapes.
    expect(shapeArabic('ب')).toBe('\uFE8F');
    // A space breaks the join.
    expect(shapeArabic('ب ب')).toBe('\uFE8F \uFE8F');
  });

  it('keeps a mark with its letter instead of breaking the join', () => {
    // The beh after the mark still takes its final form: the mark does not break the join.
    expect(shapeArabic('بَب')).toBe('\uFE91\u064E\uFE90');
  });

  it('keeps a date, a time and a coordinate pair in one left-to-right run', () => {
    // Split into two runs, a renderer places the time before the date and the pair backwards.
    expect(layoutRuns('21-12-2026 12:16:30')).toEqual([{ text: '21-12-2026 12:16:30', rtl: false }]);
    expect(layoutRuns('50.27000 , 26.41000')).toEqual([{ text: '50.27000 , 26.41000', rtl: false }]);
    expect(layoutRuns('(UTC +3)')).toEqual([{ text: '(UTC +3)', rtl: false }]);
  });

  it('alternates Arabic and numbers in a duration, and leaves a pure label whole', () => {
    expect(layoutRuns('11 ساعة 30 دقيقة 43 ثانية')).toEqual([
      { text: '11', rtl: false },
      { text: ' ساعة ', rtl: true },
      { text: '30', rtl: false },
      { text: ' دقيقة ', rtl: true },
      { text: '43', rtl: false },
      { text: ' ثانية', rtl: true },
    ]);
    expect(layoutRuns('طول الطريق')).toEqual([{ text: 'طول الطريق', rtl: true }]);
    expect(layoutRuns('مدة التحرك 1 ساعة')).toEqual([
      { text: 'مدة التحرك ', rtl: true },
      { text: '1', rtl: false },
      { text: ' ساعة', rtl: true },
    ]);
  });

  it('places a phrase word by word, in logical order, with the spaces kept', () => {
    // Drawn from the right edge in this order, "أقصى سرعة" reads correctly; reversing the words
    // printed "سرعةأقصى" with the gap gone.
    const phrase = pdfPlacement('أقصى سرعة');
    expect(phrase.map((r) => r.text)).toEqual(['أقصى', ' ', 'سرعة']);
    expect(phrase.map((r) => r.text).join('')).toBe('أقصى سرعة');
    expect(pdfPlacement('طول الطريق').map((r) => r.text).join('')).toBe('طول الطريق');
    // A duration alternates a number and a word, and keeps every space between them.
    const duration = pdfPlacement('11 ساعة 30 دقيقة 43 ثانية');
    expect(duration.map((r) => r.text).join('')).toBe('11 ساعة 30 دقيقة 43 ثانية');
    expect(duration.filter((r) => r.text === ' ')).toHaveLength(5);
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
