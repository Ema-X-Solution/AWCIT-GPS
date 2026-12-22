'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { T } from '@/components/reports/injaz-ui';
import {
  axisTicks, barRects, bucketLabel, donutSlices, seriesColor, sharePercent,
  type DistanceSeries, type StatusCount,
} from '@/lib/summary';

const RING = 2 * Math.PI * 52;

/** The state's name in the current language, falling back to the api's own key. */
const statusLabel = (map: Record<string, string>, key: string) => map[key] ?? key;

/**
 * The devices doughnut: a 208px ring whose slices are the connected and the disconnected share,
 * with the reference's legend underneath (a 24x10 chip and the state's name).
 */
export function DeviceDonut({ statuses, size = 208, legend = true }: { statuses: StatusCount[]; size?: number; legend?: boolean }) {
  const t = useT().summary;
  const slices = donutSlices(statuses);
  const total = statuses.reduce((sum, s) => sum + Math.max(0, s.count), 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: legend ? 16 : 0 }}>
      <svg width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={`${t.devicesActivity}`}>
        <circle cx={60} cy={60} r={52} fill="none" stroke={T.soft} strokeWidth={20} />
        {slices.map((slice) => (
          <circle
            key={slice.key} cx={60} cy={60} r={52} fill="none"
            stroke={slice.color} strokeWidth={20}
            strokeDasharray={`${(slice.to - slice.from) * RING} ${RING}`}
            strokeDashoffset={-slice.from * RING}
            transform="rotate(-90 60 60)"
          />
        ))}
        <text x={60} y={57} textAnchor="middle" style={{ fontSize: 13, fontWeight: 600, fill: T.ink }}>{total}</text>
        <text x={60} y={72} textAnchor="middle" style={{ fontSize: 8, fill: T.dim }}>{t.total}</text>
      </svg>
      {legend && <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, flexWrap: 'wrap' }}>
        {slices.map((slice) => (
          <span key={slice.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: T.ink }}>
            <span style={{ width: 24, height: 10, borderRadius: 3, background: slice.color }} />
            {statusLabel(t.status, slice.key)}
            <span style={{ color: T.dim }}>({sharePercent(slice.count, total)}%)</span>
          </span>
        ))}
      </div>}
    </div>
  );
}

const PAD = { top: 12, right: 12, bottom: 26, left: 52 };

/**
 * The distance chart: one bar per vehicle per bucket, a legend of vehicles on top, the value axis
 * with two decimals as the reference draws it. It is plain SVG, so the page needs no chart library
 * and the build stays offline.
 */
export function DistanceBars({ buckets, series }: { buckets: string[]; series: DistanceSeries[] }) {
  const t = useT().summary;
  const [hover, setHover] = useState<string | null>(null);
  // The plot takes the room the card actually gives it, so the axis labels are never cut off.
  const [size, setSize] = useState({ width: 976, height: 400 });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const unit: 'hour' | 'day' = buckets.some((b) => b.includes('T')) ? 'hour' : 'day';
  const width = size.width;
  const height = Math.max(90, size.height);

  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = axisTicks(max, 7);
  const plotW = Math.max(120, width - PAD.left - PAD.right);
  const plotH = Math.max(60, height - PAD.top - PAD.bottom);
  const rects = barRects(series, buckets.length, plotW, plotH, ticks);
  const top = ticks[ticks.length - 1] || 1;
  const y = (value: number) => PAD.top + plotH - (value / top) * plotH;
  const groupWidth = plotW / Math.max(1, buckets.length);

  if (!series.length) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100%', minHeight: 200 }}>
        <span style={{ fontSize: 12, color: T.dim }}>{t.noData}</span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, padding: 12, gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', justifyContent: 'center' }}>
        {series.map((s, i) => (
          <span key={s.vehicleId} title={s.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: 190, fontSize: 11, color: T.ink, whiteSpace: 'nowrap' }}>
            <span style={{ width: 24, height: 10, flexShrink: 0, borderRadius: 3, background: seriesColor(i) }} />
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</span>
          </span>
        ))}
      </div>
      <div ref={box} style={{ minHeight: 0, flex: 1, overflow: 'hidden' }}>
        <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t.distanceTravelled}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} stroke={T.line} strokeWidth={1} />
              <text x={PAD.left - 8} y={y(tick) + 3} textAnchor="end" style={{ fontSize: 10, fill: T.dim }}>
                {tick.toFixed(2)}
              </text>
            </g>
          ))}
          {rects.map((rect) => (
            <rect
              key={rect.key} x={PAD.left + rect.x} y={PAD.top + rect.y} width={rect.width} height={rect.height}
              fill={rect.color} opacity={hover === null || hover === rect.key ? 1 : 0.55}
              onMouseEnter={() => setHover(rect.key)} onMouseLeave={() => setHover(null)}
            >
              <title>{`${series[rect.seriesIndex].name} — ${bucketLabel(buckets[rect.bucket], unit)}: ${series[rect.seriesIndex].values[rect.bucket].toFixed(2)}`}</title>
            </rect>
          ))}
          {buckets.map((key, i) => (
            <text key={key} x={PAD.left + i * groupWidth + groupWidth / 2} y={height - 8} textAnchor="middle"
              style={{ fontSize: 10, fill: T.dim }}>
              {bucketLabel(key, unit)}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}
