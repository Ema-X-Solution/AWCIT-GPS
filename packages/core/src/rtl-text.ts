/**
 * Right-to-left text for the PDF renderer.
 *
 * A PDF has no bidi: every string is drawn left to right, glyph by glyph. The report's HTML is laid
 * out by the browser and needs none of this, but the PDF is built by hand, so an Arabic cell has to
 * reach the page already in the order the eye reads it: rightmost first.
 *
 * Two steps, in this order:
 *  1. `shapeArabic` replaces each letter with its contextual form (initial, medial, final, isolated)
 *     so the letters join, because the PDF engine draws glyphs, not scripts.
 *  2. `visualOrder` flips the string so it reads correctly from the right, while leaving numbers,
 *     dates and Latin words in their own order: reversing "103" would print "301".
 *
 * Pure functions, no dependencies on the platform's own code, so both are unit tested.
 */

/** Any letter in the Arabic blocks the reports print in. */
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** A number, a date or a Latin word: everything that must keep its own left-to-right order. */
const LTR_RUN = /[A-Za-z0-9\u0660-\u0669\u06F0-\u06F9][A-Za-z0-9\u0660-\u0669\u06F0-\u06F9.,:/_%+\-]*/g;

/** A run of nothing but neutrals: a bracket, a dash or a space, with no letter or digit of its own. */
const NEUTRAL_ONLY = /^[\s.,:/·()+\-]+$/;

export const hasArabic = (text: string): boolean => ARABIC.test(text);

/**
 * The string in reading order for a page drawn left to right: runs of Arabic reversed letter by
 * letter, numbers and Latin words kept whole, and the runs themselves laid out right to left.
 *
 * The runs come from `layoutRuns`, the one place that decides what reads left to right, so a Latin
 * word and the number beside it are one run here too. Reversing the parts one by one instead put
 * "ALBASET 1027" on the page as "1027 ALBASET".
 */
export function visualOrder(logical: string): string {
  return layoutRuns(logical)
    .reverse()
    .map((run) => (run.rtl ? [...run.text].reverse().join('') : run.text))
    .join('');
}


export interface TextRun {
  text: string;
  /** True for a run of Arabic, which has to be shaped and is read right to left. */
  rtl: boolean;
}

/**
 * Splits a cell into runs: Arabic, and everything that reads left to right (numbers, dates, times,
 * coordinate pairs, Latin words).
 *
 * Adjacent left-to-right pieces separated by a single space stay together, so "21-12-2026 12:16:30"
 * and "50.27000 , 26.41000" each arrive as one run instead of two that a renderer would then place
 * in the wrong order. A bracket or a dash at the edge of the cell goes with the text beside it, so
 * "(UTC +3)" is one run and not a bracket the renderer puts on the far side of the number.
 */
export function layoutRuns(text: string): TextRun[] {
  const parts: TextRun[] = [];
  let at = 0;
  LTR_RUN.lastIndex = 0;
  for (let m = LTR_RUN.exec(text); m; m = LTR_RUN.exec(text)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index), rtl: true });
    parts.push({ text: m[0], rtl: false });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), rtl: true });

  // Join `26.41000 , 50.27000` and `21-12-2026 12:16:30`: a short neutral gap between two
  // left-to-right pieces belongs to them, not to the Arabic around them.
  const merged: TextRun[] = [];
  for (const part of parts) {
    const previous = merged[merged.length - 1];
    const neutralGap = part.rtl && /^[\s.,:/·()+-]{1,3}$/.test(part.text);
    if (neutralGap && previous && !previous.rtl) {
      merged.pop();
      merged.push({ text: previous.text + part.text, rtl: false });
      continue;
    }
    const last = merged[merged.length - 1];
    if (!part.rtl && last && !last.rtl) {
      merged.pop();
      merged.push({ text: last.text + part.text, rtl: false });
      continue;
    }
    merged.push(part);
  }

  // A bracket or a dash that touches the edge of the cell has no direction of its own, so it reads
  // with the left-to-right text beside it. Left as a run of its own it was placed on the wrong side
  // of that text: "(UTC +3)" arrived as "(" then "UTC +3)".
  if (merged.length > 1 && merged[0].rtl && !merged[1].rtl && NEUTRAL_ONLY.test(merged[0].text)) {
    merged.splice(0, 2, { text: merged[0].text + merged[1].text, rtl: false });
  }
  const tail = merged[merged.length - 1];
  const beside = merged[merged.length - 2];
  if (tail && beside && tail.rtl && !beside.rtl && NEUTRAL_ONLY.test(tail.text)) {
    merged.splice(merged.length - 2, 2, { text: beside.text + tail.text, rtl: false });
  }
  return merged;
}

/** Contextual forms, by Unicode's Arabic presentation forms table. */
type Forms = [isolated: string, final: string, initial: string, medial: string];

const F = (isolated: number, final: number, initial: number, medial: number): Forms => [
  String.fromCharCode(isolated), String.fromCharCode(final), String.fromCharCode(initial), String.fromCharCode(medial),
];

/** Letters that join only to the letter before them. */
const RIGHT_JOINING = new Set([
  'ا', 'أ', 'إ', 'آ', 'د', 'ذ', 'ر', 'ز', 'و', 'ؤ', 'ة', 'ى', 'ء',
]);

/** Letters with a four-form table. Anything absent keeps its isolated shape. */
const FORMS: Record<string, Forms> = {
  'ب': F(0xFE8F, 0xFE90, 0xFE91, 0xFE92),
  'پ': F(0xFB56, 0xFB57, 0xFB58, 0xFB59),
  'ت': F(0xFE95, 0xFE96, 0xFE97, 0xFE98),
  'ث': F(0xFE99, 0xFE9A, 0xFE9B, 0xFE9C),
  'ج': F(0xFE9D, 0xFE9E, 0xFE9F, 0xFEA0),
  'ح': F(0xFEA1, 0xFEA2, 0xFEA3, 0xFEA4),
  'خ': F(0xFEA5, 0xFEA6, 0xFEA7, 0xFEA8),
  'س': F(0xFEB1, 0xFEB2, 0xFEB3, 0xFEB4),
  'ش': F(0xFEB5, 0xFEB6, 0xFEB7, 0xFEB8),
  'ص': F(0xFEB9, 0xFEBA, 0xFEBB, 0xFEBC),
  'ض': F(0xFEBD, 0xFEBE, 0xFEBF, 0xFEC0),
  'ط': F(0xFEC1, 0xFEC2, 0xFEC3, 0xFEC4),
  'ظ': F(0xFEC5, 0xFEC6, 0xFEC7, 0xFEC8),
  'ع': F(0xFEC9, 0xFECA, 0xFECB, 0xFECC),
  'غ': F(0xFECD, 0xFECE, 0xFECF, 0xFED0),
  'ف': F(0xFED1, 0xFED2, 0xFED3, 0xFED4),
  'ق': F(0xFED5, 0xFED6, 0xFED7, 0xFED8),
  'ك': F(0xFED9, 0xFEDA, 0xFEDB, 0xFEDC),
  'ل': F(0xFEDD, 0xFEDE, 0xFEDF, 0xFEE0),
  'م': F(0xFEE1, 0xFEE2, 0xFEE3, 0xFEE4),
  'ن': F(0xFEE5, 0xFEE6, 0xFEE7, 0xFEE8),
  'ه': F(0xFEE9, 0xFEEA, 0xFEEB, 0xFEEC),
  'ي': F(0xFEF1, 0xFEF2, 0xFEF3, 0xFEF4),
  'ى': F(0xFEEF, 0xFEF0, 0xFEEF, 0xFEF0),
  'ة': F(0xFE93, 0xFE94, 0xFE93, 0xFE94),
  'و': F(0xFEED, 0xFEEE, 0xFEED, 0xFEEE),
  'د': F(0xFEA9, 0xFEAA, 0xFEA9, 0xFEAA),
  'ر': F(0xFEAD, 0xFEAE, 0xFEAD, 0xFEAE),
  'ز': F(0xFEAF, 0xFEB0, 0xFEAF, 0xFEB0),
  'ا': F(0xFE8D, 0xFE8E, 0xFE8D, 0xFE8E),
  'أ': F(0xFE83, 0xFE84, 0xFE83, 0xFE84),
  'إ': F(0xFE87, 0xFE88, 0xFE87, 0xFE88),
  'آ': F(0xFE81, 0xFE82, 0xFE81, 0xFE82),
  'ء': F(0xFE80, 0xFE80, 0xFE80, 0xFE80),
  'ؤ': F(0xFE85, 0xFE86, 0xFE85, 0xFE86),
  'ئ': F(0xFE89, 0xFE8A, 0xFE8B, 0xFE8C),
  'لا': F(0xFEFB, 0xFEFC, 0xFEFB, 0xFEFC),
};

/** The letter itself, whatever marks ride on it, so a diacritic does not break the joining. */
const LETTER = /[\u0621-\u064A]/;

/**
 * Replaces each Arabic letter with the form the letters around it call for. Marks (harakat) are kept
 * where they are and do not take part in joining, the way the script treats them.
 */
export function shapeArabic(text: string): string {
  const chars = [...text];
  const isLetter = (c: string | undefined) => !!c && LETTER.test(c);
  // A letter joins to what follows it unless it is right-joining; it joins to what precedes it
  // unless it is a letter that only starts a word.
  const joinsForward = (c: string) => isLetter(c) && !RIGHT_JOINING.has(c as string);
  const joinsBackward = (c: string) => isLetter(c) && c !== 'ء';

  return chars
    .map((c, i) => {
      const forms = FORMS[c];
      if (!forms) return c;
      // Neighbours are read through any marks between them, so "بَ" still joins on both sides.
      let before = i - 1;
      while (before >= 0 && !isLetter(chars[before]) && /[\u064B-\u065F\u0670]/.test(chars[before])) before--;
      let after = i + 1;
      while (after < chars.length && !isLetter(chars[after]) && /[\u064B-\u065F\u0670]/.test(chars[after])) after++;
      const prevJoins = joinsForward(chars[before]);
      const nextJoins = joinsBackward(chars[after]);
      const [isolated, final, initial, medial] = forms;
      if (prevJoins && nextJoins) return medial;
      if (prevJoins) return final;
      if (nextJoins) return initial;
      return isolated;
    })
    .join('');
}

/**
 * A whole cell as the PDF draws it: shaped, and left in logical order.
 *
 * The PDF engine we use (pdfkit) already reorders an Arabic run for display, so reversing it here
 * as well printed every word mirrored: "الحركة" came out as "ةكرحلا". Shaping is the part it does
 * not do, so shaping is all this adds. `visualOrder` stays for any renderer that draws strings
 * exactly as given.
 */
export const pdfText = (text: string): string => (hasArabic(text) ? shapeArabic(text) : text);

/**
 * The items one line is drawn from, in the order they are placed across the page.
 *
 * A PDF engine reverses a single word correctly and a phrase wrongly: "أقصى سرعة" came out
 * "سرعةأقصى", the two words swapped and the space gone. So an Arabic phrase is cut into words here,
 * each word is its own item. The items come back in logical order and the renderer places the first
 * one against the right edge. Spaces are items too, which is what keeps the gap between two words
 * instead of gluing them together.
 */
export function pdfPlacement(text: string): TextRun[] {
  const items: TextRun[] = [];
  for (const run of layoutRuns(text)) {
    if (!run.rtl) { items.push(run); continue; }
    const words = run.text.split(/(\s+)/).filter((piece) => piece.length > 0);
    for (const piece of words) items.push({ text: piece, rtl: /\S/.test(piece) });
  }
  // Logical order: the renderer puts the first item against the right edge, which is where the
  // first thing said in an Arabic sentence belongs. Reversing here as well swapped every phrase.
  return items;
}
