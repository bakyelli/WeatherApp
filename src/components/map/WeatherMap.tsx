/**
 * Lazy-loaded Leaflet weather map (spec §8). Default export.
 *
 * - Precipitation: Esri Light Gray base + RainViewer radar + Light Gray labels on top.
 * - Wind: Esri Dark Gray base + animated WindCanvasLayer + dark labels pane above the wind.
 * - Optional Google Maps basemap (Map Tiles API session) only when a key exists AND the
 *   host opts in (`basemap="google"`); falls back to the default basemap on any error.
 *
 * Leaflet JS + CSS live only in this chunk, so they're never part of the initial bundle.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { WindCanvasLayer } from './WindCanvasLayer';

export type MapLayerKind = 'precipitation' | 'wind';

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
  /** 0 = current, 1..24 = +hours (fullscreen only). */
  windHourIndex?: number;
  onWindTimeline?: (timesMs: number[]) => void;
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
  'Wind &copy; <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>';
const GOOGLE_ATTR = 'Map data &copy; Google';

const ESRI = (style: string) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${style}/MapServer/tile/{z}/{y}/{x}`;
const BASE_TILE_OPTS = { maxNativeZoom: 16, maxZoom: 19, crossOrigin: true } as const;
const RADAR_OPACITY = 0.68;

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
      .filter((f) => f && typeof f.path === 'string' && typeof f.time === 'number')
      .map((f) => ({ time: f.time, path: f.path }));
    const idx: RadarIndex = {
      at: Date.now(),
      host: json.host || 'https://tilecache.rainviewer.com',
      frames,
    };
    radarCache = idx;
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
.wx-map .leaflet-control-attribution a { color: inherit; text-decoration: none; }
.wx-map.wx-full .leaflet-bottom { bottom: calc(var(--safe-bottom-pad, 12px) + 70px); }
.wx-map.wx-full .leaflet-control-attribution { border-radius: 6px; margin-right: 8px; }
.wx-map.wx-wind .leaflet-control-attribution { background: rgba(10,18,28,0.45); color: rgba(255,255,255,0.72); }
.wx-map .leaflet-control-attribution .leaflet-attribution-flag { display: none !important; }
.wx-map .wx-labels-dark img { filter: drop-shadow(0 1px 2px rgba(0,0,0,0.85)); }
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
`;
  document.head.appendChild(el);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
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
  windHourIndex = 0,
  onWindTimeline,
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

  // Latest callbacks without re-running effects.
  const cbRef = useRef({ onMarkerClick, onRadarFrames, onWindTimeline, onBasemapError, onStatus });
  cbRef.current = { onMarkerClick, onRadarFrames, onWindTimeline, onBasemapError, onStatus };

  // --- create / destroy map ------------------------------------------------
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensureStyles();
    const map = L.map(el, {
      center: [lat, lon],
      zoom,
      minZoom: 2,
      maxZoom: 12,
      zoomControl: false,
      attributionControl: true,
      dragging: interactive,
      touchZoom: interactive,
      doubleClickZoom: interactive,
      scrollWheelZoom: interactive,
      boxZoom: interactive,
      keyboard: interactive,
      inertia: interactive,
      zoomSnap: interactive ? 0.5 : 1,
      worldCopyJump: true,
      fadeAnimation: true,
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

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => map.invalidateSize({ pan: false }));
      ro.observe(el);
    }
    return () => {
      ro?.disconnect();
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
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (reduce) map.setView([la, lo], z ?? map.getZoom(), { animate: false });
        else map.flyTo([la, lo], z ?? map.getZoom(), { duration: 0.8 });
      },
      getZoom: () => mapRef.current?.getZoom() ?? zoom,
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
    el.classList.toggle('wx-wind', layer === 'wind');
  }, [layer, mapReady]);

  // --- basemap + labels -------------------------------------------------------
  const [googleFailed, setGoogleFailed] = useState(false);
  const useGoogle = basemap === 'google' && !!googleMapsApiKey && !googleFailed && interactive;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const isWind = layer === 'wind';
    const added: L.Layer[] = [];
    let cancelled = false;

    const addDefaultBase = () => {
      const base = L.tileLayer(ESRI(isWind ? 'World_Dark_Gray_Base' : 'World_Light_Gray_Base'), {
        ...BASE_TILE_OPTS,
        attribution: BASE_ATTR,
      });
      base.addTo(map);
      added.push(base);
    };

    // Labels always float above radar / wind.
    const labels = L.tileLayer(ESRI(isWind ? 'World_Dark_Gray_Reference' : 'World_Light_Gray_Reference'), {
      ...BASE_TILE_OPTS,
      attribution: useGoogle ? BASE_ATTR : undefined,
      pane: 'labels',
      className: isWind ? 'wx-labels-dark' : 'wx-labels-light',
    });

    if (useGoogle && googleMapsApiKey) {
      getGoogleSession(googleMapsApiKey, isWind)
        .then((session) => {
          if (cancelled) return;
          const g = L.tileLayer(
            `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(session)}&key=${encodeURIComponent(googleMapsApiKey)}`,
            { maxZoom: 19, attribution: GOOGLE_ATTR },
          );
          g.addTo(map);
          added.push(g);
          // Google light style keeps its own labels under the radar; wind uses Esri labels on top.
          if (isWind) {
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
  }, [layer, useGoogle, googleMapsApiKey, mapReady]);

  // --- radar frames -----------------------------------------------------------
  const [radar, setRadar] = useState<RadarIndex | null>(null);
  useEffect(() => {
    if (layer !== 'precipitation' || !mapReady) return;
    let cancelled = false;
    const load = () =>
      fetchRadarIndex()
        .then((idx) => {
          if (cancelled) return;
          setRadar((prev) =>
            prev && prev.at === idx.at ? prev : idx,
          );
          cbRef.current.onRadarFrames?.(idx.frames);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          console.warn('[map] RainViewer failed', err);
          cbRef.current.onStatus?.('error');
        });
    void load();
    const timer = window.setInterval(load, RADAR_TTL_MS);
    const map = mapRef.current;
    map?.attributionControl.addAttribution(RAINVIEWER_ATTR);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      map?.attributionControl.removeAttribution(RAINVIEWER_ATTR);
    };
  }, [layer, mapReady]);

  const radarLayersRef = useRef(new Map<string, L.TileLayer>());
  useEffect(() => {
    const map = mapRef.current;
    const layers = radarLayersRef.current;
    const clearAll = () => {
      layers.forEach((l) => l.remove());
      layers.clear();
    };
    if (!map || !mapReady || layer !== 'precipitation' || !radar || radar.frames.length === 0) {
      clearAll();
      return;
    }
    const frames = radar.frames;
    const n = frames.length;
    const i = radarFrameIndex == null ? n - 1 : Math.max(0, Math.min(n - 1, radarFrameIndex));
    const current = frames[i];
    // Preload next frame (fullscreen timeline only) so playback swaps without flicker.
    const keep = new Set<string>([current.path]);
    if (interactive && radarFrameIndex != null) keep.add(frames[(i + 1) % n].path);

    const ensure = (path: string) => {
      let tl = layers.get(path);
      if (!tl) {
        tl = L.tileLayer(`${radar.host}${path}/256/{z}/{x}/{y}/2/1_1.png`, {
          tileSize: 256,
          maxNativeZoom: 7,
          maxZoom: 12,
          opacity: 0,
          pane: 'radar',
          updateWhenIdle: true,
          updateWhenZooming: false,
          keepBuffer: 1,
          crossOrigin: true,
        });
        tl.addTo(map);
        layers.set(path, tl);
      }
      return tl;
    };

    let stale = false;
    const cur = ensure(current.path);
    keep.forEach((p) => {
      if (p !== current.path) ensure(p);
    });
    const show = () => {
      if (stale) return;
      cur.setOpacity(RADAR_OPACITY);
      layers.forEach((l, path) => {
        if (path === current.path) return;
        l.setOpacity(0);
        if (!keep.has(path)) {
          l.remove();
          layers.delete(path);
        }
      });
      cbRef.current.onStatus?.('ready');
    };
    const loading = (cur as L.TileLayer & { isLoading?: () => boolean }).isLoading?.() ?? false;
    let fallback: number | undefined;
    if (!loading) {
      // Already loaded (e.g. preloaded) or nothing in view.
      show();
    } else {
      cur.once('load', show);
      fallback = window.setTimeout(show, 1500);
    }
    return () => {
      stale = true;
      cur.off('load', show);
      if (fallback) window.clearTimeout(fallback);
    };
  }, [radar, radarFrameIndex, layer, mapReady, interactive]);

  useEffect(
    () => () => {
      radarLayersRef.current.forEach((l) => l.remove());
      radarLayersRef.current.clear();
    },
    [],
  );

  // --- wind -------------------------------------------------------------------
  const windRef = useRef<WindCanvasLayer | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || layer !== 'wind') return;
    const wind = new WindCanvasLayer({
      gridSize: interactive ? 8 : 7,
      particleCount: interactive ? 700 : 320,
      hourly: interactive,
      pane: 'wind',
      animate,
      onTimeline: (t) => cbRef.current.onWindTimeline?.(t),
      onStatus: (s) => cbRef.current.onStatus?.(s),
    });
    wind.addTo(map);
    windRef.current = wind;
    map.attributionControl.addAttribution(OPEN_METEO_ATTR);
    return () => {
      wind.remove();
      windRef.current = null;
      map.attributionControl.removeAttribution(OPEN_METEO_ATTR);
    };
    // `animate` is synced separately below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, mapReady, interactive]);

  useEffect(() => {
    windRef.current?.setAnimate(animate);
  }, [animate, layer, mapReady]);

  useEffect(() => {
    windRef.current?.setHourIndex(windHourIndex);
  }, [windHourIndex, layer, mapReady]);

  // --- markers ----------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !markers || markers.length === 0) return;
    const group = L.layerGroup();
    for (const m of markers) {
      const html = `<div class="wx-pin${m.primary ? ' primary' : ''}" role="button" aria-label="${escapeHtml(
        `${m.name} ${m.label}`,
      )}"><div class="wx-pill">${escapeHtml(m.label)}</div>${
        interactive ? `<div class="wx-pin-name">${escapeHtml(m.name)}</div>` : ''
      }</div>`;
      const marker = L.marker([m.lat, m.lon], {
        icon: L.divIcon({ className: 'wx-marker', html, iconSize: [0, 0] }),
        keyboard: false,
        interactive,
        zIndexOffset: m.primary ? 1000 : 0,
      });
      if (interactive) marker.on('click', () => cbRef.current.onMarkerClick?.(m.id));
      group.addLayer(marker);
    }
    group.addTo(map);
    return () => {
      group.remove();
    };
  }, [markers, mapReady, interactive]);

  return (
    <div
      ref={containerRef}
      // Keep this string stable: Leaflet adds its own classes to this node, and a React
      // className update would wipe them. `wx-wind` is toggled imperatively above.
      className={`wx-map${interactive ? ' wx-full' : ''}${className ? ` ${className}` : ''}`}
      aria-label={layer === 'wind' ? 'Wind map' : 'Precipitation radar map'}
      role="region"
    />
  );
}
