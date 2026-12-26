import type { HistoryDay, HistoryPoint } from './history';
import { zoneParts } from '@/lib/time-zone';

/**
 * The history screen's own export, in the three open formats the reference offers beside the panel's
 * download button. Its menu also lists GSR, which is that platform's own private shape; it is not
 * reproduced here, because nothing else reads it and guessing its columns would produce a file that
 * looks right and imports wrong.
 *
 * The points are the same readings the chart and the map walk, so a file matches what the operator saw.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** The reading's own local time, as `YYYY-MM-DD HH:mm:ss`, which every consumer below understands. */
function stamp(ts: number): string {
  // A row's time in the platform's own zone, not the device's: a CSV opened anywhere reads Riyadh.
  const p = zoneParts(new Date(ts));
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** ISO 8601 in UTC, which is what KML and GPX expect for a timestamp. */
const iso = (ts: number) => new Date(ts).toISOString();

const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** One row per reading, with a header line, as the reference's CSV does. */
export function historyCsv(day: HistoryDay, headers: string[]): string {
  const rows = day.route.map((p) => [
    stamp(p.ts), String(p.lat), String(p.lon), String(Math.round(p.altitude)), String(Math.round(p.speedKmh)),
    p.valid ? '1' : '0',
  ]);
  return [headers.map(cell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}

/** The day as one line in KML, with the first and last reading marked. */
export function historyKml(day: HistoryDay, title: string): string {
  const coords = day.route.map((p) => `${p.lon},${p.lat},${p.altitude.toFixed(1)}`).join(' ');
  const first = day.route[0];
  const last = day.route[day.route.length - 1];
  const place = (p: HistoryPoint, name: string) => `
    <Placemark><name>${name}</name><Point><coordinates>${p.lon},${p.lat},${p.altitude.toFixed(1)}</coordinates></Point></Placemark>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${title}</name>
    <Placemark>
      <name>${title}</name>
      <LineString><tessellate>1</tessellate><coordinates>${coords}</coordinates></LineString>
    </Placemark>${first ? place(first, 'start') : ''}${last ? place(last, 'end') : ''}
  </Document>
</kml>`;
}

/** The day as one track in GPX 1.1, one trkpt per reading with its time, elevation and speed. */
export function historyGpx(day: HistoryDay, title: string): string {
  const pts = day.route.map((p) => `      <trkpt lat="${p.lat}" lon="${p.lon}">
        <ele>${p.altitude.toFixed(1)}</ele>
        <time>${iso(p.ts)}</time>
        <extensions><speed>${(p.speedKmh / 3.6).toFixed(2)}</speed></extensions>
      </trkpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="AWCIT GPS" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${title}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>`;
}

/** Hands the text to the browser as a file, the way the reference's menu does. */
export function downloadText(filename: string, mime: string, text: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
