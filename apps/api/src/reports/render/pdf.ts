import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { pdfPlacement, shapeArabic } from '@awcit/core';
import { Cell, ReportDoc, offsetLabel, stamp } from '../report-doc';
import { chartGeometry } from '../report-chart';

/**
 * The report as a PDF, built here rather than by a browser.
 *
 * A PDF has no bidi and no shaping. The engine reorders an Arabic run on its own but not the runs
 * around it, so a cell is laid out here: the text is split into Arabic runs and left-to-right runs
 * (numbers, dates, times, coordinate pairs), each Arabic run is shaped, and the runs are placed one
 * by one from the reading edge. Every cell is measured before it is drawn and shrunk or cut to the
 * column it belongs to, so nothing runs over its neighbour and the table stays inside the margins.
 */

const INK = '#30313D';
const DIM = '#6B7485';
const LINE = '#DDE3E8';
const HEAD = '#F4F7FB';
const ZEBRA = '#FAFBFD';
const LINK = '#1A73E8';
const BRAND = '#0AA2E0';

const FONTS = {
  regular: join(__dirname, '../../../assets/fonts/Amiri-Regular.ttf'),
  bold: join(__dirname, '../../../assets/fonts/Amiri-Bold.ttf'),
};

/**
 * The two faces, read once for the whole process.
 *
 * Registering a font by path lets the engine open the file itself, once per document, and that
 * handle is not ours to close. Reading the bytes here once and handing the document a buffer keeps
 * a render from opening anything, and keeps a process that renders many reports from collecting
 * descriptors it never releases.
 */
let faces: { regular: Buffer; bold: Buffer } | null = null;
const fontData = (): { regular: Buffer; bold: Buffer } => {
  if (!faces) faces = { regular: readFileSync(FONTS.regular), bold: readFileSync(FONTS.bold) };
  return faces;
};
const LOGO = join(__dirname, '../../../assets/brand/awcit-icon-48.png');

const PAD = 3;
const MIN_SIZE = 6;

interface Run { text: string; rtl: boolean; width: number }

/**
 * The items of one line at one size, shaped and measured, in placement order: the engine reverses a
 * word but not a phrase, so a phrase arrives as separate words and spaces, already ordered from the
 * reading edge.
 */
function runsOf(pdf: PDFKit.PDFDocument, text: string, size: number, bold: boolean, fromRight: boolean): Run[] {
  pdf.font(bold ? 'bold' : 'body').fontSize(size);
  const items = pdfPlacement(text);
  const ordered = fromRight ? items : [...items].reverse();
  return ordered.map((run) => {
    const shaped = run.rtl ? shapeArabic(run.text) : run.text;
    return { text: shaped, rtl: run.rtl, width: pdf.widthOfString(shaped) };
  });
}

const totalWidth = (runs: Run[]) => runs.reduce((acc, r) => acc + r.width, 0);

/** Shrink, then cut, until the runs fit the width they are given. */
function fitRuns(pdf: PDFKit.PDFDocument, text: string, width: number, size: number, bold: boolean, fromRight: boolean): { runs: Run[]; size: number } {
  let current = size;
  let runs = runsOf(pdf, text, current, bold, fromRight);
  while (totalWidth(runs) > width && current > MIN_SIZE) {
    current -= 0.5;
    runs = runsOf(pdf, text, current, bold, fromRight);
  }
  if (totalWidth(runs) <= width) return { runs, size: current };
  // Still too wide at the smallest size: cut the last left-to-right run, which is where the tail of
  // a date or a coordinate pair sits.
  const cut = runs.map((r) => ({ ...r }));
  const target = cut[cut.length - 1];
  let chars = [...target.text];
  pdf.font(bold ? 'bold' : 'body').fontSize(current);
  while (chars.length > 1 && totalWidth(cut) - target.width + pdf.widthOfString(`${chars.join('')}…`) > width) chars.pop();
  target.text = `${chars.join('')}…`;
  target.width = pdf.widthOfString(target.text);
  return { runs: cut, size: current };
}

/**
 * Draws one line inside a box. `align` is the edge the text hugs: the reading edge for a right-to-
 * left report, the left edge for an English one. Runs are placed one at a time so their order is
 * ours, not the engine's.
 */
/** Whether a value fits a cell's inner width at a size, measured run by run the way it is drawn. */
function fitsWidth(pdf: PDFKit.PDFDocument, text: string, width: number, size: number, bold: boolean, fromRight: boolean): boolean {
  if (!text) return true;
  return totalWidth(runsOf(pdf, text, size, bold, fromRight)) <= width - PAD * 2;
}

/**
 * A value split into at most two lines that each fit, so a cell wraps instead of losing digits.
 *
 * The reference wraps the same way: a coordinate pair stacks latitude over longitude, and a stamp
 * stacks its date over its time. Anything else splits at its first or last space, which for an
 * Arabic duration keeps its hours and minutes on one line.
 */
function wrapForWidth(pdf: PDFKit.PDFDocument, text: string, width: number, size: number, bold: boolean, fromRight: boolean): string[] {
  if (fitsWidth(pdf, text, width, size, bold, fromRight)) return [text];
  const candidates: string[][] = [];
  const comma = text.indexOf(',');
  if (comma > 0) candidates.push([text.slice(0, comma + 1).trim(), text.slice(comma + 1).trim()]);
  const space = text.indexOf(' ');
  if (space > 0) candidates.push([text.slice(0, space).trim(), text.slice(space + 1).trim()]);
  const lastSpace = text.lastIndexOf(' ');
  if (lastSpace > 0 && lastSpace !== space) candidates.push([text.slice(0, lastSpace).trim(), text.slice(lastSpace + 1).trim()]);
  for (const parts of candidates) {
    if (!parts[1]) continue;
    if (parts.every((part) => fitsWidth(pdf, part, width, size, bold, fromRight))) return parts;
  }
  // Nothing splits cleanly: fall back to the first split and let each line fit itself.
  return candidates.length ? candidates[0] : [text];
}

function drawLine(
  pdf: PDFKit.PDFDocument,
  text: string,
  box: { x: number; y: number; width: number },
  options: { size: number; color: string; bold?: boolean; align: 'start' | 'end' | 'center' },
): void {
  if (!text) return;
  const inner = box.width - PAD * 2;
  const fromRight = options.align === 'end';
  const centered = options.align === 'center';
  const { runs, size } = fitRuns(pdf, text, inner, options.size, !!options.bold, fromRight);
  pdf.font(options.bold ? 'bold' : 'body').fontSize(size).fillColor(options.color);
  const right = box.x + box.width - PAD;
  const left = box.x + PAD;
  if (fromRight) {
    // Placement order is already right to left: the first item hugs the reading edge.
    let cursor = right;
    for (const run of runs) {
      cursor -= run.width;
      pdf.text(run.text, cursor, box.y, { lineBreak: false });
    }
  } else {
    // A centred line is the empty report's message: the box is the table's width, so the message sits
    // in the middle of it rather than against either edge.
    let cursor = centered
      ? box.x + (box.width - runs.reduce((a, run) => a + run.width, 0)) / 2
      : left;
    for (const run of runs) {
      pdf.text(run.text, cursor, box.y, { lineBreak: false });
      cursor += run.width;
    }
  }
}

const cellText = (cell: Cell): string => (typeof cell === 'object' ? cell.text : String(cell));

export function renderReportPdf(doc: ReportDoc, landscape = false): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let pdf: InstanceType<typeof PDFDocument> | null = null;
    let settled = false;

    // One way out, whichever way the render ends: the listeners go, and the document is destroyed,
    // so a finished or a failed render cannot leave a stream behind for the next one.
    const finish = (outcome: { buffer: Buffer } | { error: unknown }) => {
      if (settled) return;
      settled = true;
      if (pdf) {
        pdf.removeAllListeners();
        if (!pdf.destroyed) pdf.destroy();
      }
      if ('buffer' in outcome) resolve(outcome.buffer);
      else reject(outcome.error as Error);
    };

    try {
      const document = new PDFDocument({
        size: 'A4',
        layout: landscape ? 'landscape' : 'portrait',
        margin: 28,
        bufferPages: true,
        info: { Title: doc.title, Author: 'AWCIT GPS', Subject: doc.lang === 'ar' ? doc.typeAr : doc.typeEn },
      });
      pdf = document;
      const chunks: Buffer[] = [];
      document.on('data', (c: Buffer) => chunks.push(c));
      document.on('end', () => finish({ buffer: Buffer.concat(chunks) }));
      document.on('error', (error: Error) => finish({ error }));

      const data = fontData();
      document.registerFont('body', data.regular);
      document.registerFont('bold', data.bold);

      
      const ar = doc.lang === 'ar';
      const left = document.page.margins.left;
      const right = document.page.width - document.page.margins.right;
      const width = right - left;
      const bottom = document.page.height - document.page.margins.bottom - 18;
      const edge: 'start' | 'end' = ar ? 'end' : 'start';
      let y = document.page.margins.top;

      // ---- header: the mark on the reading side, the title under it
      try {
        document.image(LOGO, ar ? right - 26 : left, y, { width: 26, height: 26 });
      } catch { /* a missing asset must not cost the whole report */ }
      drawLine(document, 'AWCIT GPS', { x: left, y: y + 3, width: width - 36 }, { size: 14, color: INK, bold: true, align: edge });
      drawLine(document, ar ? 'تتبع المركبات' : 'VEHICLE TRACKING', { x: left, y: y + 22, width: width - 36 }, { size: 7.5, color: DIM, align: edge });
      y += 36;
      drawLine(document, doc.title, { x: left, y, width }, { size: 12, color: INK, bold: true, align: edge });
      y += 18;
      document.moveTo(left, y).lineTo(right, y).lineWidth(0.8).strokeColor(LINE).stroke();
      y += 8;

      // ---- the period card: the period with its offset, the report type, the devices
      const period = doc.from && doc.to
        ? `${ar ? 'الفترة' : 'Period'}: ${stamp(doc.from, doc.tz)} - ${stamp(doc.to, doc.tz)} (${offsetLabel(doc.offsetMinutes)})`
        : `${ar ? 'التاريخ' : 'Date'}: ${stamp(doc.generatedAt, doc.tz)} (${offsetLabel(doc.offsetMinutes)})`;
      const typeLine = `${ar ? 'نوع التقرير' : 'Report type'}: ${ar ? doc.typeAr : doc.typeEn}`;
      const deviceLine = `${ar ? 'جهاز' : 'Device'}: ${doc.devices.map((d) => d.name).join(' | ')}`;
      const cardHeight = 36;
      document.roundedRect(left, y, width, cardHeight, 5).lineWidth(0.8).strokeColor(LINE).stroke();
      drawLine(document, period, { x: left, y: y + 6, width }, { size: 8.5, color: INK, bold: true, align: edge });
      drawLine(document, typeLine, { x: left, y: y + 20, width }, { size: 8, color: INK, align: edge });
      y += cardHeight + 6;
      drawLine(document, deviceLine, { x: left, y, width }, { size: 8, color: INK, align: edge });
      y += 16;

      // ---- the table: columns sized to the page, drawn from the reading edge
      const columns = doc.columns;
      const weights = columns.map((c) => {
        // A timestamp needs room for `21-12-2026 05:50:21`; a duration for `6ساعة 50دقيقة 34ثانية`.
        if (['tripStart', 'tripEnd', 'movingStart', 'movingEnd', 'startDate', 'endDate'].includes(c.key)) return 1.75;
        if (['moving', 'stopped', 'idle', 'engineOn', 'engineHours', 'tripTime', 'tripLength', 'distance'].includes(c.key)) return 1.5;
        if (['tripStartPlace', 'startPlace', 'endPlace'].includes(c.key)) return 1.6;
        if (c.key === 'geofenceExits') return 1.9;
        if (c.key === 'odometer') return 1.5;
        if (['maxSpeed', 'avgSpeed', 'overspeed', 'overspeedRun'].includes(c.key)) return 1.35;
        if (['stops'].includes(c.key)) return 1.15;
        if (c.key === 'date' || c.key === 'start' || c.key === 'end' || c.key === 'time' || c.key === 'duration') return 1.5;
        if (c.key === 'location' || c.key === 'from' || c.key === 'to') return 1.45;
        if (c.key === 'idle') return 1.25;
        if (c.key === 'device') return 1.45;
        // A zone's name is a long identifier, not a word: it needs the room to print without being cut.
        if (c.key === 'zone') return 1.7;
        if (c.key === 'status') return 0.9;
        return 1;
      });
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      const widths = weights.map((w) => (width * w) / totalWeight);
      // x of each column, from the reading edge: the first column is the rightmost in Arabic.
      const columnX = widths.map((_, i) => (ar
        ? right - widths.slice(0, i + 1).reduce((a, b) => a + b, 0)
        : left + widths.slice(0, i).reduce((a, b) => a + b, 0)));
      // A wide table gets smaller type: eleven columns at the default size print cut in half, and a
      // report a reader has to guess at is worse than one set a point smaller.
      const cellSize = columns.length > 12 ? 5.8 : columns.length > 10 ? 6.2 : columns.length > 8 ? 6.8 : 7.5;
      const rowHeight = 17;
      const groups = doc.headerGroups ?? [];
      const groupAt = new Map<number, (typeof groups)[number]>();
      groups.forEach((g) => g.columns.forEach((c) => groupAt.set(c, g)));
      const headerHeight = groups.length === 0 ? 20 : 32;

      const drawHeader = (top: number) => {
        // A long column name wraps to a second line and the band grows with it, on both the plain
        // band and the two-row grouped one, so no name is cut the way "عداد المسافات" was.
        const plainLines = columns.map((column, i) => wrapForWidth(document, ar ? column.ar : column.en, widths[i], cellSize, true, ar));
        const plainLinesMax = Math.max(1, ...plainLines.map((l) => l.length));
        const groupLabelLines = groups.map((g) => {
          const xs = g.columns.map((c) => columnX[c]);
          const groupX = Math.min(...xs);
          const groupWidth = g.columns.reduce((acc, c) => acc + widths[c], 0);
          return wrapForWidth(document, ar ? g.ar : g.en, groupWidth, 7.5, true, ar);
        });
        const groupLinesMax = groups.length ? Math.max(1, ...groupLabelLines.map((l) => l.length)) : 1;
        const band = groups.length === 0
          ? headerHeight + (plainLinesMax - 1) * 9
          : headerHeight + (groupLinesMax - 1) * 9 + (plainLinesMax - 1) * 8;
        document.rect(left, top, width, band).fillColor(HEAD).fill();
        if (groups.length === 0) {
          plainLines.forEach((lines, i) => {
            lines.forEach((line, n) => {
              drawLine(document, line, { x: columnX[i], y: top + 6 + n * 9, width: widths[i] }, { size: cellSize, color: INK, bold: true, align: edge });
            });
          });
        } else {
          // The group's label once, over the union of its columns, and each of its columns named
          // again below it; the columns outside a group keep one label across the whole band.
          const drawn = new Set<number>();
          columns.forEach((column, i) => {
            const group = groupAt.get(i);
            if (!group) {
              plainLines[i].forEach((line, n) => {
                drawLine(document, line, { x: columnX[i], y: top + 11 + n * 8, width: widths[i] }, { size: cellSize, color: INK, bold: true, align: edge });
              });
              return;
            }
            if (drawn.has(i)) return;
            group.columns.forEach((c) => drawn.add(c));
            const xs = group.columns.map((c) => columnX[c]);
            const groupX = Math.min(...xs);
            const groupWidth = group.columns.reduce((acc, c) => acc + widths[c], 0);
            const labelLines = groupLabelLines[groups.indexOf(group)] ?? [ar ? group.ar : group.en];
            labelLines.forEach((line, n) => {
              drawLine(document, line, { x: groupX, y: top + 3 + n * 8, width: groupWidth }, { size: 7.5, color: INK, bold: true, align: ar ? 'end' : 'start' });
            });
            group.columns.forEach((c) => {
              const lines = wrapForWidth(document, ar ? columns[c].ar : columns[c].en, widths[c], 7, true, ar);
              lines.forEach((line, n) => {
                drawLine(document, line, { x: columnX[c], y: top + 17 + (groupLinesMax - 1) * 8 + n * 8, width: widths[c] }, { size: 7, color: INK, bold: true, align: edge });
              });
            });
          });
        }
        document.moveTo(left, top + band).lineTo(right, top + band).lineWidth(0.6).strokeColor(LINE).stroke();
        return top + band;
      };

      if (doc.notice) {
        const text = ar ? doc.notice.ar : doc.notice.en;
        const boxHeight = 34;
        document.roundedRect(left, y, width, boxHeight, 5).lineWidth(0.8).strokeColor(LINE).stroke();
        drawLine(document, text, { x: left, y: y + 11, width }, { size: 9, color: DIM, align: 'start' });
        y += boxHeight + 8;
      }

      // The reference's overspeed sheet puts its block above the rows; every other type below them.
      if (doc.summaryFirst) y = drawSummary(y);
      // Nothing to head when the report is empty: the message in its box is the whole table.
      y = doc.notice || doc.columns.length === 0 || doc.rows.length === 0 ? y : drawHeader(y);

      const figuresOnly = doc.summary.length > 0 || !!doc.chart?.bars.length || !!doc.series?.points.length;
      if (doc.notice) {
        // Nothing to tabulate: the card and the line above are the whole report.
      } else if (doc.columns.length === 0 && figuresOnly) {
        // A report that is the panel alone, or the line alone: no table to draw, so no box either.
      } else if (doc.rows.length === 0) {
        // An empty report is the message in a bordered box, with no header above it, the way the
        // reference prints one. The box is the width of the table it stands in for.
        const boxHeight = 34;
        document.roundedRect(left, y, width, boxHeight, 5).lineWidth(0.8).strokeColor(LINE).stroke();
        drawLine(document, ar ? 'لم يتم العثور على أي شيء في طلبك' : 'Nothing was found for your request.',
          { x: left, y: y + 12, width }, { size: cellSize, color: DIM, align: 'center' });
        y += boxHeight;
      } else {
        doc.rows.forEach((row, index) => {
          // Each cell wraps before it is drawn, and the row is as tall as its tallest cell, so a date
          // loses nothing and a coordinate pair stacks its latitude over its longitude.
          const prepared = row.map((cell, i) => {
            const span = i === row.length - 1 ? columns.length - i : 1;
            const cellWidth = widths.slice(i, i + span).reduce((a, b) => a + b, 0);
            const cellX = ar ? columnX[i + span - 1] : columnX[i];
            return { cell, cellX, cellWidth, lines: wrapForWidth(document, cellText(cell), cellWidth, cellSize, false, ar) };
          });
          const tallest = Math.max(1, ...prepared.map((p) => p.lines.length));
          const height = rowHeight + (tallest - 1) * 9;
          if (y + height > bottom) {
            document.addPage();
            y = document.page.margins.top;
            y = drawHeader(y);
          }
          if (index % 2 === 1) document.rect(left, y, width, height).fillColor(ZEBRA).fill();
          prepared.forEach(({ cell, cellX, cellWidth, lines }) => {
            const isLink = typeof cell === 'object' && !!cell.href;
            lines.forEach((line, n) => {
              drawLine(document, line, { x: cellX, y: y + 5 + n * 9, width: cellWidth }, { size: cellSize, color: isLink ? LINK : INK, align: edge });
            });
          });
          document.moveTo(left, y + height).lineTo(right, y + height).lineWidth(0.4).strokeColor(LINE).stroke();
          y += height;
        });
      }

      // ---- the totals row: the table's own last line, in the same cells as the columns
      if (!doc.notice && doc.totals && doc.totals.length && doc.rows.length > 0) {
        if (y + rowHeight > bottom) {
          document.addPage();
          y = document.page.margins.top;
          y = drawHeader(y);
        }
        document.moveTo(left, y).lineTo(right, y).lineWidth(0.6).strokeColor(LINE).stroke();
        doc.totals.forEach((cell, i) => {
          const span = i === doc.totals!.length - 1 ? columns.length - i : 1;
          const cellWidth = widths.slice(i, i + span).reduce((a, b) => a + b, 0);
          const cellX = ar ? columnX[i + span - 1] : columnX[i];
          drawLine(document, cellText(cell), { x: cellX, y: y + 5, width: cellWidth }, { size: cellSize, color: INK, bold: true, align: edge });
        });
        document.moveTo(left, y + rowHeight).lineTo(right, y + rowHeight).lineWidth(0.4).strokeColor(LINE).stroke();
        y += rowHeight;
      }

      // ---- the summary block: two pairs to a row, the reference's own shape
      // A function declaration, not an arrow: it is called before its own line when the type draws
      // its summary above the table.
      function drawSummary(top: number): number {
        if (doc.notice || doc.summary.length === 0) return top;
        y = top + 12;
        const pairs = doc.summary;
        // Clamped to what is there: a panel width wider than the pairs would read past the block.
        const split = Math.min(pairs.length, doc.summaryColumns ?? Math.ceil(pairs.length / 2));
        const lineCount = Math.max(split, pairs.length - split);
        const blockHeight = lineCount * 17 + 8;
        if (y + blockHeight > bottom) {
          document.addPage();
          y = document.page.margins.top;
        }
        document.roundedRect(left, y, width, blockHeight, 5).lineWidth(0.8).strokeColor(LINE).stroke();
        const pairWidth = width / 2;
        // A panel with a split reads down its leading column first; without one it fills two to a row.
        for (let i = 0; i < lineCount; i++) {
          const indexes = [i < split ? i : -1, split + i < pairs.length ? split + i : -1];
          indexes.forEach((index, column) => {
            if (index < 0) return;
            const pair = pairs[index];
            const cellX = ar ? right - (column + 1) * pairWidth : left + column * pairWidth;
            const cellY = y + 5 + i * 17;
            if (i % 2 === 0) document.rect(cellX, cellY - 1, pairWidth, 17).fillColor(ZEBRA).fill();
            const half = pairWidth / 2;
            // The label against the reading edge, the value against the other, each in its own half.
            drawLine(document, ar ? pair.ar : pair.en, { x: ar ? cellX + half : cellX, y: cellY + 4, width: half }, { size: 7.5, color: INK, bold: true, align: edge });
            drawLine(document, pair.value, { x: ar ? cellX : cellX + half, y: cellY + 4, width: half }, { size: 7.5, color: DIM, align: edge });
          });
        }
        return y + blockHeight;
      }

      if (!doc.summaryFirst) y = drawSummary(y);

      // ---- the chart: one bar per label, drawn from the reading edge towards the other
      if (doc.chart && doc.chart.bars.length) {
        const c = doc.chart;
        y += 12;
        const titleHeight = 16;
        const blockHeight = titleHeight + c.bars.length * 16 + 10;
        if (y + blockHeight > bottom) {
          document.addPage();
          y = document.page.margins.top;
        }
        document.roundedRect(left, y, width, blockHeight, 5).lineWidth(0.8).strokeColor(LINE).stroke();
        drawLine(document, ar ? c.title.ar : c.title.en, { x: left + 10, y: y + 6, width: width - 20 },
          { size: 8, color: INK, bold: true, align: edge });
        const labelWidth = width * 0.3;
        const valueWidth = width * 0.16;
        const trackWidth = width - labelWidth - valueWidth - 20;
        const max = Math.max(...c.bars.map((b) => b.value), 1);
        c.bars.forEach((bar, i) => {
          const rowY = y + titleHeight + i * 16;
          const labelX = ar ? right - 10 - labelWidth : left + 10;
          const trackX = ar ? left + 10 + valueWidth : left + 10 + labelWidth;
          const valueX = ar ? left + 10 : left + 10 + labelWidth + trackWidth;
          drawLine(document, bar.label, { x: labelX, y: rowY + 2, width: labelWidth }, { size: 7.5, color: DIM, align: edge });
          document.rect(trackX, rowY + 3, trackWidth, 9).fillColor('#f0f3f8').fill();
          const filled = Math.max(0, Math.min(1, bar.value / max)) * trackWidth;
          const fillX = ar ? trackX + trackWidth - filled : trackX;
          if (filled > 0) document.rect(fillX, rowY + 3, filled, 9).fillColor(BRAND).fill();
          drawLine(document, `${bar.value} ${c.unit}`, { x: valueX, y: rowY + 2, width: valueWidth }, { size: 7.5, color: INK, align: ar ? 'start' : 'end' });
        });
        y += blockHeight;
      }

      // ---- the line over the period: the sensor types. Same geometry the HTML draws, in the page's
      // own width, with the labels inside the frame so nothing hangs off the edge.
      if (doc.series && doc.series.points.length) {
        const c = doc.series;
        y += 12;
        const PAD_L = 40, PAD_R = 8, PAD_T = 22, PAD_B = 20;
        const inner = { width: width - PAD_L - PAD_R, height: 150 - PAD_T - PAD_B };
        const geometry = chartGeometry(c, inner, { tz: doc.tz, lang: doc.lang });
        if (geometry) {
          const blockHeight = 150 + 16;
          if (y + blockHeight > bottom) {
            document.addPage();
            y = document.page.margins.top;
          }
          document.roundedRect(left, y, width, blockHeight, 5).lineWidth(0.8).strokeColor(LINE).stroke();
          drawLine(document, ar ? c.title.ar : c.title.en, { x: left + 10, y: y + 6, width: width - 20 },
            { size: 8, color: INK, bold: true, align: edge });
          const originX = left + PAD_L;
          const originY = y + 16 + PAD_T;
          const plotW = inner.width;
          const plotH = inner.height;
          // The value axis runs up the left of the box in both directions: their chart is a time
          // series drawn left to right whatever the page direction is.
          document.moveTo(originX, originY).lineTo(originX, originY + plotH).lineWidth(0.5).strokeColor(LINE).stroke();
          document.moveTo(originX, originY + plotH).lineTo(originX + plotW, originY + plotH).lineWidth(0.5).strokeColor(LINE).stroke();
          for (const t of geometry.yTicks) {
            const ty = originY + t.y;
            document.moveTo(originX, ty).lineTo(originX + plotW, ty).lineWidth(0.3).strokeColor('#eef1f5').stroke();
            drawLine(document, t.label, { x: originX - PAD_L, y: ty - 3.5, width: PAD_L - 4 }, { size: 6, color: DIM, align: 'end' });
          }
          for (const t of geometry.xTicks) {
            drawLine(document, t.label, { x: originX + t.x - 30, y: originY + plotH + 4, width: 60 }, { size: 6, color: DIM, align: 'center' });
          }
          document.moveTo(originX + geometry.line[0].x, originY + geometry.line[0].y);
          for (const p of geometry.line.slice(1)) document.lineTo(originX + p.x, originY + p.y);
          document.lineWidth(1.2).strokeColor(BRAND).stroke();
          y += blockHeight;
        }
      }

      // ---- the footer: the brand on one side, the generation stamp on the other
      const range = document.bufferedPageRange();
      for (let i = 0; i < range.count; i++) {
        document.switchToPage(range.start + i);
        const fy = document.page.height - document.page.margins.bottom + 2;
        drawLine(document, 'AWCIT GPS', { x: left, y: fy, width: width / 2 }, { size: 7, color: BRAND, align: 'start' });
        drawLine(document, `${doc.generatedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC  ·  ${i + 1}`,
          { x: left + width / 2, y: fy, width: width / 2 }, { size: 7, color: DIM, align: 'end' });
      }

      document.end();
    } catch (error) {
      finish({ error });
    }
  });
}
