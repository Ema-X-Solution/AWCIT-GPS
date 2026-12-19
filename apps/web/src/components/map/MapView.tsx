'use client';
import { useMapOverlays } from './useMapOverlays';
import L from 'leaflet';
import { MarkerClusterGroup, type MarkerCluster } from 'leaflet.markercluster';
import { useEffect, useRef } from 'react';
import { Geofence, Landmark, Road, Vehicle } from '@/lib/types';
import type { TrailPoint } from '@/lib/use-trail';
import { vehicleIcon } from './vehicle-icon';
import { loadDevice, loadFacts, vehiclePopupHtml, type VehicleFacts } from './vehicle-popup';
import { useT } from '@/lib/i18n';
import { addMapLayer, DEFAULT_MAP_LAYER, MAP_LAYERS, SAUDI_BOUNDS, MapLayer } from './layers';
import { MapAttribution, type AttributionPlacement } from './MapAttribution';
import { DEFAULT_MAP_TOOLS, MapTools } from './map-tools';
import { STATUS_COLOR } from '../ui/StatusBadge';


/**
 * The platform's cluster: a 58px bullseye drawn entirely on the inner element. A green ring with a
 * gap at the bottom, a teal ring inside it with the same gap, and the count on a 30px teal disc.
 * Nothing on the outer element, and no animation. Ten or more lose the green.
 */
const clusterIcon = (c: MarkerCluster) => {
  const n = c.getChildCount();
  const size = n >= 10 ? 'large' : n >= 5 ? 'largemedium' : 'largesmall';
  return L.divIcon({
    className: 'vehicle-cluster', iconSize: [58, 58], iconAnchor: [29, 29],
    html: `<div class="map-cluster map-cluster--${size}"><div class="map-cluster__inner"><b>${n}</b></div></div>`,
  });
};

/** Zoom level from which every vehicle shows its name chip. */
const LABEL_ZOOM = 16;

const NO_FENCES: Geofence[] = [];
const NO_POI: Landmark[] = [];

const NO_ROADS: Road[] = [];
const NO_TRAIL: TrailPoint[] = [];
const DEFAULT_TRAIL_COLOR = '#33cc33';

interface Props {
  vehicles: Vehicle[]; selectedId: string | null;
  /** The vehicle whose name bubble is up: a real tap on that marker's arrow, nothing else. */
  bubbleId?: string | null;
  /** `from` names the control that asked, so the caller decides what may raise the bubble. */
  onSelect: (id: string, from?: 'marker' | 'cluster') => void;
  /** A double-click on a marker opens that vehicle's device window. */
  onOpen?: (id: string) => void;
  /** A tap on the map itself, away from any marker: the tapped bubble is put away. */
  onMapClick?: () => void;
  layer?: MapLayer; onReady?: (map: L.Map) => void; fitSignal?: number; fences?: Geofence[]; trail?: TrailPoint[];
  /** The trail tab's colour for the selected vehicle. */
  trailColor?: string;
  /** Keep this vehicle under the centre of the map as it moves. */
  followId?: string | null;
  /** The rail's switches: which layers the map draws. */
  tools?: MapTools;
  /** Landmarks and roads a share link carries. */
  poi?: Landmark[]; routes?: Road[];
  /** Which corner carries the credit button. */
  attributionPlacement?: AttributionPlacement;
}

/** Map with one marker per vehicle that has a position. Satellite tiles by default. */
export default function MapView({ vehicles, selectedId, bubbleId = null, onSelect, onOpen, onMapClick, layer = DEFAULT_MAP_LAYER, onReady, fitSignal = 0, fences = NO_FENCES, trail = NO_TRAIL, trailColor = DEFAULT_TRAIL_COLOR, followId = null, tools = DEFAULT_MAP_TOOLS, poi = NO_POI, routes = NO_ROADS, attributionPlacement = 'auto' }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const markers = useRef(new Map<string, L.Marker>());
  const fitted = useRef(false);
  const tiles = useRef<L.FeatureGroup | undefined>(undefined);
  const cluster = useRef<MarkerClusterGroup | undefined>(undefined);
  const fenceLayer = useRef<L.LayerGroup | undefined>(undefined);
  const trailLine = useRef<L.Polyline | undefined>(undefined);
  /** The vehicles as they are right now, for the cluster list that opens on hover. */
  const vehiclesRef = useRef<Vehicle[]>(vehicles);
  vehiclesRef.current = vehicles;
  /** Routes, POI and traffic have their own groups, ready for the data they will draw. */
  const extra = useRef<{ routes?: L.LayerGroup; poi?: L.LayerGroup; traffic?: L.LayerGroup }>({});
  /** Whether the names switch is on; the zoom level alone used to decide it. */
  const namesOn = useRef(true);
  const applyLabels = useRef<() => void>(() => {});
  /** The vehicle popup: one Leaflet popup, moved to whichever arrow was clicked. */
  const popup = useRef<L.Popup | undefined>(undefined);
  const popupId = useRef<string | null>(null);
  const popupExpanded = useRef(false);
  const popupExtra = useRef<{ device: import('@/lib/types').Device | null; facts: VehicleFacts | null }>({ device: null, facts: null });
  const popupHtml = useRef('');
  const vehiclesById = useRef(new Map<string, Vehicle>());
  const drawPopup = useRef<() => void>(() => {});
  const wirePopup = useRef<() => void>(() => {});
  const openPopup = useRef<(id: string) => void>(() => {});
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  /** Fits the map to the vehicles, but only once the container has a real size. */
  const fitToMarkers = useRef<() => boolean>(() => false);

  const t = useT();
  const unit = t.vehicle.kmh;
  useEffect(() => {
    if (!el.current || map.current) return;
    // Leaflet's own strip is off: the same credit, with its links, sits in the corner button below.
    map.current = L.map(el.current, { maxZoom: 22, zoomControl: false, attributionControl: false });
    // The vehicle popup is a card the operator asked for, so it sits above the floating panels - the
    // list at 1000, the locate button at 1100, the bottom strip at 1001 - and still under the page's
    // context menus at 3000. Its own pane carries that height; the panels themselves are untouched.
    map.current.createPane('vehiclePopup');
    const popupPane = map.current.getPane('vehiclePopup');
    if (popupPane) popupPane.style.zIndex = '2000';
    map.current.fitBounds(SAUDI_BOUNDS);
    cluster.current = new MarkerClusterGroup({
      maxClusterRadius: 55, showCoverageOnHover: false, spiderfyOnMaxZoom: false, zoomToBoundsOnClick: true, iconCreateFunction: clusterIcon,
    });
    // The package ships its own Leaflet typings, so bridge them to ours.
    map.current.addLayer(cluster.current as unknown as L.Layer);
    // Name chips only for the selected vehicle, or when zoomed in far enough not to overlap.
    const m = map.current;
    const toggleLabels = () => m.getContainer().classList.toggle('show-vehicle-labels', namesOn.current || m.getZoom() >= LABEL_ZOOM);
    m.on('zoomend', toggleLabels);
    // A tap on bare map puts the tapped bubble away; a marker's own click does not bubble here.
    m.on('click', () => onMapClickRef.current?.());
    applyLabels.current = toggleLabels;
    toggleLabels();
    onReady?.(m);
    fenceLayer.current = L.layerGroup().addTo(map.current);
    fitToMarkers.current = () => {
      const size = m.getSize();
      const pts = [...markers.current.values()].map((x) => x.getLatLng());
      if (size.x < 80 || size.y < 80 || pts.length === 0) return false;
      m.fitBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 15 });
      return true;
    };
    // Fit once the container is real. When the rail opens or shuts the page frame insets itself, so
    // the container changes width; re-measuring keeps the tiles filling it, and the pan that follows
    // cancels the corner's move, so the ground under the map never slides sideways.
    let last = el.current.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const m = map.current;
      const node = el.current;
      if (!m || !node) return;
      const box = node.getBoundingClientRect();
      const dx = Math.round(box.left - last.left);
      const dy = Math.round(box.top - last.top);
      const grew = Math.round(box.width) !== Math.round(last.width) || Math.round(box.height) !== Math.round(last.height);
      last = box;
      // The rail sits at the start edge, so opening or shutting it moves this container's width and
      // leaves its corner where it was: the corner offsets stay zero and only the size changes. Both
      // cases have to re-measure, or Leaflet keeps drawing tiles for the old width and the strip the
      // container gained on the far side stays empty. The pan that follows cancels the corner's move
      // only, so the ground under the map still never slides sideways. Re-measuring comes before the
      // first fit, so a frame with nothing to fit still fills its width.
      if (!dx && !dy && !grew) return;
      // Keep the ground that was in the middle of the frame in the middle of the frame. Leaflet's
      // pan:false keeps the pixel origin instead, so every open or close of the sidebar moved the
      // map's centre by half the width it gained or lost (208px of sidebar = 4.57 degrees at zoom 5
      // on Saudi Arabia), and the point the user was watching drifted off centre. pan:true slides the
      // ground by half the difference, which is what keeps that point where it was. The corner move
      // is corrected after it, for the layouts where the frame insets itself instead of narrowing.
      m.invalidateSize({ pan: true, animate: false });
      if (dx || dy) m.panBy([dx, dy], { animate: false });
      if (!fitted.current) fitted.current = fitToMarkers.current();
    });
    observer.observe(el.current);
    return () => { observer.disconnect(); trailLine.current = undefined; map.current?.remove(); map.current = undefined; markers.current.clear(); cluster.current = undefined; };
  }, []);

  // The popup an arrow opens: one Leaflet popup for the whole map, moved to whichever arrow was
  // clicked. Because it is a Leaflet popup it lives in the map pane, so it rides with a drag, keeps
  // its tip on the marker, and closes on a click on the map. A second click on the same arrow leaves
  // it open, and picking a vehicle in the list never opens it.
  useEffect(() => {
    const p = L.popup({
      className: 'vehicle-popup', pane: 'vehiclePopup', closeButton: false, autoPan: true, autoClose: true, closeOnClick: true,
      offset: L.point(0, 7.5), minWidth: 322, maxWidth: 322,
    });
    p.on('remove', () => { popupId.current = null; popupHtml.current = ''; });
    popup.current = p;
    return () => { p.remove(); popup.current = undefined; };
  }, []);

  // The card's own controls: the X, the two tabs, the strip at the bottom, and the two locate buttons.
  wirePopup.current = () => {
    const el = popup.current?.getElement();
    if (!el || el.dataset.wired === '1') return;
    el.dataset.wired = '1';
    el.addEventListener('click', (event) => {
      // A click inside the card is the card's own business: it must never reach the map, or the
      // map's own close-on-click would shut the card the moment one of its buttons was used.
      event.stopPropagation();
      const target = event.target as HTMLElement;
      if (target.closest('[data-popup-close]')) { popup.current?.close(); return; }
      if (target.closest('[data-popup-more]') || target.closest('[data-popup-tab="more"]')) {
        popupExpanded.current = !popupExpanded.current;
        drawPopup.current();
        return;
      }
      if (target.closest('[data-popup-tab="main"]')) { popupExpanded.current = false; drawPopup.current(); return; }
      if (target.closest('[data-popup-locate]')) {
        const id = popupId.current;
        const v = id ? vehiclesById.current.get(id) : undefined;
        if (v && v.lat !== null && v.lon !== null) map.current?.panTo([v.lat, v.lon]);
      }
    });
  };

  vehiclesById.current = new Map(vehicles.map((v) => [v.id, v]));

  // Redraw only when the card's own text changed, so a live clock does not fight the layout.
  drawPopup.current = () => {
    const p = popup.current;
    const id = popupId.current;
    if (!p || !id) return;
    const v = vehiclesById.current.get(id);
    if (!v) return;
    const html = vehiclePopupHtml(v, t.popup, {
      device: popupExtra.current.device, facts: popupExtra.current.facts,
      now: Date.now(), expanded: popupExpanded.current,
    });
    // The card grows upward from its tip, and it must not drag the map with it: Leaflet's autoPan
    // would re-centre the ground every time a row appeared or the vehicle moved a metre. It is held
    // off for the redraw alone, so a card opened near the edge still pans into view once.
    const autoPan = p.options.autoPan;
    p.options.autoPan = false;
    if (v.lat !== null && v.lon !== null) {
      const at = L.latLng(v.lat, v.lon);
      const here = p.getLatLng();
      if (!here || !here.equals(at)) p.setLatLng(at);
    }
    if (html !== popupHtml.current) {
      popupHtml.current = html;
      p.setContent(html);
    }
    p.options.autoPan = autoPan;
  };

  openPopup.current = (id: string) => {
    const m = map.current;
    const p = popup.current;
    if (!m || !p) return;
    const v = vehiclesById.current.get(id);
    if (!v || v.lat === null || v.lon === null) return;
    // A second click on the same arrow keeps the card where it is; another arrow moves it there.
    const reopening = popupId.current !== id || !m.hasLayer(p);
    popupId.current = id;
    if (reopening) {
      popupExpanded.current = false;
      popupExtra.current = { device: null, facts: null };
      popupHtml.current = '';
      void loadFacts(id).then((facts) => { if (popupId.current === id) { popupExtra.current.facts = facts; drawPopup.current(); } });
      void loadDevice(id).then((device) => { if (popupId.current === id) { popupExtra.current.device = device; drawPopup.current(); } });
    }
    p.setLatLng([v.lat, v.lon]);
    drawPopup.current();
    if (reopening) p.openOn(m);
    wirePopup.current();
  };

  // The stop duration ticks in front of the operator, so the card is redrawn once a second while it
  // is open. A redraw whose text did not change does nothing.
  useEffect(() => {
    const timer = setInterval(() => { if (popupId.current) drawPopup.current(); }, 1000);
    return () => clearInterval(timer);
  }, []);

  // A language change rewrites the card's labels.
  useEffect(() => { drawPopup.current(); }, [t]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tiles.current?.remove();
    tiles.current = addMapLayer(m, layer);
    tiles.current.bringToBack();
  }, [layer]);

  useEffect(() => {
    const g = fenceLayer.current;
    if (!g) return;
    g.clearLayers();
    if (!tools.geofences) return;
    for (const f of fences) {
      // A zone is a circle or a polygon now, and only the visible ones are drawn.
      if (!f.visible) continue;
      const look = { color: f.color || '#f2b632', weight: 2, fillOpacity: 0.12, interactive: false } as const;
      if (f.shape === 'polygon' && f.polygon && f.polygon.length > 2) {
        L.polygon(f.polygon.map((p): [number, number] => [p.lat, p.lon]), look).bindTooltip(f.name).addTo(g);
      } else if (f.centerLat !== null && f.centerLon !== null) {
        L.circle([f.centerLat, f.centerLon], { ...look, radius: f.radiusM ?? 0 }).bindTooltip(f.name).addTo(g);
      }
    }
  }, [fences, tools.geofences]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!trailLine.current) trailLine.current = L.polyline([], { color: trailColor, weight: 4, opacity: 0.85, interactive: false }).addTo(m);
    trailLine.current.setStyle({ color: trailColor });
    trailLine.current.setLatLngs(tools.trail ? trail : []);
  }, [trail, trailColor, tools.trail]);

  // The vehicles themselves: the cluster group goes on and off the map with the switch.
  useEffect(() => {
    const m = map.current;
    const group = cluster.current as unknown as L.Layer | undefined;
    if (!m || !group) return;
    if (tools.objects) { if (!m.hasLayer(group)) m.addLayer(group); }
    else if (m.hasLayer(group)) m.removeLayer(group);
  }, [tools.objects]);

  useMapOverlays(map, extra, tools, poi, routes);

  useEffect(() => {
    namesOn.current = tools.names;
    applyLabels.current();
  }, [tools.names]);

  useEffect(() => {
    const m = map.current;
    if (!m || fitSignal === 0) return;
    const pts = [...markers.current.values()].map((x) => x.getLatLng());
    if (pts.length > 0) { m.invalidateSize(); m.fitBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 15 }); }
  }, [fitSignal]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const live = new Set<string>();
    for (const v of vehicles) {
      if (v.lat === null || v.lon === null) continue;
      live.add(v.id);
      // With the names switch on, every vehicle carries its bubble with no interaction at all.
      // With it off, only the arrow he tapped carries one - and that tap is the only thing that
      // raises a bubble then. The tapped marker alone is raised over its neighbours.
      const showLabel = tools.names || v.id === bubbleId;
      const icon = vehicleIcon(v.status, v.heading ?? 0, v.id === selectedId, showLabel ? { name: v.name, speedKmh: v.speedKmh, unit: unit } : undefined, v.id === bubbleId);
      const existing = markers.current.get(v.id);
      if (existing) { existing.setLatLng([v.lat, v.lon]); existing.setIcon(icon); cluster.current?.refreshClusters(existing); }
      else markers.current.set(v.id, L.marker([v.lat, v.lon], { icon, vehicleId: v.id } as L.MarkerOptions)
        // Both halves of the tap: the platform selects the vehicle from the arrow and opens its card.
        .on('click', () => { onSelectRef.current(v.id, 'marker'); openPopup.current(v.id); })
        .on('dblclick', () => onOpenRef.current?.(v.id)));
      if (!existing) cluster.current?.addLayer(markers.current.get(v.id)!);
    }
    for (const [id, marker] of markers.current) if (!live.has(id)) { cluster.current?.removeLayer(marker); markers.current.delete(id); }
    if (popupId.current && !live.has(popupId.current)) popup.current?.close();
    if (popupId.current) drawPopup.current();

    if (!fitted.current && live.size > 0) {
      // The panel and rail take part of the map, and the container may still be settling on first paint.
      requestAnimationFrame(() => { m.invalidateSize(); fitted.current = fitToMarkers.current(); });
    }
  }, [vehicles, selectedId, bubbleId, unit, tools.names]);

  /**
   * Hovering a cluster lists the vehicles inside it, the way the platform Amr compares us with does:
   * one row per vehicle with its state colour and its plate. It opens only for a group (a single
   * vehicle is its own marker), it never moves the map, and it closes as soon as the pointer leaves
   * both the badge and the list, so the map underneath stays usable.
   *
   * The card is a fixed element on the body rather than a Leaflet popup: a popup lives inside the map
   * pane and gets clipped by the panel that sits over the map's edge.
   */
  useEffect(() => {
    const m = map.current;
    // The cluster group is an Evented at runtime; its typings only carry the layer side.
    const c = cluster.current as unknown as L.Evented | undefined;
    if (!m || !c) return;
    // A phone gets no cluster list at all: there is no hover on a touch screen, and the card covered
    // more of the map than it explained. A tap on a cluster only zooms; the desktop keeps the list.
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) return;
    let card: HTMLDivElement | undefined;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    const remove = () => { card?.remove(); card = undefined; };
    const keepOpen = () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = undefined; } };
    const closeSoon = () => { keepOpen(); hideTimer = setTimeout(remove, 220); };
    const escape = (t: string) => t.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
    const rowsFor = (markers: L.Marker[]) => markers.map((marker) => {
      const v = vehiclesRef.current.find((x) => x.id === (marker.options as { vehicleId?: string }).vehicleId);
      if (!v) return '';
      const plate = v.plate && v.plate.trim() ? v.plate : v.name;
      const speed = v.speedKmh === null ? '' : `${Math.round(v.speedKmh)}`;
      return `<button type="button" class="cluster-list__row" data-vehicle-id="${escape(v.id)}">`
        + `<span class="cluster-list__dot" style="background:${STATUS_COLOR[v.status]}"></span>`
        + `<span class="cluster-list__plate">${escape(plate)}</span>`
        + `<span class="cluster-list__meta">${speed ? `<span class="cluster-list__speed">${speed}</span>` : ''}`
        + `${v.ignition === true ? '<span class="cluster-list__key" title="on">&#9679;</span>' : ''}</span>`
        + '</button>';
    }).join('');
    const show = (clusterMarker: MarkerCluster) => {
      const kids = clusterMarker.getAllChildMarkers();
      if (kids.length < 2) return;
      remove();
      card = document.createElement('div');
      card.className = 'cluster-list__card';
      card.innerHTML = `<div class="cluster-list__rows">${rowsFor(kids)}</div>`;
      document.body.appendChild(card);
      const point = m.latLngToContainerPoint(clusterMarker.getLatLng());
      const box = m.getContainer().getBoundingClientRect();
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      let left = box.left + point.x + 38;
      if (left + width > window.innerWidth - 8) left = box.left + point.x - width - 38;
      let top = box.top + point.y - 24;
      top = Math.min(Math.max(8, top), window.innerHeight - height - 8);
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
      card.addEventListener('mouseenter', keepOpen);
      card.addEventListener('mouseleave', closeSoon);
      card.querySelectorAll<HTMLElement>('[data-vehicle-id]').forEach((row) => {
        row.addEventListener('click', () => {
          const id = row.dataset.vehicleId;
          if (id) onSelectRef.current(id, 'cluster');
          remove();
        });
      });
    };
    const onOver = (e: L.LeafletEvent) => { keepOpen(); show((e as unknown as { layer: MarkerCluster }).layer); };
    c.on('clustermouseover', onOver);
    c.on('clustermouseout', closeSoon);
    return () => {
      c.off('clustermouseover', onOver);
      c.off('clustermouseout', closeSoon);
      keepOpen();
      remove();
    };
  }, []);

  useEffect(() => {
    const v = vehicles.find((x) => x.id === selectedId);
    if (v && v.lat !== null && v.lon !== null) map.current?.panTo([v.lat, v.lon]);
    // Only re-centre when the selection changes, not on every live update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Following a vehicle: recentre on every position update, at least at street level.
  useEffect(() => {
    if (!followId) return;
    const v = vehicles.find((x) => x.id === followId);
    const m = map.current;
    if (!m || !v || v.lat === null || v.lon === null) return;
    m.setView([v.lat, v.lon], Math.max(m.getZoom(), 15));
  }, [followId, vehicles]);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" />
      <MapAttribution html={MAP_LAYERS[layer].attribution} placement={attributionPlacement} />
    </div>
  );
}
