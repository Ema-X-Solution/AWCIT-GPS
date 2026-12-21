import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasArabic } from '@awcit/core';
import { Cell, ReportDoc, ReportHeaderGroup, offsetLabel, stamp } from '../report-doc';
import { chartGeometry } from '../report-chart';

/**
 * The report as a standalone page, the way the reference ships one: a document of its own, right to
 * left, with the company's mark, one card carrying the period and the report's own name, the table,
 * and the summary block under it. It opens with no server and no stylesheet beside it.
 *
 * Location cells link to a map, and the file is the same in both languages: only the words change.
 */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value: string): string => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** The small mark, inline, so the file needs nothing fetched to show it. */
function logo(): string {
  try {
    const png = readFileSync(join(__dirname, '../../../assets/brand/awcit-icon-180.png'));
    return `<img class="logo" alt="AWCIT" src="data:image/png;base64,${png.toString('base64')}">`;
  } catch {
    return '';
  }
}

function cellHtml(cell: Cell): string {
  if (typeof cell === 'object') {
    return `<a href="${esc(cell.href ?? '#')}" target="_blank" rel="noreferrer"><span dir="ltr">${esc(cell.text)}</span></a>`;
  }
  const text = String(cell);
  // A date, a time or a number is pinned left to right, so the RTL paragraph cannot print
  // "12:16:30 21-12-2026" where the PDF prints "21-12-2026 12:16:30".
  return hasArabic(text) ? esc(text) : `<span dir="ltr">${esc(text)}</span>`;
}

/** The first header row when columns are grouped: the group's label once, over all its columns. */
function groupedHead(doc: ReportDoc, groupAt: Map<number, ReportHeaderGroup>, ar: boolean): string {
  const drawn = new Set<number>();
  const cells: string[] = [];
  doc.columns.forEach((column, i) => {
    const group = groupAt.get(i);
    if (!group) {
      cells.push(`<th>${esc(ar ? column.ar : column.en)}</th>`);
      return;
    }
    if (drawn.has(i)) return;
    group.columns.forEach((c) => drawn.add(c));
    cells.push(`<th class="group" colspan="${group.columns.length}">${esc(ar ? group.ar : group.en)}</th>`);
  });
  return cells.join('');
}

const emptyLine = (lang: 'ar' | 'en') => (lang === 'ar' ? 'لم يتم العثور على أي شيء في طلبك' : 'Nothing was found for your request.');

export function renderReportHtml(doc: ReportDoc): string {
  const ar = doc.lang === 'ar';
  const dir = ar ? 'rtl' : 'ltr';
  const period = doc.from && doc.to
    ? `${ar ? 'الفترة' : 'Period'}: ${esc(stamp(doc.from, doc.tz))} — ${esc(stamp(doc.to, doc.tz))} (${offsetLabel(doc.offsetMinutes)})`
    : '';
  const devices = doc.devices.map((d) => d.name).join(' | ');
  const title = esc(doc.title);

  // A header is one row, unless the document groups columns under a label of their own, in which
  // case the group takes the first row and its columns are named on the second.
  const groups = doc.headerGroups ?? [];
  const groupAt = new Map<number, ReportHeaderGroup>();
  groups.forEach((g) => g.columns.forEach((c) => groupAt.set(c, g)));
  const head = groups.length === 0
    ? `<tr>${doc.columns.map((c) => `<th>${esc(ar ? c.ar : c.en)}</th>`).join('')}</tr>`
    : `<tr>${groupedHead(doc, groupAt, ar)}</tr><tr>${doc.columns
        .map((c, i) => (groupAt.has(i) ? `<th class="sub">${esc(ar ? c.ar : c.en)}</th>` : '<th></th>'))
        .join('')}</tr>`;
  const totalsRow = doc.totals && doc.totals.length
    ? `<tr class="totals">${doc.totals.map((cell, i) => {
        const span = i === doc.totals!.length - 1 ? doc.columns.length - i : 1;
        return `<td${span > 1 ? ` colspan="${span}"` : ''}>${cellHtml(cell)}</td>`;
      }).join('')}</tr>`
    : '';

  const body = doc.rows.map((row) => `<tr>${row.map((cell, i) => {
    // A row that ends early lets its last cell cover the columns it has nothing to say about,
    // which is how a stopped row keeps its place beside a moving one.
    const span = i === row.length - 1 ? doc.columns.length - i : 1;
    return `<td${span > 1 ? ` colspan="${span}"` : ''}>${cellHtml(cell)}</td>`;
  }).join('')}</tr>`).join('');

  // Two pairs to a row, the label against the reading edge and the value beside it: the shape the
  // reference prints. An odd last pair leaves its second half empty rather than stretching.
  // Two pairs to a row, the label against the reading edge and the value beside it, which is the
  // shape the reference prints. A table, not a grid: the columns stay put at every page width.
  const pairLabel = (i: number) => `${esc(ar ? doc.summary[i].ar : doc.summary[i].en)}:`;
  // A reading is pinned left to right like every other figure: the reference's own RTL paragraph
  // prints "km 14.27", with the unit dragged to the wrong side of the number, and the PDF prints
  // "14.27 km". Pinning it is what makes the two files agree, and the value read as written.
  const pairValue = (i: number) => cellHtml(doc.summary[i].value);
  const rows: string[] = [];
  // A panel with a split reads down its leading column first; without one it fills two to a row.
  // A split wider than the block itself would ask for pairs that are not there; it is clamped so a
  // type with a fixed panel width still renders when a document carries fewer pairs than usual.
  const split = Math.min(doc.summary.length, doc.summaryColumns ?? Math.ceil(doc.summary.length / 2));
  const lineCount = Math.max(split, doc.summary.length - split);
  for (let i = 0; i < lineCount; i++) {
    const first = i < split ? i : -1;
    const second = split + i < doc.summary.length ? split + i : -1;
    rows.push(`<tr><td class="label">${first >= 0 ? pairLabel(first) : ''}</td><td class="value">${first >= 0 ? pairValue(first) : ''}</td>` +
      `<td class="label">${second >= 0 ? pairLabel(second) : ''}</td><td class="value">${second >= 0 ? pairValue(second) : ''}</td></tr>`);
  }
  // A report can be the panel alone (معلومات عامة): the summary does not need a table above it.
  const summary = doc.summary.length
    ? `<div class="summary"><table class="pairs"><tbody>${rows.join('')}</tbody></table></div>`
    : '';

  // A chart under the table and its summary. The bars keep their logical order, so the first one sits
  // against the reading edge in both directions, and each bar grows from that edge towards the other.
  const chart = doc.chart && doc.chart.bars.length
    ? (() => {
        const c = doc.chart!;
        const max = Math.max(...c.bars.map((b) => b.value), 1);
        const bars = c.bars
          .map((b) => `<div class="bar"><span class="lab">${esc(b.label)}</span>` +
            `<span class="track"><span class="fill" style="width:${Math.max(0, Math.round((b.value / max) * 100))}%"></span></span>` +
            `<span class="val" dir="ltr">${esc(String(b.value))} ${esc(c.unit)}</span></div>`)
          .join('');
        return `<section class="chart"><h3>${esc(ar ? c.title.ar : c.title.en)}</h3>${bars}</section>`;
      })()
    : '';

  // A line over the period: the sensor types. The box is fixed and the labels sit inside it, so the
  // geometry the PDF draws is the geometry this draws, only scaled by the viewBox.
  const line = doc.series && doc.series.points.length
    ? (() => {
        const c = doc.series!;
        const PAD_L = 52, PAD_B = 22, PAD_T = 8, PAD_R = 26;
        const box = { width: 660 - PAD_L - PAD_R, height: 230 - PAD_B - PAD_T };
        const geometry = chartGeometry(c, box, { tz: doc.tz, lang: doc.lang });
        if (!geometry) return '';
        const x = (v: number) => (v + PAD_L).toFixed(1);
        const y = (v: number) => (v + PAD_T).toFixed(1);
        const grid = geometry.yTicks
          .map((t) => `<line x1="${PAD_L}" y1="${y(t.y)}" x2="${660 - PAD_R}" y2="${y(t.y)}" stroke="#eef1f5"/>` +
            `<text x="${PAD_L - 6}" y="${y(t.y)}" text-anchor="end" dominant-baseline="middle" direction="ltr">${esc(t.label)}</text>`)
          .join('');
        const ticks = geometry.xTicks
          .map((t) => `<text x="${x(t.x)}" y="${230 - PAD_B + 14}" text-anchor="middle" direction="ltr">${esc(t.label)}</text>`)
          .join('');
        const path = geometry.line.map((p) => `${x(p.x)},${y(p.y)}`).join(' ');
        return `<section class="chart"><h3>${esc(ar ? c.title.ar : c.title.en)}</h3>` +
          `<svg class="line" viewBox="0 0 660 230" width="100%" height="230" dir="ltr" role="img">` +
          `<g font-size="9" fill="#6b7485">${grid}</g>` +
          `<line x1="${PAD_L}" y1="${PAD_T}" x2="${PAD_L}" y2="${230 - PAD_B}" stroke="#dde3e8"/>` +
          `<line x1="${PAD_L}" y1="${230 - PAD_B}" x2="${660 - PAD_R}" y2="${230 - PAD_B}" stroke="#dde3e8"/>` +
          `<polyline fill="none" stroke="#0aa2e0" stroke-width="1.6" points="${path}"/>` +
          `<g font-size="9" fill="#6b7485">${ticks}</g>` +
          `</svg></section>`;
      })()
    : '';

  return `<!doctype html>
<html lang="${doc.lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 28px 40px; background: #fff; color: #30313d;
         font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif; font-size: 12px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 16px;
           border-bottom: 1px solid #dde3e8; padding-bottom: 10px; margin-bottom: 18px; }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; letter-spacing: .3px; }
  .logo { width: 34px; height: 34px; object-fit: contain; }
  .brand small { display: block; font-size: 10px; font-weight: 500; color: #6b7485; letter-spacing: 1.6px; }
  .title { font-size: 15px; font-weight: 700; }
  .card { border: 1px solid #dde3e8; border-radius: 10px; overflow: hidden; }
  .card .row { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center;
               padding: 9px 12px; border-bottom: 1px solid #eef1f5; font-size: 12px; }
  .card .row:last-child { border-bottom: 0; }
  .card .row .name { font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-top: 14px; }
  thead th { background: #f4f7fb; color: #30313d; font-size: 11.5px; font-weight: 700;
             padding: 8px 10px; text-align: ${ar ? 'right' : 'left'}; border-bottom: 1px solid #dde3e8; white-space: nowrap; }
  tbody td { padding: 7px 10px; font-size: 11.5px; border-bottom: 1px solid #eef1f5; text-align: ${ar ? 'right' : 'left'}; }
  tbody tr:nth-child(even) { background: #fafbfd; }
  tbody tr.totals td { font-weight: 700; background: #f4f7fb; border-top: 1px solid #dde3e8; }
  td a { color: #1a73e8; text-decoration: none; }
  .empty { margin-top: 14px; border: 1px solid #dde3e8; border-radius: 10px; padding: 18px 16px;
           color: #6b7485; text-align: center; }
  thead th.group { text-align: center; }
  thead th.sub { font-weight: 600; }
  .chart { margin-top: 16px; border: 1px solid #dde3e8; border-radius: 10px; padding: 12px 14px; }
  .chart h3 { margin: 0 0 10px; font-size: 12px; color: #30313d; text-align: ${ar ? 'right' : 'left'}; }
  .chart svg.line { display: block; width: 100%; height: auto; }
  .chart .bar { display: flex; align-items: center; gap: 10px; margin: 6px 0; }
  .chart .bar .lab { width: 30%; font-size: 11px; color: #6b7485; text-align: ${ar ? 'right' : 'left'}; }
  .chart .bar .track { flex: 1; background: #f0f3f8; border-radius: 4px; height: 12px; overflow: hidden; display: flex; justify-content: flex-start; }
  .chart .bar .fill { height: 100%; background: #0aa2e0; border-radius: 4px; }
  .chart .bar .val { width: 16%; font-size: 11px; font-weight: 600; color: #30313d; text-align: ${ar ? 'left' : 'right'}; }
  .notice { margin-top: 16px; border: 1px dashed #dde3e8; border-radius: 10px; padding: 16px; text-align: center; color: #6b7485; font-size: 12px; }
  .summary { margin-top: 16px; border: 1px solid #dde3e8; border-radius: 10px; overflow: hidden; }
  table.pairs { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0; }
  table.pairs td { padding: 7px 12px; font-size: 11.5px; border-bottom: 1px solid #eef1f5;
                   vertical-align: baseline; }
  table.pairs tr:nth-child(odd) { background: #fafbfd; }
  table.pairs tr:last-child td { border-bottom: 0; }
  table.pairs td.label { font-weight: 600; text-align: ${ar ? 'right' : 'left'}; width: 18%; }
  table.pairs td.value { color: #30313d; text-align: ${ar ? 'right' : 'left'}; width: 32%; }
  footer { margin-top: 22px; font-size: 10px; color: #8b97ab; display: flex; justify-content: space-between; }
</style>
</head>
<body>
<header>
  <div class="brand">${logo()}<span>AWCIT GPS<small>VEHICLE TRACKING</small></span></div>
  <div class="title">${title}</div>
</header>
<div class="card">
  <div class="row"><span class="name">${period}</span><span>${ar ? 'نوع التقرير' : 'Report type'}: <strong>${esc(ar ? doc.typeAr : doc.typeEn)}</strong></span></div>
  <div class="row"><span>${ar ? 'جهاز' : 'Device'}: ${esc(devices)}</span></div>
</div>
${doc.summaryFirst ? summary : ''}
${doc.notice
  ? `<p class="notice">${esc(ar ? doc.notice.ar : doc.notice.en)}</p>`
  : doc.columns.length === 0 && (doc.summary.length > 0 || !!doc.chart?.bars.length || !!doc.series?.points.length)
    // A report that is the panel alone, or the line alone: there is no table, and nothing to say about
    // its absence because the figures are the report.
    ? ''
    : doc.rows.length === 0
      // Nothing to head: the reference prints the message in a bordered box and no table at all.
      ? `<div class="empty">${emptyLine(doc.lang)}</div>`
      : `<table>
  <thead><tr>${head}</tr></thead>
  <tbody>${body}${totalsRow}</tbody>
</table>`}
${doc.summaryFirst ? '' : summary}
${chart}
${line}
<footer><span>AWCIT GPS</span><span dir="ltr">${esc(doc.generatedAt.toISOString().replace('T', ' ').slice(0, 19))} UTC</span></footer>
</body>
</html>`;
}
