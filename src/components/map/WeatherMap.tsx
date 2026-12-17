/**
 * Lazy-loaded Leaflet weather map (spec §8). Default export.
 *
 * - Precipitation: Esri Light Gray base + RainViewer radar + Light Gray labels on top.
 * - Wind: Esri Dark Gray base + animated WindCanvasLayer + dark labels pane above the wind.
 * - Temperature: Esri Dark Gray base + temperature grid heatmap + dark labels on top.
 * - Optional Google Maps basemap (Map Tiles API session) only when a key exists AND the
 *   host opts in (`basemap="google"`); falls back to the default basemap on any error.
 * - Fullscreen: a tap anywhere reports `onMapClick` (single-tap only — double-tap zoom
 *   is discriminated with a short delay) and the host can pin a React `probe` popover
 *   at that point; it is portalled into a Leaflet marker so it tracks pan/zoom natively.
 *
 * Leaflet JS + CSS live only in this chunk, so they're never part of the initial bundle.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { WindCanvasLayer } from './WindCanvasLayer';

export type MapLayerKind = 'precipitation' | 'wind' | 'temperature';

export interface MapProbe {
  lat: number;
  /** Unwrapped longitude as reported by `onMapClick` (keeps the current world copy). */
  lon: number;
  content: ReactNode;
}

export interface MapMarker {
  id: string;
  lat: number;
  lon: number;
  /** Already formatted, e.g. `7°`. */
  label: string;
  name: string;
  primary?: boolean;
}

export interface RadarFrame {
  /** epoch seconds */
  time: number;
  path: string;
}

export interface WeatherMapApi {
  flyTo(lat: number, lon: number, zoom?: number): void;
  getZoom(): number;
  /** Container pixel position of a lat/lon (null before the map exists). */
  project(lat: number, lon: number): { x: number; y: number } | null;
  /** Container size in CSS px. */
  getSize(): { x: number; y: number } | null;
}

export interface WeatherMapProps {
  layer: MapLayerKind;
  lat: number;
  lon: number;
  zoom: number;
  variant: 'preview' | 'fullscreen';
  /** Whether canvas animation may run (host pauses when off-screen). Default true. */
  animate?: boolean;
  markers?: MapMarker[];
  onMarkerClick?: (id: string) => void;
  /** Index into the radar frames (default: latest). */
  radarFrameIndex?: number | null;
  onRadarFrames?: (frames: RadarFrame[]) => void;
  /** Fired once the requested radar frame's tiles are on screen (playback gating). */
  onRadarFrameShown?: (index: number) => void;
  /** 0 = current, 1..24 = +hours (fullscreen only; wind + temperature). */
  windHourIndex?: number;
  onWindTimeline?: (timesMs: number[]) => void;
  /** Temperature layer value labels (°C in → display string in the user's unit). */
  formatTemp?: (c: number) => string;
  /** Fullscreen single tap on the map (not on a marker). `lon` is unwrapped. */
  onMapClick?: (lat: number, lon: number) => void;
  probe?: MapProbe | null;
  basemap?: 'default' | 'google';
  googleMapsApiKey?: string;
  onBasemapError?: (message: string) => void;
  onStatus?: (status: 'loading' | 'ready' | 'error') => void;
  apiRef?: RefObject<WeatherMapApi | null>;
  className?: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
// NOTE: Carto basemaps (spec §8.1) now return an "API KEY REQUIRED" watermark for
// keyless use (verified Dec 2026), so the free default is Esri's keyless, CORS-`*`
// Light/Dark Gray Canvas, which conveniently ships separate base + label ("Reference")
// layers so labels can float above radar / wind exactly as the spec intends.
const BASE_ATTR =
  '&copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
const RAINVIEWER_ATTR =
  'Radar &copy; <a href="https://www.rainviewer.com/" target="_blank" rel="noopener noreferrer">RainViewer</a>';
const OPEN_METEO_ATTR =
  'Weather data &copy; <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>';
const GOOGLE_ATTR = 'Map data &copy; Google';

const ESRI = (style: string) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${style}/MapServer/tile/{z}/{y}/{x}`;
const BASE_TILE_OPTS = { maxNativeZoom: 16, maxZoom: 19, crossOrigin: true } as const;
const RADAR_OPACITY = 0.68;
/** RainViewer serves z ≤ 7 only. With 512px tiles (zoomOffset −1) that is map zoom 8. */
const RADAR_MAX_NATIVE_MAP_ZOOM = 8;
/** Scrubbing: wait this long before requesting a not-yet-loaded frame's tiles. */
const RADAR_SCRUB_DEFER_MS = 150;
const MAP_MIN_ZOOM = 2;
const MAP_MAX_ZOOM = 12;
/** Single vs double tap discrimination (also debounces rapid taps). */
const CLICK_DELAY_MS = 260;

// ---------------------------------------------------------------------------
// RainViewer frames (5-min cache, past frames only)
// ---------------------------------------------------------------------------
interface RadarIndex {
  at: number;
  host: string;
  frames: RadarFrame[];
}
let radarCache: RadarIndex | null = null;
let radarInflight: Promise<RadarIndex> | null = null;
const RADAR_TTL_MS = 5 * 60 * 1000;

async function fetchRadarIndex(): Promise<RadarIndex> {
  if (radarCache && Date.now() - radarCache.at < RADAR_TTL_MS) return radarCache;
  if (radarInflight) return radarInflight;
  radarInflight = (async () => {
    const res = await fetch('https://api.rainviewer.com/public/weather-maps.json');
    if (!res.ok) throw new Error(`RainViewer HTTP ${res.status}`);
    const json = (await res.json()) as {
      host?: string;
      radar?: { past?: Array<{ time: number; path: string }> };
    };
    const frames = (json.radar?.past ?? [])
      .filter((f) => f && typeof f.path === 'string' && f.path.length > 0 && typeof f.time === 'number')
      .map((f) => ({ time: f.time, path: f.path }))
      .sort((a, b) => a.time - b.time);
    const idx: RadarIndex = {
      at: Date.now(),
      host: json.host || 'https://tilecache.rainviewer.com',
      frames,
    };
    if (frames.length > 0) radarCache = idx;
    return idx;
  })();
  try {
    return await radarInflight;
  } finally {
    radarInflight = null;
  }
}

// ---------------------------------------------------------------------------
// Google Map Tiles API session (optional basemap)
// ---------------------------------------------------------------------------
const googleSessions = new Map<string, { session: string; expiresAt: number }>();

const GOOGLE_LIGHT_STYLES = [
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ saturation: -100 }, { lightness: 30 }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#c9d6e3' }] },
  { featureType: 'landscape', elementType: 'geometry', stylers: [{ color: '#eef0f2' }] },
];
const GOOGLE_DARK_STYLES = [
  { elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { elementType: 'geometry', stylers: [{ color: '#1d2430' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2a3342' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0f1724' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#4a5568' }] },
];

async function getGoogleSession(apiKey: string, dark: boolean): Promise<string> {
  const cacheKey = `${dark ? 'd' : 'l'}:${apiKey}`;
  const hit = googleSessions.get(cacheKey);
  if (hit && hit.expiresAt - Date.now() > 60_000) return hit.session;
  const res = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mapType: 'roadmap',
      language: navigator.language || 'en-US',
      region: 'US',
      styles: dark ? GOOGLE_DARK_STYLES : GOOGLE_LIGHT_STYLES,
    }),
  });
  if (!res.ok) throw new Error(`Google Map Tiles HTTP ${res.status}`);
  const json = (await res.json()) as { session?: string; expiry?: string };
  if (!json.session) throw new Error('Google Map Tiles: no session');
  const expiresAt = json.expiry ? Number(json.expiry) * 1000 : Date.now() + 60 * 60 * 1000;
  googleSessions.set(cacheKey, { session: json.session, expiresAt });
  return json.session;
}

// ---------------------------------------------------------------------------
// Scoped CSS (injected once with this lazy chunk; index.css stays Leaflet-free)
// ---------------------------------------------------------------------------
const STYLE_ID = 'wx-map-styles';
function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = `
.wx-map { width: 100%; height: 100%; font-family: inherit; }
.wx-map.leaflet-container { background: #dde2e7; outline: none; }
.wx-map.wx-wind.leaflet-container { background: #10263b; }
.wx-map .leaflet-control-attribution {
  font-size: 10px; line-height: 1.4; padding: 1px 6px; border-top-left-radius: 6px;
  background: rgba(255,255,255,0.62); color: rgba(30,36,44,0.75);
  -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
}
.wx-map:not(.wx-full) .leaflet-control-attribution {
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;
}
.wx-map .leaflet-control-attribution a { color: inherit; text-decoration: none; }
.wx-map.wx-full .leaflet-bottom { bottom: calc(var(--safe-bottom-pad, 12px) + 70px); }
.wx-map.wx-full .leaflet-control-attribution { border-radius: 6px; margin: 0 8px 0 8px; max-width: calc(100vw - 16px); }
.wx-map.wx-wind .leaflet-control-attribution { background: rgba(10,18,28,0.45); color: rgba(255,255,255,0.72); }
.wx-map .leaflet-control-attribution .leaflet-attribution-flag { display: none !important; }
.wx-map .wx-labels-light img { filter: contrast(1.1) drop-shadow(0 0 2px rgba(255,255,255,0.85)); }
.wx-map .wx-labels-dark img { filter: brightness(1.45) contrast(1.2) drop-shadow(0 1px 2px rgba(0,0,0,0.95)) drop-shadow(0 0 3px rgba(0,0,0,0.7)); }
.wx-map .leaflet-pane.leaflet-labels-pane, .wx-map .leaflet-pane.leaflet-wind-pane { pointer-events: none; }
.wx-marker { background: none; border: 0; }
.wx-pin { position: absolute; left: 0; top: 0; transform: translate(-50%, -50%); display: flex; flex-direction: column; align-items: center; gap: 3px; pointer-events: auto; cursor: pointer; }
.wx-pill {
  min-width: 38px; height: 28px; padding: 0 9px; border-radius: 9999px;
  display: flex; align-items: center; justify-content: center;
  font: 600 15px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, system-ui, sans-serif;
  font-variant-numeric: tabular-nums; color: #fff; white-space: nowrap;
  background: rgba(36, 44, 58, 0.78); border: 1px solid rgba(255,255,255,0.28);
  box-shadow: 0 2px 10px rgba(0,0,0,0.30);
}
.wx-pin.primary .wx-pill {
  background: rgba(20, 120, 255, 0.92); border-color: rgba(255,255,255,0.6);
  box-shadow: 0 0 0 4px rgba(20,120,255,0.22), 0 0 18px rgba(80,160,255,0.75), 0 2px 10px rgba(0,0,0,0.3);
}
.wx-pin-name {
  font: 600 12px/1.15 -apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, system-ui, sans-serif;
  color: #1f2630; white-space: nowrap; text-shadow: 0 0 3px rgba(255,255,255,0.95), 0 0 6px rgba(255,255,255,0.8);
}
.wx-wind .wx-pin-name { color: #fff; text-shadow: 0 1px 3px rgba(0,0,0,0.9); }
.wx-probe-anchor { background: none; border: 0; }
.wx-probe-anchor > * { pointer-events: auto; }
`;
  document.head.appendChild(el);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function WeatherMap({
  layer,
  lat,
  lon,
  zoom,
  variant,
  animate = true,
  markers,
  onMarkerClick,
  radarFrameIndex = null,
  onRadarFrames,
  onRadarFrameShown,
  windHourIndex = 0,
  onWindTimeline,
  formatTemp,
  onMapClick,
  probe,
  basemap = 'default',
  googleMapsApiKey,
  onBasemapError,
  onStatus,
  apiRef,
  className,
}: WeatherMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const interactive = variant === 'fullscreen';
  const isDark = layer !== 'precipitation';

  // Latest callbacks without re-running effects.
  const cbRef = useRef({
    onMarkerClick,
    onRadarFrames,
    onRadarFrameShown,
    onWindTimeline,
    onBasemapError,
    onStatus,
    onMapClick,
    formatTemp,
  });
  cbRef.current = {
    onMarkerClick,
    onRadarFrames,
    onRadarFrameShown,
    onWindTimeline,
    onBasemapError,
    onStatus,
    onMapClick,
    formatTemp,
  };

  // --- create / destroy map ------------------------------------------------
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensureStyles();
    const reduce = prefersReducedMotion();
    const safeMinZoom = (h: number, w: number) =>
      Math.max(MAP_MIN_ZOOM, Math.ceil(Math.log2(Math.max(h, w / 2, 256) / 256)));
    const map = L.map(el, {
      center: [lat, lon],
      zoom,
      minZoom: interactive ? safeMinZoom(el.clientHeight, el.clientWidth) : MAP_MIN_ZOOM,
      maxZoom: MAP_MAX_ZOOM,
      // Keep the view inside the Mercator latitude range (no grey void past the poles);
      // longitude stays unbounded and worldCopyJump keeps the center in [-180, 180].
      maxBounds: L.latLngBounds([-85, -1e4], [85, 1e4]),
      maxBoundsViscosity: 1,
      zoomControl: false,
      attributionControl: true,
      dragging: interactive,
      touchZoom: interactive,
      doubleClickZoom: interactive,
      scrollWheelZoom: interactive,
      boxZoom: interactive,
      keyboard: interactive,
      inertia: interactive && !reduce,
      zoomSnap: interactive ? 0.5 : 1,
      worldCopyJump: true,
      fadeAnimation: !reduce,
      zoomAnimation: !reduce,
      markerZoomAnimation: !reduce,
    });
    map.attributionControl.setPrefix(false);
    const radarPane = map.createPane('radar');
    radarPane.style.zIndex = '300';
    radarPane.style.pointerEvents = 'none';
    const windPane = map.createPane('wind');
    windPane.style.zIndex = '350';
    windPane.classList.add('leaflet-wind-pane');
    const labelsPane = map.createPane('labels');
    labelsPane.style.zIndex = '450';
    labelsPane.classList.add('leaflet-labels-pane');
    mapRef.current = map;
    setMapReady(true);

    // Single tap → onMapClick (a second tap within CLICK_DELAY_MS = double-tap zoom).
    let clickTimer: number | undefined;
    const onClick = (e: L.LeafletMouseEvent) => {
      const target = e.originalEvent.target as HTMLElement | null;
      if (target?.closest('.wx-pin, .wx-probe-anchor, .leaflet-control')) return;
      if (clickTimer) {
        window.clearTimeout(clickTimer);
        clickTimer = undefined;
        return;
      }
      const { lat: la, lng } = e.latlng;
      clickTimer = window.setTimeout(() => {
        clickTimer = undefined;
        cbRef.current.onMapClick?.(la, lng);
      }, CLICK_DELAY_MS);
    };
    const cancelClick = () => {
      if (clickTimer) window.clearTimeout(clickTimer);
      clickTimer = undefined;
    };
    if (interactive) {
      map.on('click', onClick);
      map.on('dblclick zoomstart', cancelClick);
    }

    let ro: ResizeObserver | null = null;
    let roRaf = 0;
    if (typeof ResizeObserver !== 'undefined') {
      // Coalesce to one invalidateSize per frame (split-view sidebar animations).
      ro = new ResizeObserver(() => {
        if (roRaf) return;
        roRaf = requestAnimationFrame(() => {
          roRaf = 0;
          if (interactive) {
            const minZ = safeMinZoom(el.clientHeight, el.clientWidth);
            if (map.getMinZoom() !== minZ) {
              map.setMinZoom(minZ);
              if (map.getZoom() < minZ) map.setZoom(minZ, { animate: false });
            }
          }
          map.invalidateSize({ pan: false });
        });
      });
      ro.observe(el);
    }
    return () => {
      ro?.disconnect();
      if (roRaf) cancelAnimationFrame(roRaf);
      cancelClick();
      setMapReady(false);
      mapRef.current = null;
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  // --- imperative API --------------------------------------------------------
  useEffect(() => {
    if (!apiRef) return;
    if (!mapReady) return;
    apiRef.current = {
      flyTo: (la, lo, z) => {
        const map = mapRef.current;
        if (!map) return;
        if (prefersReducedMotion()) map.setView([la, lo], z ?? map.getZoom(), { animate: false });
        else map.flyTo([la, lo], z ?? map.getZoom(), { duration: 0.8 });
      },
      getZoom: () => mapRef.current?.getZoom() ?? zoom,
      project: (la, lo) => {
        const map = mapRef.current;
        if (!map) return null;
        const p = map.latLngToContainerPoint([la, lo]);
        return { x: p.x, y: p.y };
      },
      getSize: () => {
        const map = mapRef.current;
        if (!map) return null;
        const s = map.getSize();
        return { x: s.x, y: s.y };
      },
    };
    return () => {
      apiRef.current = null;
    };
  }, [apiRef, mapReady, zoom]);

  // --- view follows props (preview recenters on city change) ----------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setView([lat, lon], zoom, { animate: false });
  }, [lat, lon, zoom, mapReady]);

  // --- container class for theme --------------------------------------------
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.classList.toggle('wx-wind', isDark);
  }, [isDark, mapReady]);

  // --- basemap + labels -------------------------------------------------------
  const [googleFailed, setGoogleFailed] = useState(false);
  useEffect(() => {
    setGoogleFailed(false);
  }, [googleMapsApiKey]);
  const useGoogle = basemap === 'google' && !!googleMapsApiKey && !googleFailed && interactive;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const added: L.Layer[] = [];
    let cancelled = false;

    const addDefaultBase = () => {
      const base = L.tileLayer(ESRI(isDark ? 'World_Dark_Gray_Base' : 'World_Light_Gray_Base'), {
        ...BASE_TILE_OPTS,
        attribution: BASE_ATTR,
      });
      base.addTo(map);
      added.push(base);
    };

    // Labels always float above radar / wind / temperature.
    const labels = L.tileLayer(ESRI(isDark ? 'World_Dark_Gray_Reference' : 'World_Light_Gray_Reference'), {
      ...BASE_TILE_OPTS,
      attribution: useGoogle ? BASE_ATTR : undefined,
      pane: 'labels',
      className: isDark ? 'wx-labels-dark' : 'wx-labels-light',
    });

    if (useGoogle && googleMapsApiKey) {
      getGoogleSession(googleMapsApiKey, isDark)
        .then((session) => {
          if (cancelled) return;
          const g = L.tileLayer(
            `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(session)}&key=${encodeURIComponent(googleMapsApiKey)}`,
            { maxZoom: 19, attribution: GOOGLE_ATTR },
          );
          g.addTo(map);
          added.push(g);
          // Google light style keeps its own labels under the radar; dark layers use Esri labels on top.
          if (isDark) {
            labels.addTo(map);
            added.push(labels);
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          console.warn('[map] Google basemap failed, falling back to default basemap', err);
          cbRef.current.onBasemapError?.(err instanceof Error ? err.message : 'Google Maps unavailable');
          setGoogleFailed(true);
        });
    } else {
      addDefaultBase();
      labels.addTo(map);
      added.push(labels);
    }
    return () => {
      cancelled = true;
      added.forEach((l) => l.remove());
    };
  }, [isDark, useGoogle, googleMapsApiKey, mapReady]);

  // --- radar frames -----------------------------------------------------------
  const [radar, setRadar] = useState<RadarIndex | null>(null);
  useEffect(() => {
    if (layer !== 'precipitation' || !mapReady) return;
    let cancelled = false;
    const load = () =>
      fetchRadarIndex()
        .then((idx) => {
          if (cancelled) return;
          setRadar((prev) => (prev && prev.at === idx.at ? prev : idx));
          cbRef.current.onRadarFrames?.(idx.frames);
          if (idx.frames.length === 0) cbRef.current.onStatus?.('error');
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          console.warn('[map] RainViewer failed', err);
          cbRef.current.onStatus?.('error');
        });
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, RADAR_TTL_MS);
    const onVis = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener('visibilitychange', onVis);
    const map = mapRef.current;
    map?.attributionControl.addAttribution(RAINVIEWER_ATTR);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
      map?.attributionControl.removeAttribution(RAINVIEWER_ATTR);
    };
  }, [layer, mapReady]);

  /**
   * Radar tile layers by frame path. Frames visited during playback stay cached (opacity 0)
   * so the next loop costs zero requests; as soon as the view moves every hidden layer is
   * dropped (each would otherwise refetch its viewport), keeping only current + next.
   */
  const radarLayersRef = useRef(new Map<string, L.TileLayer>());
  const radarKeepRef = useRef(new Set<string>());
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const layers = radarLayersRef.current;
    const prune = () => {
      layers.forEach((l, path) => {
        if (!radarKeepRef.current.has(path)) {
          l.remove();
          layers.delete(path);
        }
      });
    };
    map.on('movestart', prune);
    return () => {
      map.off('movestart', prune);
    };
  }, [mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    const layers = radarLayersRef.current;
    const clearAll = () => {
      layers.forEach((l) => l.remove());
      layers.clear();
      radarKeepRef.current = new Set();
    };
    if (!map || !mapReady || layer !== 'precipitation' || !radar || radar.frames.length === 0) {
      clearAll();
      return;
    }
    const frames = radar.frames;
    const n = frames.length;
    const i = radarFrameIndex == null ? n - 1 : Math.max(0, Math.min(n - 1, radarFrameIndex));
    const current = frames[i];
    // Preload the next frame (fullscreen timeline only) so playback swaps without flicker.
    const nextPath = interactive && radarFrameIndex != null && n > 1 ? frames[(i + 1) % n].path : null;
    radarKeepRef.current = new Set(nextPath ? [current.path, nextPath] : [current.path]);
    // Frames that left the RainViewer index (expired) are gone for good.
    const live = new Set(frames.map((f) => f.path));
    layers.forEach((l, path) => {
      if (!live.has(path)) {
        l.remove();
        layers.delete(path);
      }
    });

    const make = (path: string) => {
      let tl = layers.get(path);
      if (!tl) {
        // 512px tiles (zoomOffset −1) = a quarter of the requests of 256px tiles.
        tl = L.tileLayer(`${radar.host}${path}/512/{z}/{x}/{y}/2/1_1.png`, {
          tileSize: 512,
          zoomOffset: -1,
          minZoom: MAP_MIN_ZOOM,
          maxNativeZoom: RADAR_MAX_NATIVE_MAP_ZOOM,
          maxZoom: MAP_MAX_ZOOM,
          opacity: 0,
          pane: 'radar',
          updateWhenIdle: true,
          updateWhenZooming: false,
          keepBuffer: 0,
          crossOrigin: true,
        });
        tl.on('tileerror', (ev) => {
          // Hide broken tile icons gracefully on rate-limit/transient frame failures.
          const img = (ev as L.TileErrorEvent).tile;
          if (img) img.style.visibility = 'hidden';
        });
        tl.on('tileload', (ev) => {
          const img = (ev as L.TileEvent).tile;
          if (img && img.style.visibility === 'hidden') img.style.visibility = '';
        });
        tl.addTo(map);
        layers.set(path, tl);
      }
      return tl;
    };

    let stale = false;
    let cur: L.TileLayer | null = null;
    let fallback: number | undefined;
    let defer: number | undefined;
    const show = () => {
      if (stale || !cur) return;
      cur.setOpacity(RADAR_OPACITY);
      layers.forEach((l, path) => {
        if (path !== current.path) l.setOpacity(0);
      });
      cbRef.current.onStatus?.('ready');
      cbRef.current.onRadarFrameShown?.(i);
    };
    const activate = () => {
      if (stale) return;
      cur = make(current.path);
      if (nextPath) make(nextPath);
      const loading = (cur as L.TileLayer & { isLoading?: () => boolean }).isLoading?.() ?? false;
      if (!loading) {
        show();
      } else {
        cur.once('load', show);
        fallback = window.setTimeout(show, 2000);
      }
    };
    if (layers.has(current.path) || radarFrameIndex == null) activate();
    else defer = window.setTimeout(activate, RADAR_SCRUB_DEFER_MS);
    return () => {
      stale = true;
      cur?.off('load', show);
      if (fallback) window.clearTimeout(fallback);
      if (defer) window.clearTimeout(defer);
    };
  }, [radar, radarFrameIndex, layer, mapReady, interactive]);

  useEffect(
    () => () => {
      radarLayersRef.current.forEach((l) => l.remove());
      radarLayersRef.current.clear();
    },
    [],
  );

  // --- wind / temperature grid ------------------------------------------------
  const windRef = useRef<WindCanvasLayer | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || layer === 'precipitation') return;
    const wind = new WindCanvasLayer({
      kind: layer,
      gridPoints: interactive ? 49 : 36,
      particleCount: interactive ? 600 : 260,
      hourly: interactive,
      pane: 'wind',
      animate,
      formatTemp: cbRef.current.formatTemp,
      onTimeline: (t) => cbRef.current.onWindTimeline?.(t),
      onStatus: (s) => cbRef.current.onStatus?.(s),
    });
    wind.setHourIndex(windHourIndex);
    wind.addTo(map);
    windRef.current = wind;
    map.attributionControl.addAttribution(OPEN_METEO_ATTR);
    return () => {
      wind.remove();
      windRef.current = null;
      map.attributionControl.removeAttribution(OPEN_METEO_ATTR);
    };
    // `animate`, hour index and formatter are synced separately below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, mapReady, interactive]);

  useEffect(() => {
    windRef.current?.setAnimate(animate);
  }, [animate, layer, mapReady]);

  useEffect(() => {
    windRef.current?.setHourIndex(windHourIndex);
  }, [windHourIndex, layer, mapReady]);

  useEffect(() => {
    windRef.current?.setFormatTemp(formatTemp);
  }, [formatTemp, layer, mapReady]);

  // --- markers ----------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !markers || markers.length === 0) return;
    const group = L.layerGroup();
    for (const m of markers) {
      const html = `<div class="wx-pin${m.primary ? ' primary' : ''}" role="button" tabindex="${
        interactive ? '0' : '-1'
      }"${interactive ? '' : ` aria-label="${escapeHtml(`${m.label} ${m.name}`)}"`}><div class="wx-pill">${escapeHtml(
        m.label,
      )}</div>${interactive ? `<div class="wx-pin-name">${escapeHtml(m.name)}</div>` : ''}</div>`;
      const marker = L.marker([m.lat, m.lon], {
        icon: L.divIcon({ className: 'wx-marker', html, iconSize: [0, 0] }),
        keyboard: false,
        interactive,
        zIndexOffset: m.primary ? 1000 : 0,
      });
      if (interactive) {
        marker.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          cbRef.current.onMarkerClick?.(m.id);
        });
        marker.on('add', () => {
          const pin = marker.getElement()?.querySelector('.wx-pin');
          if (!pin) return;
          pin.addEventListener('keydown', (ev) => {
            const ke = ev as KeyboardEvent;
            if (ke.key === 'Enter' || ke.key === ' ') {
              ke.preventDefault();
              ke.stopPropagation();
              cbRef.current.onMarkerClick?.(m.id);
            }
          });
        });
      }
      group.addLayer(marker);
    }
    group.addTo(map);
    return () => {
      group.remove();
    };
  }, [markers, mapReady, interactive]);

  // --- tap probe popover (React portal inside a Leaflet marker) -------------
  const [probeEl, setProbeEl] = useState<HTMLElement | null>(null);
  const probeLat = probe?.lat;
  const probeLon = probe?.lon;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || probeLat == null || probeLon == null) {
      setProbeEl(null);
      return;
    }
    const marker = L.marker([probeLat, probeLon], {
      icon: L.divIcon({ className: 'wx-probe-anchor', html: '', iconSize: [0, 0] }),
      keyboard: false,
      interactive: false,
      zIndexOffset: 3000,
    }).addTo(map);
    const el = marker.getElement() ?? null;
    if (el) {
      // Taps inside the popover must not reach the map (no new probe / zoom).
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
    }
    setProbeEl(el);
    return () => {
      marker.remove();
      setProbeEl(null);
    };
  }, [probeLat, probeLon, mapReady]);

  const ariaLabel =
    layer === 'wind' ? 'Wind map' : layer === 'temperature' ? 'Temperature map' : 'Precipitation radar map';

  return (
    <>
      <div
        ref={containerRef}
        // Keep this string stable: Leaflet adds its own classes to this node, and a React
        // className update would wipe them. `wx-wind` is toggled imperatively above.
        className={`wx-map${interactive ? ' wx-full' : ''}${className ? ` ${className}` : ''}`}
        aria-label={ariaLabel}
        role="region"
      />
      {probeEl && probe ? createPortal(probe.content, probeEl) : null}
    </>
  );
}
