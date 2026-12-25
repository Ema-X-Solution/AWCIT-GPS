import { Cell, ReportDoc } from '../report-doc';

/**
 * Spreadsheet output, with no dependency added for it.
 *
 * XLSX is a zip of XML parts, so the zip is written here (stored, not deflated: a report is a few
 * hundred rows, and an uncompressed archive is a legal one every reader opens). XLS is the older
 * shape and has no small writer, so it is emitted as an HTML table under Excel's own MIME type,
 * which Excel, LibreOffice and Google Sheets all open with the Arabic and the numbers intact.
 */

// ---- zip ---------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface Entry { name: string; data: Buffer }

/** A zip archive with no compression: the local headers, the data, then the central directory. */
function zip(entries: Entry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(0, 8); // method: stored
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x21, 12); // date: 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + entry.data.length;
  }

  const centralSize = centrals.reduce((acc, b) => acc + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, ...centrals, end]);
}

// ---- xlsx --------------------------------------------------------------------------------

const xmlEsc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c] as string));

const cellText = (cell: Cell): string => (typeof cell === 'object' ? cell.text : String(cell));

function columnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function sheetXml(doc: ReportDoc): string {
  const ar = doc.lang === 'ar';
  const header = doc.columns.map((c) => (ar ? c.ar : c.en));
  const rows: Cell[][] = [header, ...doc.rows];
  const body = rows
    .map((row, r) => {
      const cells = row.map((cell, c) => {
        const ref = `${columnName(c)}${r + 1}`;
        const raw = cellText(cell);
        // A number stays a number so a reader can total the column; everything else is text.
        const numeric = r > 0 && raw.trim() !== '' && /^-?\d+(\.\d+)?$/.test(raw);
        return numeric
          ? `<c r="${ref}"><v>${raw}</v></c>`
          : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(raw)}</t></is></c>`;
      }).join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');

  const widths = doc.columns.map(() => '<col min="1" max="1" width="18" customWidth="1"/>').join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<cols>${widths}</cols>
<sheetData>${body}</sheetData>
</worksheet>`;
}

/** A workbook with one sheet named after the report. */
export function renderXlsx(doc: ReportDoc): Buffer {
  const sheetName = (doc.lang === 'ar' ? doc.typeAr : doc.typeEn).slice(0, 28) || 'Report';
  const files: Entry[] = [
    {
      name: '[Content_Types].xml',
      data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`, 'utf8'),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`, 'utf8'),
    },
    {
      name: 'xl/workbook.xml',
      data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${xmlEsc(sheetName)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`, 'utf8'),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`, 'utf8'),
    },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml(doc), 'utf8') },
  ];
  return zip(files);
}

/** The older XLS: an HTML table Excel opens, with the header row and the numbers intact. */
export function renderXls(doc: ReportDoc): string {
  const ar = doc.lang === 'ar';
  const head = doc.columns.map((c) => `<th>${xmlEsc(ar ? c.ar : c.en)}</th>`).join('');
  const body = doc.rows
    .map((row) => `<tr>${row.map((cell) => {
      const raw = cellText(cell);
      const numeric = raw.trim() !== '' && /^-?\d+(\.\d+)?$/.test(raw);
      return numeric ? `<td>${raw}</td>` : `<td>${xmlEsc(/^[=+\-@\t\r]./.test(raw) ? `'${raw}` : raw)}</td>`;
    }).join('')}</tr>`)
    .join('');
  return `\ufeff<html dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${xmlEsc(doc.title)}</title></head><body>
<table border="1"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
</body></html>`;
}

/** The JSON shape the reference returns: the device, then one item per row with its cells by key. */
export function renderJson(doc: ReportDoc): string {
  return JSON.stringify({
    meta: {
      report: doc.lang === 'ar' ? doc.typeAr : doc.typeEn,
      title: doc.title,
      from: doc.from?.toISOString() ?? null,
      to: doc.to?.toISOString() ?? null,
      offsetMinutes: doc.offsetMinutes,
      timezone: doc.tz,
      devices: doc.devices.map((d) => ({ id: d.id, name: d.name, plate: d.plate })),
      generatedAt: doc.generatedAt.toISOString(),
    },
    items: doc.rows.map((row) => {
      const cells: Record<string, string> = {};
      doc.columns.forEach((c, i) => { cells[c.key] = cellText(row[i] ?? ''); });
      return { meta: { type: doc.typeId }, table: cells };
    }),
    summary: doc.summary.map((s) => ({ [doc.lang === 'ar' ? s.ar : s.en]: s.value })),
  }, null, 2);
}
