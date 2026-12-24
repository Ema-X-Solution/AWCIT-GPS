'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { formatTableDate, formatTableTime } from '@/lib/format';
import type { VehicleTableRow } from '@/lib/types';
import { StatusBadge, StatusDot } from '@/components/ui/StatusBadge';
import type { CellKind } from './vehicleColumns';

/** The row read through the column's key: the same names the api uses. */
/** What a cell shows when the row has nothing for it. Only the last contact says it never called. */
const EMPTY = '—';

const valueOf = (row: VehicleTableRow, key: string): unknown => ({
  name: row.name, plate: row.plate, imei: row.imei, group: row.groupName,
  online: row.online, speed: row.speedKmh, ignition: row.ignition,
  battery: row.batteryPct, lastEventAddress: row.address, lastEventTime: row.lastPositionAt,
  expiresAt: row.simExpiresAt, lastSeen: row.lastSeenAt,
}[key] as unknown);

/** One cell, drawn the way its column asks for: a badge, a date, a boolean, a speed. */
export function VehicleCell({ row, columnKey, kind }: { row: VehicleTableRow; columnKey: string; kind: CellKind }) {
  const t = useT();
  const value = valueOf(row, columnKey);
  // A time is written in the browser's timezone; drawing it on the server first would disagree.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (kind === 'status') return <StatusBadge status={row.status} />;
  if (columnKey === 'online') {
    // The platform draws this column as one solid dot, and its colour is the vehicle's state, the
    // same dot the list row, the map and the device window paint: green moving, amber with the engine
    // on, red standing with it off, dark once it stops reporting. One state, one colour, wherever the
    // vehicle is read - the old dot here was connection only and disagreed with the list beside it.
    return <StatusDot status={row.status} />;
  }
  if (kind === 'bool') {
    if (value === null || value === undefined) return <span className="text-ink-dim">{EMPTY}</span>;
    return <span className={value ? 'text-emerald-600' : 'text-ink-dim'}>{value ? t.table.yes : t.table.no}</span>;
  }
  if (kind === 'date' || kind === 'dateOnly') {
    if (!mounted) return <span className="inline-block h-3 w-16 animate-pulse rounded bg-shell-3" />;
    // The platform shows an absolute time in the table, never "5 minutes ago"; a column that is
    // only a date keeps just the date, and a row that never called says so only in last contact.
    // The platform writes an expiry that was never set as غير محدود, and only the last contact
    // says a device never called.
    if (!value) {
      const text = columnKey === 'lastSeen' ? t.common.never : columnKey === 'expiresAt' ? t.table.unlimited : EMPTY;
      return <span className="text-ink-dim">{text}</span>;
    }
    const text = kind === 'dateOnly' ? formatTableDate(String(value)) : formatTableTime(String(value));
    return <span dir="ltr" className="inline-block whitespace-nowrap tabular-nums">{text}</span>;
  }
  if (kind === 'speed') return <span className="tabular-nums">{value === null || value === undefined ? EMPTY : `${Math.round(Number(value))} ${t.vehicle.kmh}`}</span>;
  if (kind === 'percent') return <span className="tabular-nums">{value === null || value === undefined ? EMPTY : `${value}%`}</span>;
  const text = value === null || value === undefined || value === '' ? null : String(value);
  return <span className="truncate">{text ?? <span className="text-ink-dim">{EMPTY}</span>}</span>;
}
