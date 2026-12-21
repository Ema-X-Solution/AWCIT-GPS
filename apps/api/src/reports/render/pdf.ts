import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { pdfText } from '@awcit/core';
import { Cell, ReportDoc, offsetLabel, stamp } from '../report-doc';

/**
 * The report as a PDF, built here rather than by a browser.
 *
 * A PDF has no bidi and no shaping, so every Arabic string arrives already joined and in reading
 * order (`pdfText`), and every column is placed by hand from the right edge. The result is the same
 * document as the HTML: the mark, the period card, the table with linked coordinates, and the
 * summary block under it. Landscape only turns the page.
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
const LOGO = join(__dirname, '../../../assets/brand/awcit-icon-48.png');

/** Every cell as one line, and the map link under it kept as text: a printed page has no pointer. */
function cellText(cell: Cell): string {
  if (typeof cell === 'object') return cell.text;
  return String(cell);
}

export function renderReportPdf(doc: ReportDoc, landscape = false): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const pdf = new PDFDocument({
        size: 'A4',
        layout: landscape ? 'landscape' : 'portrait',
        margin: 28,
        info: { Title: doc.title, Author: 'AWCIT GPS', Subject: doc.lang === 'ar' ? doc.typeAr : doc.typeEn },
      });
      const chunks: Buffer[] = [];
      pdf.on('data', (c: Buffer) => chunks.push(c));
      pdf.on('end', () => resolve(Buffer.concat(chunks)));
      pdf.on('error', reject);

      pdf.registerFont('body', FONTS.regular);
      pdf.registerFont('bold', FONTS.bold);

      const ar = doc.lang === 'ar';
      const left = pdf.page.margins.left;
      const right = pdf.page.width - pdf.page.margins.right;
      const width = right - left;
      const bottom = pdf.page.height - pdf.page.margins.bottom - 16;
      let y = pdf.page.margins.top;

      // ---- header: the mark on the reading side, the title under it
      try {
        pdf.image(LOGO, ar ? right - 26 : left, y, { width: 26, height: 26 });
      } catch { /* a missing asset must not cost the whole report */ }
      pdf.font('bold').fontSize(14).fillColor(INK)
        .text(ar ? 'AWCIT GPS' : 'AWCIT GPS', ar ? right - 32 : left + 32, y + 3, { width: 200, align: ar ? 'right' : 'left', lineBreak: false });
      pdf.font('body').fontSize(7.5).fillColor(DIM)
        .text(ar ? 'تتبع المركبات' : 'VEHICLE TRACKING', ar ? right - 32 : left + 32, y + 19, { width: 200, align: ar ? 'right' : 'left', lineBreak: false });
      y += 34;
      pdf.font('bold').fontSize(12).fillColor(INK)
        .text(pdfText(doc.title), left, y, { width, align: ar ? 'right' : 'left', lineBreak: false });
      y += 20;
      pdf.moveTo(left, y).lineTo(right, y).lineWidth(0.8).strokeColor(LINE).stroke();
      y += 8;

      // ---- the period card: period and offset, report type, devices
      const period = doc.from && doc.to
        ? `${ar ? 'الفترة' : 'Period'}: ${stamp(doc.from, doc.tz)} - ${stamp(doc.to, doc.tz)} (${offsetLabel(doc.offsetMinutes)})`
        : `${ar ? 'التاريخ' : 'Date'}: ${stamp(doc.generatedAt, doc.tz)} (${offsetLabel(doc.offsetMinutes)})`;
      const typeLine = `${ar ? 'نوع التقرير' : 'Report type'}: ${ar ? doc.typeAr : doc.typeEn}`;
      const deviceLine = `${ar ? 'جهاز' : 'Device'}: ${doc.devices.map((d) => d.name).join(' | ')}`;
      const cardHeight = 34;
      pdf.roundedRect(left, y, width, cardHeight, 5).lineWidth(0.8).strokeColor(LINE).stroke();
      pdf.font('bold').fontSize(8.5).fillColor(INK)
        .text(pdfText(period), left + 8, y + 6, { width: width - 16, align: ar ? 'right' : 'left', lineBreak: false });
      pdf.font('body').fontSize(8).fillColor(INK)
        .text(pdfText(typeLine), left + 8, y + 19, { width: width - 16, align: ar ? 'right' : 'left', lineBreak: false });
      y += cardHeight + 6;
      pdf.font('body').fontSize(8).fillColor(INK)
        .text(pdfText(deviceLine), left, y, { width, align: ar ? 'right' : 'left', lineBreak: false });
      y += 16;

      // ---- the table: columns laid out from the right edge
      const columns = doc.columns;
      const weights = columns.map((c) => (c.key === 'location' || c.key === 'from' || c.key === 'to' ? 1.5 : c.key === 'device' ? 1.2 : 1));
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      const widths = weights.map((w) => (width * w) / totalWeight);
      const rowHeight = 16;
      const headerHeight = 20;

      const drawHeader = (top: number) => {
        pdf.rect(left, top, width, headerHeight).fillColor(HEAD).fill();
        let x = right;
        columns.forEach((column, i) => {
          x -= widths[i];
          pdf.font('bold').fontSize(7.5).fillColor(INK)
            .text(pdfText(ar ? column.ar : column.en), x + 3, top + 6, { width: widths[i] - 6, align: ar ? 'right' : 'left', lineBreak: false, ellipsis: true });
        });
        pdf.moveTo(left, top + headerHeight).lineTo(right, top + headerHeight).lineWidth(0.6).strokeColor(LINE).stroke();
        return top + headerHeight;
      };

      y = drawHeader(y);

      if (doc.rows.length === 0) {
        pdf.font('body').fontSize(9).fillColor(DIM)
          .text(pdfText(ar ? 'لم يتم العثور على أي شيء في طلبك.' : 'Nothing was found for your request.'),
            left, y + 10, { width, align: 'center', lineBreak: false });
        y += 30;
      } else {
        doc.rows.forEach((row, index) => {
          if (y + rowHeight > bottom) {
            pdf.addPage();
            y = pdf.page.margins.top;
            y = drawHeader(y);
          }
          if (index % 2 === 1) pdf.rect(left, y, width, rowHeight).fillColor(ZEBRA).fill();
          let x = right;
          row.forEach((cell, i) => {
            const text = cellText(cell);
            const isLink = typeof cell === 'object' && !!cell.href;
            pdf.font('body').fontSize(7.5).fillColor(isLink ? LINK : INK)
              .text(pdfText(text), x + 3, y + 4.5, { width: widths[i] - 6, align: ar ? 'right' : 'left', lineBreak: false, ellipsis: true });
            x -= widths[i];
          });
          pdf.moveTo(left, y + rowHeight).lineTo(right, y + rowHeight).lineWidth(0.4).strokeColor(LINE).stroke();
          y += rowHeight;
        });
      }

      // ---- the summary block: two pairs to a row, the reference's own shape
      if (doc.rows.length > 0 && doc.summary.length > 0) {
        y += 12;
        const pairs = doc.summary;
        const blockHeight = Math.ceil(pairs.length / 2) * 16 + 8;
        if (y + blockHeight > bottom) {
          pdf.addPage();
          y = pdf.page.margins.top;
        }
        pdf.roundedRect(left, y, width, blockHeight, 5).lineWidth(0.8).strokeColor(LINE).stroke();
        const columnWidth = width / 2;
        pairs.forEach((pair, i) => {
          const column = i % 2;
          const rowIndex = Math.floor(i / 2);
          const cellX = ar ? right - column * columnWidth : left + column * columnWidth;
          const cellY = y + 5 + rowIndex * 16;
          if (i % 4 === 0 || i % 4 === 1) {
            pdf.rect(ar ? cellX - columnWidth : cellX, cellY - 1, columnWidth, 16).fillColor(ZEBRA).fill();
          }
          const label = `${ar ? pair.ar : pair.en}:`;
          pdf.font('bold').fontSize(7.5).fillColor(INK)
            .text(pdfText(label), cellX - columnWidth + 8, cellY + 3, { width: columnWidth - 16, align: ar ? 'right' : 'left', lineBreak: false, ellipsis: true });
          pdf.font('body').fontSize(7.5).fillColor(DIM)
            .text(pdfText(pair.value), cellX - columnWidth + 8, cellY + 3, { width: columnWidth - 16, align: ar ? 'left' : 'right', lineBreak: false, ellipsis: true });
        });
        y += blockHeight;
      }

      // ---- the footer: the brand on one side, the generation stamp on the other
      const footer = (page: number) => {
        const fy = pdf.page.height - pdf.page.margins.bottom + 2;
        pdf.font('body').fontSize(7).fillColor(BRAND)
          .text('AWCIT GPS', left, fy, { width: width / 2, align: 'left', lineBreak: false });
        pdf.fillColor(DIM)
          .text(`${doc.generatedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC  ·  ${page}`,
            left + width / 2, fy, { width: width / 2, align: 'right', lineBreak: false });
      };
      const range = pdf.bufferedPageRange();
      for (let i = 0; i < range.count; i++) {
        pdf.switchToPage(range.start + i);
        footer(i + 1);
      }

      pdf.end();
    } catch (error) {
      reject(error as Error);
    }
  });
}
