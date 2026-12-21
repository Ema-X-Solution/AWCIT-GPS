import { api } from './api';
import type { ReportFormat } from '@awcit/core/browser';

/** A row of the reports table, as the api stores it. */
export interface SavedReport {
  id: string;
  name: string;
  typeId: number;
  format: string;
  fromAt: string | null;
  toAt: string | null;
  vehicleIds: string[];
  speedLimit: number | null;
  geofenceIds: string[];
  minStopMinutes: number | null;
  metaColumns: string[];
  skipEmpty: boolean;
  addresses: boolean;
  zonesInstead: boolean;
  emails: string[];
  schedule: string;
  scheduleTime: string | null;
  scheduleDay: number | null;
  createdAt: string;
  updatedAt: string;
}

/** One generated file in the log tab. */
export interface ReportLog {
  id: string;
  name: string;
  typeId: number;
  format: string;
  sizeBytes: number;
  sent: boolean;
  createdAt: string;
  /** The api says whether it still holds the bytes, so a line whose file is gone is known before the click. */
  hasFile?: boolean;
}

/** What the form sends to the generator. */
export interface GenerateInput {
  typeId: number;
  format: ReportFormat;
  from?: string;
  to?: string;
  vehicleIds: string[];
  speedLimit?: number;
  geofenceIds?: string[];
  minStopMinutes?: number;
  metaColumns?: string[];
  skipEmpty?: boolean;
  addresses?: boolean;
  zonesInstead?: boolean;
  weekdays?: number[];
  lang: 'ar' | 'en';
  tz: string;
  title?: string;
  savedReportId?: string;
}

export type SavedReportInput = Omit<SavedReport, 'id' | 'createdAt' | 'updatedAt'>;

export const savedReports = () => api<SavedReport[]>('/reports/saved');
export const reportLogs = () => api<ReportLog[]>('/reports/logs');

/**
 * Hands one generated file from the log to the browser, exactly as it was produced. The api keeps
 * the bytes it wrote for that row, so this is a plain fetch of its own file endpoint.
 */
export async function downloadReportLog(id: string): Promise<string> {
  const res = await fetch(`/api/reports/logs/${id}/file`);
  if (!res.ok) {
    const text = await res.text();
    let message = text;
    try { message = (JSON.parse(text) as { message?: string }).message ?? text; } catch { /* plain text */ }
    const error = new Error(message || 'download failed') as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
  const blob = await res.blob();
  const name = fileNameFrom(res.headers.get('Content-Disposition'), 'report');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
  return name;
}

/** Removes one row from the log of generated reports. */
export const deleteReportLog = (id: string) => api<void>(`/reports/logs/${id}`, { method: 'DELETE' });
export const createSavedReport = (body: SavedReportInput) =>
  api<SavedReport>('/reports/saved', { method: 'POST', body: JSON.stringify(body) });
export const updateSavedReport = (id: string, body: SavedReportInput) =>
  api<SavedReport>(`/reports/saved/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteSavedReport = (id: string) => api<void>(`/reports/saved/${id}`, { method: 'DELETE' });

/** The name the api put on the file, from its own header, so the download keeps the report's name. */
function fileNameFrom(header: string | null, fallback: string): string {
  const match = /filename="?([^";]+)"?/.exec(header ?? '');
  return match?.[1] ?? fallback;
}

/**
 * Generates one report and hands the file to the browser. The response is a file, not JSON, so this
 * is the one place that does not go through `api()`: a failed generation comes back as JSON and is
 * raised as an error with the api's own message.
 */
export async function generateReport(input: GenerateInput): Promise<string> {
  const res = await fetch('/api/reports/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const text = await res.text();
    let message = text;
    try { message = (JSON.parse(text) as { message?: string }).message ?? text; } catch { /* plain text */ }
    throw new Error(message || 'report failed');
  }
  const blob = await res.blob();
  const name = fileNameFrom(res.headers.get('Content-Disposition'), `report.${input.format}`);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
  return name;
}
