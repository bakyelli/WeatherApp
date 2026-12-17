/**
 * Animated wind / temperature grid overlay for Leaflet (spec §8.3).
 *
 * - Fetches ONE batched Open-Meteo GET per snapped grid (wind speed + direction +
 *   temperature, current and optionally +24h hourly). The grid's columns/rows follow
 *   the viewport aspect ratio (≈49 points preview / ≈64 fullscreen) and rows are
 *   evenly spaced in Web-Mercator y, so pixel resolution is uniform at any latitude.
 * - Grids are cached 30 min in memory (LRU) + sessionStorage. Fullscreen grids are
 *   padded around the view, and any fresh cached grid that already covers the view
 *   at a similar zoom is reused, so ordinary panning costs zero requests.
 * - `kind: 'wind'`: smooth bilinear heatmap (wind ramp, opacity 0.72) + ~320/700
 *   particle streamlines with fading trails (static arrows under reduced motion).
 * - `kind: 'temperature'`: heatmap on the absolute temperature ramp + sparse value
 *   labels (formatted by the host in the user's unit). No animation loop at all.
 * - Pauses when the tab is hidden and when the host says it is off-screen.
 *
 * Only *types* are imported from leaflet so this module (and its exported
 * color ramps) can be imported without pulling the Leaflet runtime.
 */
import type { Map as LeafletMap, LeafletEvent } from 'leaflet';
import { TEMP_STOPS, rampColor } from '../../utils/forecastCharts';

// ---------------------------------------------------------------------------
// Color ramps (IMG_0094): calm blue → cyan → teal → green → yellow → orange → magenta
// ---------------------------------------------------------------------------
export const WIND_MAP_STOPS: ReadonlyArray<readonly [number, string]> = [
  [0, '#2374AB'],
  [16, '#22BAD1'],
  [24, '#1EC4B8'],
  [34, '#00BB82'],
  [50, '#F5B727'],
  [70, '#F26B2E'],
  [100, '#E03B6A'],
];

/** CSS gradient for a legend bar spanning 0 … `maxKmh` km/h. */
export function windLegendGradient(maxKmh = 70): string {
  const parts = WIND_MAP_STOPS.filter(([k]) => k <= maxKmh).map(
    ([k, c]) => `${c} ${((k / maxKmh) * 100).toFixed(1)}%`,
  );
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

/** Temperature legend range (°C) — the ends of the absolute ramp. */
export const TEMP_LEGEND_MIN_C = TEMP_STOPS[0][0];
export const TEMP_LEGEND_MAX_C = TEMP_STOPS[TEMP_STOPS.length - 1][0];

/** CSS gradient for the temperature legend (absolute ramp, −20 … 38 °C). */
export function tempLegendGradient(): string {
  const span = TEMP_LEGEND_MAX_C - TEMP_LEGEND_MIN_C;
  const parts = TEMP_STOPS.map(([c, hex]) => `${hex} ${(((c - TEMP_LEGEND_MIN_C) / span) * 100).toFixed(1)}%`);
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

interface Lut {
  min: number;
  steps: number; // per unit
  data: Uint8ClampedArray;
  size: number;
}

function buildLut(min: number, max: number, steps: number, color: (v: number) => [number, number, number]): Lut {
  const size = Math.round((max - min) * steps) + 1;
  const data = new Uint8ClampedArray(size * 3);
  for (let i = 0; i < size; i++) {
    const [r, g, b] = color(min + i / steps);
    data[i * 3] = r;
    data[i * 3 + 1] = g;
    data[i * 3 + 2] = b;
  }
  return { min, steps, data, size };
}

const WIND_LUT = buildLut(0, 120, 2, (kmh) => {
  const stops = WIND_MAP_STOPS;
  let j = 0;
  while (j < stops.length - 2 && kmh > stops[j + 1][0]) j++;
  const a = hexToRgb(stops[j][1]);
  const b = hexToRgb(stops[j + 1][1]);
  const t = Math.max(0, Math.min(1, (kmh - stops[j][0]) / (stops[j + 1][0] - stops[j][0])));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
});

const TEMP_LUT = buildLut(-45, 50, 2, (c) => hexToRgb(rampColor(TEMP_STOPS, c)));

function lutIndex(lut: Lut, v: number): number {
  const i = Math.round((v - lut.min) * lut.steps);
  return (i < 0 ? 0 : i >= lut.size ? lut.size - 1 : i) * 3;
}

// ---------------------------------------------------------------------------
// Geometry helpers (pure, unit-tested)
// ---------------------------------------------------------------------------
const MAX_LAT = 85;
const DEG = Math.PI / 180;

/** Web-Mercator y (radians-ish, monotonic in latitude). */
export function mercY(lat: number): number {
  const l = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * DEG;
  return Math.log(Math.tan(Math.PI / 4 + l / 2));
}

export function latFromMercY(y: number): number {
  return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / DEG;
}

/**
 * Meteorological direction ("blowing FROM", degrees clockwise from north) → the
 * screen-space vector the air moves TOWARD: `u` east-positive, `v` north-positive.
 * E.g. 270° (westerly) → u = +speed (flows east); 0° (northerly) → v = −speed (flows south).
 */
export function windVector(speed: number, dirFromDeg: number): [number, number] {
  const rad = ((dirFromDeg + 180) * Math.PI) / 180;
  return [speed * Math.sin(rad), speed * Math.cos(rad)];
}

// ---------------------------------------------------------------------------
// Grid fetching + caching
// ---------------------------------------------------------------------------
export interface WindGrid {
  key: string;
  fetchedAt: number;
  /** Map zoom the grid was requested at (resolution check for reuse). */
  zoom: number;
  rows: number;
  cols: number;
  /** south → north, evenly spaced in Mercator y */
  lats: number[];
  /** west → east (may exceed ±180 when the view crosses the antimeridian) */
  lons: number[];
  /** epoch ms per time step; index 0 = current conditions, then hourly (+1h … +24h). */
  timesMs: number[];
  /** [timeIndex][row * cols + col] km/h */
  speed: number[][];
  /** [timeIndex][row * cols + col] meteorological degrees ("from") */
  dir: number[][];
  /** [timeIndex][row * cols + col] °C */
  temp: number[][];
}

const GRID_TTL_MS = 30 * 60 * 1000;
const SESSION_PREFIX = 'weather_wind_grid_v2:';
const MEMORY_MAX = 16;
const memoryGrids = new Map<string, WindGrid>();
const inflightGrids = new Map<string, Promise<WindGrid>>();

export function snapStep(zoom: number): number {
  if (zoom >= 7) return 0.5;
  if (zoom >= 5) return 1;
  return 2;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

export interface GridRequest {
  south: number;
  west: number;
  north: number;
  east: number;
  zoom: number;
  /** Point budget (≈ rows × cols), e.g. 49 preview / 64 fullscreen. */
  points: number;
  /** Viewport pixel aspect ratio (width / height); shapes rows vs cols. */
  aspect: number;
  hourly: boolean;
  /** Extra margin around the view as a fraction of its span per side (0 = none). */
  pad?: number;
}

export interface GridSpec {
  key: string;
  rows: number;
  cols: number;
  lats: number[];
  lons: number[];
}

export function gridSpec(req: GridRequest): GridSpec {
  const step = snapStep(req.zoom);
  const pad = Math.max(0, req.pad ?? 0);
  // Pad in Mercator y so the margin is visually even.
  const yS = mercY(req.south);
  const yN = mercY(req.north);
  const yPad = (yN - yS) * pad;
  const south = latFromMercY(yS - yPad);
  const north = latFromMercY(yN + yPad);
  const lonPad = (req.east - req.west) * pad;
  let s = Math.floor(south / step) * step;
  let n = Math.ceil(north / step) * step;
  s = Math.max(-MAX_LAT, s);
  n = Math.min(MAX_LAT, n);
  if (n - s < step) n = Math.min(MAX_LAT, s + step);
  if (n - s < step) s = n - step;
  let w = Math.floor((req.west - lonPad) / step) * step;
  let e = Math.ceil((req.east + lonPad) / step) * step;
  if (e - w < step) e = w + step;
  // Clamp longitudinal span to 360° (full globe wraps seamlessly — no point fetching >360°).
  if (e - w >= 360) {
    w = -180;
    e = 180;
  } else {
    // Normalize unwrapped range so the center sits in (-180, 180] — prevents duplicate
    // cache entries and ensures reuse across Leaflet's worldCopyJump ±360° shifts.
    // Note: use Math.round so e.g. [170, 195] (mid 182.5) maps to [-190, -165] or stays monotonic.
    const shift = Math.round(((w + e) / 2) / 360) * 360;
    w -= shift;
    e -= shift;
  }
  const aspect = Number.isFinite(req.aspect) && req.aspect > 0 ? req.aspect : 1;
  const cols = Math.max(3, Math.min(14, Math.round(Math.sqrt(req.points * aspect))));
  const rows = Math.max(3, Math.min(14, Math.round(req.points / cols)));
  const ys = mercY(s);
  const yn = mercY(n);
  const lats: number[] = [];
  const lons: number[] = [];
  for (let i = 0; i < rows; i++) {
    lats.push(i === 0 ? s : i === rows - 1 ? n : round3(latFromMercY(ys + ((yn - ys) * i) / (rows - 1))));
  }
  for (let i = 0; i < cols; i++) lons.push(round3(w + ((e - w) * i) / (cols - 1)));
  const key = `${rows}x${cols}:${req.hourly ? 'h' : 'c'}:${s}:${w}:${n}:${e}`;
  return { key, rows, cols, lats, lons };
}


export interface ViewBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Whether `grid` covers the view at a comparable resolution (zoom within ±1). */
export function gridCovers(grid: WindGrid, b: ViewBounds, zoom: number): boolean {
  const eps = 1e-6;
  const south = Math.max(-MAX_LAT, b.south);
  const north = Math.min(MAX_LAT, b.north);
  // A full-globe grid ([-180, 180]) covers every longitude automatically via wrapping.
  const fullGlobe = grid.lons[grid.cols - 1] - grid.lons[0] >= 359;
  const gridMid = (grid.lons[0] + grid.lons[grid.cols - 1]) / 2;
  const viewMid = (b.west + b.east) / 2;
  const shift = Math.round((gridMid - viewMid) / 360) * 360;
  return (
    Math.abs(zoom - grid.zoom) <= 1 &&
    grid.lats[0] <= south + eps &&
    grid.lats[grid.rows - 1] >= north - eps &&
    (fullGlobe || (grid.lons[0] <= b.west + shift + eps && grid.lons[grid.cols - 1] >= b.east + shift - eps))
  );
}

function remember(grid: WindGrid) {
  memoryGrids.delete(grid.key);
  memoryGrids.set(grid.key, grid);
  while (memoryGrids.size > MEMORY_MAX) {
    const oldest = memoryGrids.keys().next().value;
    if (oldest === undefined) break;
    memoryGrids.delete(oldest);
  }
}

function readSession(key: string): WindGrid | null {
  try {
    const raw = sessionStorage.getItem(SESSION_PREFIX + key);
    if (!raw) return null;
    const g = JSON.parse(raw) as WindGrid;
    return g && Array.isArray(g.speed) && Array.isArray(g.temp) ? g : null;
  } catch {
    return null;
  }
}

function pruneSession(all: boolean) {
  try {
    const now = Date.now();
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (!k || !k.startsWith('weather_wind_grid_')) continue;
      if (all || !k.startsWith(SESSION_PREFIX)) {
        sessionStorage.removeItem(k);
        continue;
      }
      const raw = sessionStorage.getItem(k);
      const at = raw ? Number(/"fetchedAt":(\d+)/.exec(raw)?.[1] ?? 0) : 0;
      if (now - at > GRID_TTL_MS) sessionStorage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

function writeSession(grid: WindGrid) {
  pruneSession(false);
  try {
    sessionStorage.setItem(SESSION_PREFIX + grid.key, JSON.stringify(grid));
  } catch {
    // Quota exceeded: drop all grids and try once more.
    pruneSession(true);
    try {
      sessionStorage.setItem(SESSION_PREFIX + grid.key, JSON.stringify(grid));
    } catch {
      /* ignore */
    }
  }
}

interface OmPoint {
  current?: {
    time: number;
    wind_speed_10m: number | null;
    wind_direction_10m: number | null;
    temperature_2m: number | null;
  };
  hourly?: {
    time: number[];
    wind_speed_10m: Array<number | null>;
    wind_direction_10m: Array<number | null>;
    temperature_2m: Array<number | null>;
  };
}

/** Returns a fresh cached grid synchronously: exact key first, then any covering grid. */
export function peekWindGrid(req: GridRequest): WindGrid | null {
  const { key } = gridSpec(req);
  const now = Date.now();
  const mem = memoryGrids.get(key);
  if (mem && now - mem.fetchedAt < GRID_TTL_MS) return mem;
  const ses = readSession(key);
  if (ses && now - ses.fetchedAt < GRID_TTL_MS) {
    remember(ses);
    return ses;
  }
  let best: WindGrid | null = null;
  for (const g of memoryGrids.values()) {
    if (now - g.fetchedAt >= GRID_TTL_MS) continue;
    if (req.hourly && g.timesMs.length < 2) continue;
    if (!gridCovers(g, req, req.zoom)) continue;
    if (!best || g.fetchedAt > best.fetchedAt) best = g;
  }
  return best;
}

/** Parses an Open-Meteo multi-location response into a grid (exported for tests). */
export function parseGrid(json: OmPoint | OmPoint[], spec: GridSpec, zoom: number, nowMs = Date.now()): WindGrid {
  const pts: OmPoint[] = Array.isArray(json) ? json : [json];
  if (pts.length !== spec.rows * spec.cols) throw new Error('Wind grid size mismatch');
  const rawCur = pts[0].current?.time;
  const curTime = typeof rawCur === 'number' && Number.isFinite(rawCur) ? rawCur : Math.floor(nowMs / 1000);
  const timesMs: number[] = [curTime * 1000];
  const hourIdx: number[] = [];
  const hTimes = pts[0].hourly?.time ?? [];
  for (let i = 0; i < hTimes.length && hourIdx.length < 24; i++) {
    const ht = hTimes[i];
    if (typeof ht === 'number' && Number.isFinite(ht) && ht > curTime) {
      hourIdx.push(i);
      timesMs.push(ht * 1000);
    }
  }
  const mk = () => timesMs.map(() => new Array<number>(pts.length).fill(0));
  const speed = mk();
  const dir = mk();
  const temp = mk();
  const num = (v: number | null | undefined, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
  pts.forEach((pt, idx) => {
    speed[0][idx] = num(pt.current?.wind_speed_10m, 0);
    dir[0][idx] = num(pt.current?.wind_direction_10m, 0);
    temp[0][idx] = num(pt.current?.temperature_2m, NaN);
    hourIdx.forEach((hi, t) => {
      speed[t + 1][idx] = num(pt.hourly?.wind_speed_10m?.[hi], speed[0][idx]);
      dir[t + 1][idx] = num(pt.hourly?.wind_direction_10m?.[hi], dir[0][idx]);
      temp[t + 1][idx] = num(pt.hourly?.temperature_2m?.[hi], temp[0][idx]);
    });
  });
  // Fill missing temperatures (sea-ice / model holes) with the mean so the heatmap has no holes.
  for (const layer of temp) {
    let sum = 0;
    let cnt = 0;
    for (const v of layer) if (Number.isFinite(v)) (sum += v), cnt++;
    const mean = cnt ? sum / cnt : 0;
    for (let i = 0; i < layer.length; i++) if (!Number.isFinite(layer[i])) layer[i] = mean;
  }
  // Ensure col cols-1 equals col 0 on a full-globe grid ([-180, 180]) so there is never
  // a seam at ±180° even if Open-Meteo returns slightly different nearest-cell values.
  if (spec.lons[spec.cols - 1] - spec.lons[0] >= 359) {
    const cols = spec.cols;
    for (let t = 0; t < timesMs.length; t++) {
      for (let r = 0; r < spec.rows; r++) {
        const a = r * cols;
        const b = a + cols - 1;
        speed[t][b] = speed[t][a];
        dir[t][b] = dir[t][a];
        temp[t][b] = temp[t][a];
      }
    }
  }
  return {
    key: spec.key,
    fetchedAt: nowMs,
    zoom,
    rows: spec.rows,
    cols: spec.cols,
    lats: spec.lats,
    lons: spec.lons,
    timesMs,
    speed,
    dir,
    temp,
  };
}

export function gridUrl(spec: GridSpec, hourly: boolean): string {
  const latParam: string[] = [];
  const lonParam: string[] = [];
  for (let r = 0; r < spec.rows; r++) {
    for (let c = 0; c < spec.cols; c++) {
      latParam.push(String(spec.lats[r]));
      lonParam.push(String(round3(wrapLon(spec.lons[c]))));
    }
  }
  const vars = 'wind_speed_10m,wind_direction_10m,temperature_2m';
  const params = new URLSearchParams({
    latitude: latParam.join(','),
    longitude: lonParam.join(','),
    current: vars,
    wind_speed_unit: 'kmh',
    timeformat: 'unixtime',
  });
  if (hourly) {
    params.set('hourly', vars);
    params.set('forecast_hours', '26');
  }
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

export async function fetchWindGrid(req: GridRequest, signal?: AbortSignal): Promise<WindGrid> {
  const cached = peekWindGrid(req);
  if (cached) return cached;
  const spec = gridSpec(req);
  const existing = inflightGrids.get(spec.key);
  if (existing) return existing;
  const url = gridUrl(spec, req.hourly);
  const p = (async () => {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Wind grid HTTP ${res.status}`);
    const grid = parseGrid((await res.json()) as OmPoint | OmPoint[], spec, req.zoom);
    remember(grid);
    writeSession(grid);
    return grid;
  })();
  inflightGrids.set(spec.key, p);
  try {
    return await p;
  } finally {
    inflightGrids.delete(spec.key);
  }
}

/** Test helper. */
export function __clearGridCache(): void {
  memoryGrids.clear();
  inflightGrids.clear();
}

// ---------------------------------------------------------------------------
// Layer
// ---------------------------------------------------------------------------
export type GridLayerKind = 'wind' | 'temperature';

export interface WindLayerOptions {
  kind?: GridLayerKind;
  /** ≈ point budget: 49 (preview) or 64 (fullscreen). */
  gridPoints: number;
  /** ~320 (preview) / ~700 (fullscreen) for a phone-sized view; scaled by area. */
  particleCount: number;
  /** Fetch hourly +24h for the timeline (fullscreen). Also pads the grid for panning. */
  hourly: boolean;
  /** Leaflet pane name to mount into (created by the host). */
  pane: string;
  /** Start animating immediately (host can toggle with setAnimate). */
  animate?: boolean;
  /** Temperature label formatter (°C in → display string). */
  formatTemp?: (c: number) => string;
  onTimeline?: (timesMs: number[]) => void;
  onStatus?: (status: 'loading' | 'ready' | 'error') => void;
}

interface Field {
  w: number; // low-res width
  h: number; // low-res height
  u: Float32Array;
  v: Float32Array;
  s: Float32Array;
}

const CELL = 4; // low-res heatmap/field cell size in CSS px
const FETCH_DEBOUNCE_MS = 450;
const SPEED_PX_PER_KMH_SEC = 0.065 * 60; // px per second per km/h (identical at 30/60/120 Hz)
const FRAME_INTERVAL_MS = 32; // ~30 fps cap to save battery on 60/120 Hz displays
const TRAIL_FADE_60 = 0.92; // per-60Hz-frame alpha retention
const PHONE_AREA = 428 * 926;

export class WindCanvasLayer {
  private opts: WindLayerOptions;
  private kind: GridLayerKind;
  private map: LeafletMap | null = null;
  private root: HTMLDivElement;
  private heat: HTMLCanvasElement;
  private trail: HTMLCanvasElement;
  private lowres: HTMLCanvasElement;
  private heatCtx: CanvasRenderingContext2D | null = null;
  private trailCtx: CanvasRenderingContext2D | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private grid: WindGrid | null = null;
  private hourIndex = 0;
  private field: Field | null = null;
  private particles = new Float32Array(0); // x, y, age, maxAge
  private raf = 0;
  private lastFrameMs = 0;
  private hostAnimate: boolean;
  private moving = false;
  private fetchTimer: ReturnType<typeof setTimeout> | null = null;
  private abort: AbortController | null = null;
  private reducedMql: MediaQueryList | null = null;
  private destroyed = false;

  constructor(opts: WindLayerOptions) {
    this.opts = opts;
    this.kind = opts.kind ?? 'wind';
    this.hostAnimate = opts.animate ?? true;
    this.root = document.createElement('div');
    this.root.className = 'wx-wind-layer';
    this.root.style.cssText =
      'position:absolute;left:0;top:0;pointer-events:none;will-change:transform;transition:opacity 180ms ease;';
    this.heat = document.createElement('canvas');
    this.heat.style.cssText = `position:absolute;left:0;top:0;opacity:${this.kind === 'temperature' ? 0.66 : 0.72};`;
    this.trail = document.createElement('canvas');
    this.trail.style.cssText = 'position:absolute;left:0;top:0;';
    this.lowres = document.createElement('canvas');
    this.root.appendChild(this.heat);
    this.root.appendChild(this.trail);
  }

  addTo(map: LeafletMap): this {
    this.map = map;
    const pane = map.getPane(this.opts.pane) ?? map.getPanes().overlayPane;
    pane.appendChild(this.root);
    map.on('movestart', this.onMoveStart);
    map.on('moveend', this.onMoveEnd);
    map.on('zoomstart', this.onZoomStart);
    map.on('zoomend', this.onZoomEnd);
    map.on('resize', this.onMoveEnd);
    document.addEventListener('visibilitychange', this.onVisibility);
    if (typeof window !== 'undefined' && window.matchMedia) {
      this.reducedMql = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (this.reducedMql.addEventListener) this.reducedMql.addEventListener('change', this.onReducedChange);
      else this.reducedMql.addListener?.(this.onReducedChange);
    }
    this.reset();
    this.scheduleFetch(0);
    return this;
  }

  remove(): void {
    this.destroyed = true;
    this.stop();
    if (this.fetchTimer) clearTimeout(this.fetchTimer);
    this.abort?.abort();
    const map = this.map;
    if (map) {
      map.off('movestart', this.onMoveStart);
      map.off('moveend', this.onMoveEnd);
      map.off('zoomstart', this.onZoomStart);
      map.off('zoomend', this.onZoomEnd);
      map.off('resize', this.onMoveEnd);
    }
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.reducedMql) {
      if (this.reducedMql.removeEventListener) this.reducedMql.removeEventListener('change', this.onReducedChange);
      else this.reducedMql.removeListener?.(this.onReducedChange);
    }
    this.root.remove();
    this.map = null;
    this.field = null;
    this.grid = null;
    this.heatCtx = null;
    this.trailCtx = null;
  }

  setAnimate(on: boolean): void {
    this.hostAnimate = on;
    this.syncLoop();
  }

  setFormatTemp(fmt: ((c: number) => string) | undefined): void {
    this.opts.formatTemp = fmt;
    if (this.kind === 'temperature') this.drawStatic();
  }

  setHourIndex(i: number): void {
    const max = this.grid ? this.grid.timesMs.length - 1 : 0;
    const next = Math.max(0, Math.min(i, Math.max(0, max)));
    if (next === this.hourIndex && this.field) return;
    this.hourIndex = next;
    if (this.grid) {
      this.buildField();
      this.drawHeat();
      this.drawStatic();
    }
  }

  /** Interpolated values at a container point (used by tests / debugging). */
  sampleAt(x: number, y: number): { u: number; v: number; s: number } | null {
    if (!this.field) return null;
    const [u, v, s] = this.sample(x, y);
    return { u, v, s };
  }

  // --- events -------------------------------------------------------------
  private onMoveStart = () => {
    this.moving = true;
    if (this.kind === 'wind') this.clearTrail();
    this.stop();
  };

  private onZoomStart = (_e?: LeafletEvent) => {
    this.root.style.opacity = '0';
  };

  private onZoomEnd = () => {
    this.root.style.opacity = '1';
  };

  private onMoveEnd = () => {
    this.moving = false;
    this.reset();
    this.root.style.opacity = '1';
    this.syncLoop();
    this.scheduleFetch(FETCH_DEBOUNCE_MS);
  };

  private onVisibility = () => this.syncLoop();
  private onReducedChange = () => {
    this.reset();
    this.syncLoop();
  };

  private reducedMotion(): boolean {
    return !!this.reducedMql?.matches;
  }

  // --- data ---------------------------------------------------------------
  private currentRequest(): GridRequest | null {
    const map = this.map;
    if (!map) return null;
    const b = map.getBounds();
    const size = map.getSize();
    return {
      south: b.getSouth(),
      north: b.getNorth(),
      west: b.getWest(),
      east: b.getEast(),
      zoom: map.getZoom(),
      points: this.opts.gridPoints,
      aspect: size.y > 0 ? size.x / size.y : 1,
      hourly: this.opts.hourly,
      pad: this.opts.hourly ? 0.25 : 0,
    };
  }

  private scheduleFetch(delay: number) {
    if (this.fetchTimer) clearTimeout(this.fetchTimer);
    this.fetchTimer = setTimeout(() => {
      this.fetchTimer = null;
      void this.load();
    }, delay);
  }

  private async load() {
    const req = this.currentRequest();
    if (!req || this.destroyed) return;
    // Also check if the grid is wide enough to avoid seam clamping at low zoom when world-wrapping.
    if (this.grid && Date.now() - this.grid.fetchedAt < GRID_TTL_MS && gridCovers(this.grid, req, req.zoom)) return;
    const cached = peekWindGrid(req);
    if (cached) {
      if (cached !== this.grid) this.applyGrid(cached);
      return;
    }
    this.abort?.abort();
    const ctrl = new AbortController();
    this.abort = ctrl;
    this.opts.onStatus?.('loading');
    try {
      const grid = await fetchWindGrid(req, ctrl.signal);
      if (this.destroyed || ctrl.signal.aborted) return;
      this.applyGrid(grid);
    } catch (err) {
      if (this.destroyed || ctrl.signal.aborted) return;
      console.warn('[wind] grid fetch failed', err);
      // Keep showing the previous grid if there is one.
      this.opts.onStatus?.(this.grid ? 'ready' : 'error');
    }
  }

  private applyGrid(grid: WindGrid) {
    const prevTimes = this.grid?.timesMs;
    this.grid = grid;
    this.hourIndex = Math.min(this.hourIndex, grid.timesMs.length - 1);
    this.buildField();
    this.drawHeat();
    this.clearTrail();
    this.drawStatic();
    this.opts.onStatus?.('ready');
    if (!prevTimes || prevTimes.length !== grid.timesMs.length || prevTimes[0] !== grid.timesMs[0]) {
      this.opts.onTimeline?.(grid.timesMs.slice());
    }
    this.syncLoop();
  }

  // --- geometry -----------------------------------------------------------
  private reset() {
    const map = this.map;
    if (!map) return;
    const size = map.getSize();
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    this.root.style.transform = `translate3d(${topLeft.x}px, ${topLeft.y}px, 0)`;
    const w = Math.max(1, Math.round(size.x));
    const h = Math.max(1, Math.round(size.y));
    const isAnimatedWind = this.kind === 'wind' && !this.reducedMotion();
    const dpr = isAnimatedWind ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const sizeChanged = w !== this.width || h !== this.height;
    if (sizeChanged || dpr !== this.dpr) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.heat.width = w;
      this.heat.height = h;
      this.heat.style.width = `${w}px`;
      this.heat.style.height = `${h}px`;
      this.trail.width = Math.round(w * dpr);
      this.trail.height = Math.round(h * dpr);
      this.trail.style.width = `${w}px`;
      this.trail.style.height = `${h}px`;
      if (sizeChanged || (this.kind === 'wind' && this.particles.length === 0)) {
        const scale = Math.max(0.5, Math.min(2.2, (w * h) / PHONE_AREA));
        const count = this.kind === 'wind' ? Math.round(this.opts.particleCount * scale) : 0;
        this.particles = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) this.spawn(i, true);
      }
    }
    this.heatCtx = this.heat.getContext('2d');
    this.trailCtx = this.trail.getContext('2d');
    if (this.grid) {
      this.buildField();
      this.drawHeat();
    }
    this.clearTrail();
    this.drawStatic();
  }

  /** Bilinear interpolation of the coarse grid onto the low-res pixel field. */
  private buildField() {
    const map = this.map;
    const grid = this.grid;
    if (!map || !grid) return;
    const w = Math.max(1, Math.ceil(this.width / CELL));
    const h = Math.max(1, Math.ceil(this.height / CELL));
    const t = this.hourIndex;
    const isWind = this.kind === 'wind';
    const val = isWind ? (grid.speed[t] ?? grid.speed[0]) : (grid.temp[t] ?? grid.temp[0]);
    const n = grid.rows * grid.cols;
    const pu = new Float32Array(n);
    const pv = new Float32Array(n);
    if (isWind) {
      const dir = grid.dir[t] ?? grid.dir[0];
      for (let i = 0; i < n; i++) {
        const [a, b] = windVector(val[i], dir[i]);
        pu[i] = a;
        pv[i] = b;
      }
    }
    // Mercator: longitude depends only on x, latitude only on y. Rows are evenly
    // spaced in Mercator y, so interpolate rows in y-space (uniform at any latitude).
    const lon0 = grid.lons[0];
    const lonSpan = grid.lons[grid.cols - 1] - lon0 || 1;
    const rowY = grid.lats.map(mercY);
    const gx = new Float32Array(w);
    const gy = new Float32Array(h);
    // When the grid wraps the entire globe (or nearly so), copy col 0 to col N-1 so
    // longitude clamping never creates a vertical seam; wait — gridSpec covers >= 360°
    // naturally when zoomed out since `lons` runs west → east across wrapped longitudes.
    const fullGlobe = lonSpan >= 359;
    const gridMid = (lon0 + grid.lons[grid.cols - 1]) / 2;
    const viewMid = (map.containerPointToLatLng([0, 0]).lng + map.containerPointToLatLng([this.width, 0]).lng) / 2;
    const lngShift = Math.round((gridMid - viewMid) / 360) * 360;
    for (let x = 0; x < w; x++) {
      const lng = map.containerPointToLatLng([x * CELL + CELL / 2, 0]).lng + lngShift;
      if (fullGlobe) {
        const u0 = ((((lng - lon0) % 360) + 360) % 360) / 360;
        gx[x] = u0 * (grid.cols - 1);
      } else {
        gx[x] = Math.max(0, Math.min(grid.cols - 1, ((lng - lon0) / lonSpan) * (grid.cols - 1)));
      }
    }
    for (let y = 0; y < h; y++) {
      const my = mercY(map.containerPointToLatLng([0, y * CELL + CELL / 2]).lat);
      let r = 0;
      while (r < grid.rows - 2 && my > rowY[r + 1]) r++;
      const span = rowY[r + 1] - rowY[r] || 1;
      gy[y] = Math.max(0, Math.min(grid.rows - 1, r + (my - rowY[r]) / span));
    }
    const u = new Float32Array(isWind ? w * h : 0);
    const v = new Float32Array(isWind ? w * h : 0);
    const s = new Float32Array(w * h);
    const cols = grid.cols;
    for (let y = 0; y < h; y++) {
      const fy = gy[y];
      const r0 = Math.min(grid.rows - 2, Math.floor(fy));
      const ty = fy - r0;
      for (let x = 0; x < w; x++) {
        const fx = gx[x];
        const c0 = Math.min(cols - 2, Math.floor(fx));
        const tx = fx - c0;
        const i00 = r0 * cols + c0;
        const i01 = i00 + 1;
        const i10 = i00 + cols;
        const i11 = i10 + 1;
        const w00 = (1 - tx) * (1 - ty);
        const w01 = tx * (1 - ty);
        const w10 = (1 - tx) * ty;
        const w11 = tx * ty;
        const k = y * w + x;
        if (isWind) {
          u[k] = pu[i00] * w00 + pu[i01] * w01 + pu[i10] * w10 + pu[i11] * w11;
          v[k] = pv[i00] * w00 + pv[i01] * w01 + pv[i10] * w10 + pv[i11] * w11;
        }
        s[k] = val[i00] * w00 + val[i01] * w01 + val[i10] * w10 + val[i11] * w11;
      }
    }
    this.field = { w, h, u, v, s };
  }

  private drawHeat() {
    const f = this.field;
    const ctx = this.heatCtx ?? (this.heatCtx = this.heat.getContext('2d'));
    if (!ctx) return;
    ctx.clearRect(0, 0, this.heat.width, this.heat.height);
    if (!f) return;
    this.lowres.width = f.w;
    this.lowres.height = f.h;
    const lctx = this.lowres.getContext('2d');
    if (!lctx) return;
    const img = lctx.createImageData(f.w, f.h);
    const data = img.data;
    const lut = this.kind === 'wind' ? WIND_LUT : TEMP_LUT;
    for (let i = 0; i < f.s.length; i++) {
      const li = lutIndex(lut, f.s[i]);
      const o = i * 4;
      data[o] = lut.data[li];
      data[o + 1] = lut.data[li + 1];
      data[o + 2] = lut.data[li + 2];
      data[o + 3] = 255;
    }
    lctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const dw = f.w * CELL;
    const dh = f.h * CELL;
    ctx.drawImage(this.lowres, 0, 0, dw, dh);
    // Soften bilinear grid creases with a blurred pass on top (no-op where
    // canvas filters are unsupported; the sharp base keeps edges opaque).
    if ('filter' in ctx) {
      ctx.filter = 'blur(14px)';
      ctx.drawImage(this.lowres, 0, 0, dw, dh);
      ctx.filter = 'none';
    }
  }

  // --- particles ----------------------------------------------------------
  private sampleU = 0;
  private sampleV = 0;
  private sampleS = 0;

  private sampleInto(x: number, y: number): void {
    const f = this.field;
    if (!f) {
      this.sampleU = 0;
      this.sampleV = 0;
      this.sampleS = 0;
      return;
    }
    const fx = Math.max(0, Math.min(f.w - 1.001, x / CELL - 0.5));
    const fy = Math.max(0, Math.min(f.h - 1.001, y / CELL - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(f.w - 1, x0 + 1);
    const y1 = Math.min(f.h - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = y0 * f.w + x0;
    const b = y0 * f.w + x1;
    const c = y1 * f.w + x0;
    const d = y1 * f.w + x1;
    const wa = (1 - tx) * (1 - ty);
    const wb = tx * (1 - ty);
    const wc = (1 - tx) * ty;
    const wd = tx * ty;
    this.sampleS = f.s[a] * wa + f.s[b] * wb + f.s[c] * wc + f.s[d] * wd;
    if (f.u.length === 0) {
      this.sampleU = 0;
      this.sampleV = 0;
    } else {
      this.sampleU = f.u[a] * wa + f.u[b] * wb + f.u[c] * wc + f.u[d] * wd;
      this.sampleV = f.v[a] * wa + f.v[b] * wb + f.v[c] * wc + f.v[d] * wd;
    }
  }

  private sample(x: number, y: number): [number, number, number] {
    this.sampleInto(x, y);
    return [this.sampleU, this.sampleV, this.sampleS];
  }

  private spawn(i: number, randomAge = false) {
    const o = i * 4;
    this.particles[o] = Math.random() * this.width;
    this.particles[o + 1] = Math.random() * this.height;
    const maxAge = 45 + Math.random() * 45;
    this.particles[o + 2] = randomAge ? Math.random() * maxAge : 0;
    this.particles[o + 3] = maxAge;
  }

  private clearTrail() {
    const ctx = this.trailCtx ?? (this.trailCtx = this.trail.getContext('2d'));
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.trail.width, this.trail.height);
  }

  private step = (now: number) => {
    this.raf = 0;
    if (!this.shouldAnimate()) return;
    if (this.lastFrameMs > 0 && now - this.lastFrameMs < FRAME_INTERVAL_MS) {
      this.raf = requestAnimationFrame(this.step);
      return;
    }
    const dtMs = this.lastFrameMs > 0 ? Math.min(64, Math.max(16, now - this.lastFrameMs)) : 33.3;
    this.lastFrameMs = now;
    const dtSec = dtMs / 1000;
    const ageStep = dtMs / 16.667;
    const fade = Math.pow(TRAIL_FADE_60, ageStep);
    const ctx = this.trailCtx ?? (this.trailCtx = this.trail.getContext('2d'));
    if (ctx && this.field && !this.moving) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = `rgba(0,0,0,${fade.toFixed(3)})`;
      ctx.fillRect(0, 0, this.trail.width, this.trail.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = 'rgba(255,255,255,0.68)';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      const p = this.particles;
      const n = p.length / 4;
      const moveScale = SPEED_PX_PER_KMH_SEC * dtSec;
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        const x = p[o];
        const y = p[o + 1];
        this.sampleInto(x, y);
        const nx = x + this.sampleU * moveScale;
        const ny = y - this.sampleV * moveScale;
        p[o + 2] += ageStep;
        if (p[o + 2] > p[o + 3] || nx < 0 || ny < 0 || nx > this.width || ny > this.height) {
          this.spawn(i);
          continue;
        }
        ctx.moveTo(x, y);
        ctx.lineTo(nx, ny);
        p[o] = nx;
        p[o + 1] = ny;
      }
      ctx.stroke();
    }
    this.raf = requestAnimationFrame(this.step);
  };

  private shouldAnimate(): boolean {
    return (
      this.kind === 'wind' &&
      !this.destroyed &&
      !this.moving &&
      !!this.map &&
      this.hostAnimate &&
      !document.hidden &&
      !this.reducedMotion() &&
      !!this.field
    );
  }

  private syncLoop() {
    if (this.shouldAnimate()) {
      if (!this.raf) this.raf = requestAnimationFrame(this.step);
    } else {
      this.stop();
    }
  }

  private stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.lastFrameMs = 0;
  }

  /** Static overlay: temperature labels, or wind arrows under reduced motion. */
  private drawStatic() {
    if (this.kind === 'temperature') this.drawTempLabels();
    else if (this.reducedMotion()) this.drawArrows();
    else this.clearTrail();
  }

  private drawTempLabels() {
    const ctx = this.trailCtx ?? (this.trailCtx = this.trail.getContext('2d'));
    if (!ctx) return;
    this.clearTrail();
    if (!this.field) return;
    const fmt = this.opts.formatTemp ?? ((c: number) => `${Math.round(c)}°`);
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
    const y0 = this.opts.hourly ? 136 : 36;
    const y1 = this.height - (this.opts.hourly ? 96 : 24);
    const gapX = 112;
    const gapY = 104;
    let row = 0;
    for (let y = y0; y < y1; y += gapY, row++) {
      const off = row % 2 ? gapX / 2 : 0;
      for (let x = gapX / 2 + off; x < this.width - 28; x += gapX) {
        const [, , s] = this.sample(x, y);
        ctx.fillText(fmt(s), x, y);
      }
    }
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

  /** Reduced-motion rendering: crisp static direction arrows over the heatmap. */
  private drawArrows() {
    const ctx = this.trailCtx ?? (this.trailCtx = this.trail.getContext('2d'));
    if (!ctx) return;
    this.clearTrail();
    if (!this.field) return;
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const gap = 44;
    ctx.beginPath();
    for (let y = gap / 2; y < this.height; y += gap) {
      for (let x = gap / 2; x < this.width; x += gap) {
        const [u, v] = this.sample(x, y);
        const sp = Math.hypot(u, v);
        if (sp < 0.5) continue;
        const len = Math.min(18, 7 + sp * 0.35);
        const dx = (u / sp) * len;
        const dy = (-v / sp) * len;
        const x0 = x - dx / 2;
        const y0 = y - dy / 2;
        const x1 = x + dx / 2;
        const y1 = y + dy / 2;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        // arrow head
        const ang = Math.atan2(dy, dx);
        const hl = 4.5;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - hl * Math.cos(ang - 0.5), y1 - hl * Math.sin(ang - 0.5));
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - hl * Math.cos(ang + 0.5), y1 - hl * Math.sin(ang + 0.5));
      }
    }
    ctx.stroke();
  }
}
