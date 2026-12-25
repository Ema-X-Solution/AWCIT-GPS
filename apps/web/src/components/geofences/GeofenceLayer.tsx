'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { Geofence, GeofencePoint, GeofenceShape } from '@/lib/types';
import { useMapSurface } from '../map/MapSurface';
import { escapeHtml } from '@/lib/escape-html';

export interface FenceDraft {
  shape: GeofenceShape;
  polygon: GeofencePoint[];
  center: GeofencePoint | null;
  radiusM: number | null;
  color: string;
}

const DRAW_BLUE = '#3388ff';

/** The platform's corner handle: a small white square, the same one Leaflet's own drawing uses. */
const corner = L.divIcon({
  className: '',
  html: '<span style="display:block;width:11px;height:11px;background:#fff;border:1px solid #6b7485;box-sizing:border-box"></span>',
  iconSize: [11, 11],
  iconAnchor: [5, 5],
});

interface Props {
  fences: Geofence[];
  draft: FenceDraft | null;
  selectedId: string | null;
  onPick: (p: GeofencePoint) => void;
  onFinish: () => void;
  onSelect: (id: string) => void;
}

/**
 * The zones screen's drawing, on the shell's own map: the saved zones in their own colours, and the
 * one being drawn on top. A click adds a corner to a polygon or sets a circle's centre, then its
 * radius.
 *
 * The shell draws the zones for the fleet as a whole in its own plain style; while this screen is
 * open it hands that drawing over, so a zone is not painted twice and the selected one can stand out.
 * Nothing is fitted on the way in: the map keeps the centre and the zoom the operator left it on.
 */
export function GeofenceLayer({ fences, draft, selectedId, onPick, onFinish, onSelect }: Props) {
  const { map, ownFences } = useMapSurface();
  const saved = useRef<L.LayerGroup | null>(null);
  const drawing = useRef<L.LayerGroup | null>(null);
  const preview = useRef<L.LayerGroup | null>(null);
  const pick = useRef(onPick);
  const finish = useRef(onFinish);
  const select = useRef(onSelect);
  pick.current = onPick;
  finish.current = onFinish;
  select.current = onSelect;

  // The shell's own drawing steps aside for as long as this screen is open.
  useEffect(() => { ownFences(true); return () => ownFences(false); }, [ownFences]);

  useEffect(() => {
    if (!map) return;
    const savedGroup = L.layerGroup().addTo(map);
    const drawingGroup = L.layerGroup().addTo(map);
    const previewGroup = L.layerGroup().addTo(map);
    saved.current = savedGroup;
    drawing.current = drawingGroup;
    preview.current = previewGroup;
    const onClick = (e: L.LeafletMouseEvent) => pick.current({ lat: e.latlng.lat, lon: e.latlng.lng });
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      savedGroup.remove(); drawingGroup.remove(); previewGroup.remove();
      saved.current = null; drawing.current = null; preview.current = null;
    };
  }, [map]);

  // A circle is drawn by dragging out from its centre, so the map must not pan while one is drawn.
  useEffect(() => {
    if (!map) return;
    if (!draft || draft.shape !== 'circle') return;
    const start: { at: L.LatLng | null } = { at: null };
    const down = (e: L.LeafletMouseEvent) => { start.at = e.latlng; map.dragging.disable(); };
    const move = (e: L.LeafletMouseEvent) => {
      const from = start.at;
      const group = preview.current;
      if (!from || !group) return;
      group.clearLayers();
      L.circle(from, { radius: map.distance(from, e.latlng), color: DRAW_BLUE, weight: 4, fillColor: DRAW_BLUE, fillOpacity: 0.2 }).addTo(group);
    };
    const up = (e: L.LeafletMouseEvent) => {
      map.dragging.enable();
      preview.current?.clearLayers();
      const from = start.at;
      start.at = null;
      if (!from || map.distance(from, e.latlng) < 10) return;
      // The centre first, then the edge, so the draft has the centre when the radius arrives.
      pick.current({ lat: from.lat, lon: from.lng });
      setTimeout(() => pick.current({ lat: e.latlng.lat, lon: e.latlng.lng }), 0);
    };
    map.on('mousedown', down);
    map.on('mousemove', move);
    map.on('mouseup', up);
    return () => {
      map.off('mousedown', down); map.off('mousemove', move); map.off('mouseup', up);
      map.dragging.enable();
      preview.current?.clearLayers();
    };
  }, [draft, map]);

  useEffect(() => {
    const group = saved.current;
    if (!group) return;
    group.clearLayers();
    for (const f of fences) {
      const picked = f.id === selectedId;
      const style = { color: f.color, weight: picked ? 4 : 2, fillColor: f.color, fillOpacity: picked ? 0.32 : 0.2 };
      const layer = f.shape === 'circle' && f.centerLat != null && f.centerLon != null
        ? L.circle([f.centerLat, f.centerLon], { ...style, radius: f.radiusM ?? 0 })
        : L.polygon((f.polygon ?? []).map((p) => [p.lat, p.lon] as [number, number]), style);
      layer.bindTooltip(escapeHtml(f.name)).on('click', () => select.current(f.id));
      layer.addTo(group);
    }
  }, [fences, selectedId]);

  useEffect(() => {
    const group = drawing.current;
    if (!group) return;
    group.clearLayers();
    if (!draft) return;
    // The platform draws an unfinished shape in Leaflet's own blue and switches it to the chosen
    // colour the moment the shape holds: three corners for a polygon, a radius for a circle.
    const holds = draft.shape === 'circle' ? draft.radiusM != null : draft.polygon.length >= 3;
    const color = holds ? draft.color : DRAW_BLUE;
    const style = { color, weight: 4, fillColor: color, fillOpacity: 0.2 };
    if (draft.shape === 'circle' && draft.center) {
      L.circle([draft.center.lat, draft.center.lon], { ...style, radius: draft.radiusM ?? 0 }).addTo(group);
      if (draft.radiusM == null) L.marker([draft.center.lat, draft.center.lon], { icon: corner, interactive: false }).addTo(group);
      return;
    }
    const latlngs = draft.polygon.map((p) => [p.lat, p.lon] as [number, number]);
    if (latlngs.length >= 3) L.polygon(latlngs, style).addTo(group);
    else if (latlngs.length >= 2) L.polyline(latlngs, style).addTo(group);
    // The first corner ends the polygon, the way the platform ends it: one click on it.
    draft.polygon.forEach((p, i) => {
      const handle = L.marker([p.lat, p.lon], { icon: corner });
      if (i === 0 && draft.polygon.length >= 3) {
        handle.on('click', (e) => { L.DomEvent.stopPropagation(e); finish.current(); });
      }
      handle.addTo(group);
    });
  }, [draft]);

  return null;
}
