'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { Landmark, Road } from '@/lib/types';
import type { Point } from '@/lib/maplayers';
import { useMapSurface } from '../map/MapSurface';
import { pinIcon } from './pin-icon';
import { escapeHtml } from '@/lib/escape-html';

const DRAFT_BLUE = '#3388ff';

interface Props {
  landmarks: Landmark[];
  roads: Road[];
  /** The point being placed, while the landmark form is open. */
  draftPin: Point | null;
  /** The line being drawn, while the road form is open. */
  draftLine: Point[];
  draftColor: string;
  selectedId: string | null;
  onPick: (p: Point) => void;
  onSelect: (id: string) => void;
}

/**
 * The landmarks and roads screen's drawing, on the shell's own map: every saved pin and line, plus
 * the one being drawn. A click hands the point back, so the form decides whether it lands a pin or a
 * corner of a line.
 *
 * Nothing is fitted on the way in: the map keeps the centre and the zoom the operator left it on,
 * the way the other panels do.
 */
export function MapLayersLayer({ landmarks, roads, draftPin, draftLine, draftColor, selectedId, onPick, onSelect }: Props) {
  const { map } = useMapSurface();
  const saved = useRef<L.LayerGroup | null>(null);
  const draft = useRef<L.LayerGroup | null>(null);
  const pick = useRef(onPick);
  const select = useRef(onSelect);
  pick.current = onPick;
  select.current = onSelect;

  useEffect(() => {
    if (!map) return;
    const savedGroup = L.layerGroup().addTo(map);
    const draftGroup = L.layerGroup().addTo(map);
    saved.current = savedGroup;
    draft.current = draftGroup;
    const onClick = (e: L.LeafletMouseEvent) => pick.current({ lat: e.latlng.lat, lon: e.latlng.lng });
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      savedGroup.remove(); draftGroup.remove();
      saved.current = null; draft.current = null;
    };
  }, [map]);

  // Every saved landmark and road, with the selected one drawn heavier.
  useEffect(() => {
    const group = saved.current;
    if (!group) return;
    group.clearLayers();
    for (const p of landmarks) {
      L.marker([p.lat, p.lon], { icon: pinIcon(p.id === selectedId ? '#0E7C9B' : '#0AA5CA') })
        .bindTooltip(escapeHtml(p.name), { direction: 'top', offset: [0, -30] })
        .on('click', () => select.current(p.id))
        .addTo(group);
    }
    for (const r of roads) {
      if ((r.points?.length ?? 0) < 2) continue;
      L.polyline(r.points.map((p) => [p.lat, p.lon] as [number, number]), {
        color: r.color, weight: r.id === selectedId ? 7 : 5, opacity: 0.9,
      })
        .bindTooltip(escapeHtml(r.name))
        .on('click', () => select.current(r.id))
        .addTo(group);
    }
  }, [landmarks, roads, selectedId]);

  // What the open form is drawing: a lone pin, or the line as far as it has been clicked.
  useEffect(() => {
    const group = draft.current;
    if (!group) return;
    group.clearLayers();
    if (draftPin) L.marker([draftPin.lat, draftPin.lon], { icon: pinIcon(draftColor, true), interactive: false }).addTo(group);
    if (draftLine.length === 1) {
      L.circleMarker([draftLine[0].lat, draftLine[0].lon], { radius: 5, color: DRAFT_BLUE, fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(group);
    } else if (draftLine.length > 1) {
      L.polyline(draftLine.map((p) => [p.lat, p.lon] as [number, number]), { color: draftColor, weight: 5, opacity: 0.9 }).addTo(group);
      for (const p of draftLine) {
        L.circleMarker([p.lat, p.lon], { radius: 4, color: DRAFT_BLUE, fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(group);
      }
    }
  }, [draftPin, draftLine, draftColor]);

  return null;
}
