/**
 * Animated wind overlay for Leaflet (spec §8.3).
 *
 * - Fetches a snapped N×N grid of Open-Meteo wind samples in ONE batched GET
 *   (7×7 preview / 8×8 fullscreen), cached 30 min in memory + sessionStorage.
 * - Renders a smooth low-res bilinear heatmap (wind ramp, opacity 0.72) and
 *   ~320/700 particle streamlines with fading trails.
 * - Pauses when the tab is hidden, when the host says it is off-screen, and
 *   under prefers-reduced-motion (static arrows instead).
 *
 * Only *types* are imported from leaflet so this module (and its exported
 * color ramp) can be imported without pulling the Leaflet runtime.
 */
import type { Map as LeafletMap, LeafletEvent } from 'leaflet';

// ---------------------------------------------------------------------------
// Color ramp (IMG_0094): calm blue → cyan → teal → green → yellow → orange → magenta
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

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const LUT_MAX_KMH = 120;
const LUT_STEPS_PER_KMH = 2;
/** RGB lookup table, index = round(kmh * LUT_STEPS_PER_KMH). */
const COLOR_LUT: Uint8ClampedArray = (() => {
  const n = LUT_MAX_KMH * LUT_STEPS_PER_KMH + 1;
  const lut = new Uint8ClampedArray(n * 3);
  const stops = WIND_MAP_STOPS.map(([k, c]) => [k, ...hexToRgb(c)] as const);
  for (let i = 0; i < n; i++) {
    const kmh = i / LUT_STEPS_PER_KMH;
    let j = 0;
    while (j < stops.length - 2 && kmh > stops[j + 1][0]) j++;
    const a = stops[j];
    const b = stops[j + 1];
    const t = Math.max(0, Math.min(1, (kmh - a[0]) / (b[0] - a[0])));
    lut[i * 3] = a[1] + (b[1] - a[1]) * t;
    lut[i * 3 + 1] = a[2] + (b[2] - a[2]) * t;
    lut[i * 3 + 2] = a[3] + (b[3] - a[3]) * t;
  }
  return lut;
})();

// ---------------------------------------------------------------------------
// Grid fetching + caching
// ---------------------------------------------------------------------------
export interface WindGrid {
  key: string;
  fetchedAt: number;
  rows: number;
  cols: number;
  /** south → north */
  lats: number[];
  /** west → east (may exceed ±180 when the view crosses the antimeridian) */
  lons: number[];
  /** epoch ms per time step; index 0 = current conditions, then hourly (+1h … +24h). */
  timesMs: number[];
  /** [timeIndex][row * cols + col] km/h */
  speed: number[][];
  /** [timeIndex][row * cols + col] meteorological degrees ("from") */
  dir: number[][];
}

const GRID_TTL_MS = 30 * 60 * 1000;
const SESSION_PREFIX = 'weather_wind_grid_v1:';
const memoryGrids = new Map<string, WindGrid>();
const inflightGrids = new Map<string, Promise<WindGrid>>();

function snapStep(zoom: number): number {
  if (zoom >= 7) return 0.5;
  if (zoom >= 5) return 1;
  return 2;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

export interface GridRequest {
  south: number;
  west: number;
  north: number;
  east: number;
  zoom: number;
  size: number;
  hourly: boolean;
}

export function gridKey(req: GridRequest): {
  key: string;
  lats: number[];
  lons: number[];
} {
  const step = snapStep(req.zoom);
  let s = Math.floor(req.south / step) * step;
  let n = Math.ceil(req.north / step) * step;
  s = Math.max(-84, s);
  n = Math.min(84, n);
  if (n - s < step) n = s + step;
  const w = Math.floor(req.west / step) * step;
  let e = Math.ceil(req.east / step) * step;
  if (e - w < step) e = w + step;
  const lats: number[] = [];
  const lons: number[] = [];
  for (let i = 0; i < req.size; i++) {
    lats.push(round3(s + ((n - s) * i) / (req.size - 1)));
    lons.push(round3(w + ((e - w) * i) / (req.size - 1)));
  }
  const key = `${req.size}:${req.hourly ? 'h' : 'c'}:${s}:${w}:${n}:${e}`;
  return { key, lats, lons };
}

function readSession(key: string): WindGrid | null {
  try {
    const raw = sessionStorage.getItem(SESSION_PREFIX + key);
    if (!raw) return null;
    const g = JSON.parse(raw) as WindGrid;
    return g && Array.isArray(g.speed) ? g : null;
  } catch {
    return null;
  }
}

function writeSession(grid: WindGrid) {
  try {
    sessionStorage.setItem(SESSION_PREFIX + grid.key, JSON.stringify(grid));
  } catch {
    // Quota exceeded: drop old grids and try once more.
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(SESSION_PREFIX)) sessionStorage.removeItem(k);
      }
      sessionStorage.setItem(SESSION_PREFIX + grid.key, JSON.stringify(grid));
    } catch {
      /* ignore */
    }
  }
}

interface OmPoint {
  current?: { time: number; wind_speed_10m: number | null; wind_direction_10m: number | null };
  hourly?: {
    time: number[];
    wind_speed_10m: Array<number | null>;
    wind_direction_10m: Array<number | null>;
  };
}

/** Returns a cached grid synchronously if fresh. */
export function peekWindGrid(req: GridRequest): WindGrid | null {
  const { key } = gridKey(req);
  const now = Date.now();
  const mem = memoryGrids.get(key);
  if (mem && now - mem.fetchedAt < GRID_TTL_MS) return mem;
  const ses = readSession(key);
  if (ses && now - ses.fetchedAt < GRID_TTL_MS) {
    memoryGrids.set(key, ses);
    return ses;
  }
  return null;
}

export async function fetchWindGrid(req: GridRequest, signal?: AbortSignal): Promise<WindGrid> {
  const cached = peekWindGrid(req);
  if (cached) return cached;
  const { key, lats, lons } = gridKey(req);
  const existing = inflightGrids.get(key);
  if (existing) return existing;

  const latParam: string[] = [];
  const lonParam: string[] = [];
  for (let r = 0; r < lats.length; r++) {
    for (let c = 0; c < lons.length; c++) {
      latParam.push(String(lats[r]));
      lonParam.push(String(round3(wrapLon(lons[c]))));
    }
  }
  const params = new URLSearchParams({
    latitude: latParam.join(','),
    longitude: lonParam.join(','),
    current: 'wind_speed_10m,wind_direction_10m',
    wind_speed_unit: 'kmh',
    timeformat: 'unixtime',
  });
  if (req.hourly) {
    params.set('hourly', 'wind_speed_10m,wind_direction_10m');
    params.set('forecast_hours', '26');
  }
  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;

  const p = (async () => {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Wind grid HTTP ${res.status}`);
    const json = (await res.json()) as OmPoint | OmPoint[];
    const pts: OmPoint[] = Array.isArray(json) ? json : [json];
    if (pts.length !== lats.length * lons.length) throw new Error('Wind grid size mismatch');

    const curTime = pts[0].current?.time ?? Math.floor(Date.now() / 1000);
    const timesMs: number[] = [curTime * 1000];
    const hourIdx: number[] = [];
    const hTimes = pts[0].hourly?.time ?? [];
    for (let i = 0; i < hTimes.length && hourIdx.length < 24; i++) {
      if (hTimes[i] > curTime) {
        hourIdx.push(i);
        timesMs.push(hTimes[i] * 1000);
      }
    }
    const speed: number[][] = timesMs.map(() => new Array<number>(pts.length).fill(0));
    const dir: number[][] = timesMs.map(() => new Array<number>(pts.length).fill(0));
    pts.forEach((pt, idx) => {
      speed[0][idx] = pt.current?.wind_speed_10m ?? 0;
      dir[0][idx] = pt.current?.wind_direction_10m ?? 0;
      hourIdx.forEach((hi, t) => {
        speed[t + 1][idx] = pt.hourly?.wind_speed_10m[hi] ?? speed[0][idx];
        dir[t + 1][idx] = pt.hourly?.wind_direction_10m[hi] ?? dir[0][idx];
      });
    });
    const grid: WindGrid = {
      key,
      fetchedAt: Date.now(),
      rows: lats.length,
      cols: lons.length,
      lats,
      lons,
      timesMs,
      speed,
      dir,
    };
    memoryGrids.set(key, grid);
    writeSession(grid);
    return grid;
  })();
  inflightGrids.set(key, p);
  try {
    return await p;
  } finally {
    inflightGrids.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Layer
// ---------------------------------------------------------------------------
export interface WindLayerOptions {
  /** 7 (preview) or 8 (fullscreen). */
  gridSize: number;
  /** ~320 (preview) / ~700 (fullscreen). */
  particleCount: number;
  /** Fetch hourly +24h for the timeline (fullscreen). */
  hourly: boolean;
  /** Leaflet pane name to mount into (created by the host). */
  pane: string;
  /** Start animating immediately (host can toggle with setAnimate). */
  animate?: boolean;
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
const SPEED_PX_PER_KMH = 0.065; // px per frame per km/h

export class WindCanvasLayer {
  private opts: WindLayerOptions;
  private map: LeafletMap | null = null;
  private root: HTMLDivElement;
  private heat: HTMLCanvasElement;
  private trail: HTMLCanvasElement;
  private lowres: HTMLCanvasElement;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private grid: WindGrid | null = null;
  private hourIndex = 0;
  private field: Field | null = null;
  private particles = new Float32Array(0); // x, y, age, maxAge
  private raf = 0;
  private hostAnimate: boolean;
  private moving = false;
  private fetchTimer: ReturnType<typeof setTimeout> | null = null;
  private abort: AbortController | null = null;
  private reducedMql: MediaQueryList | null = null;
  private destroyed = false;

  constructor(opts: WindLayerOptions) {
    this.opts = opts;
    this.hostAnimate = opts.animate ?? true;
    this.root = document.createElement('div');
    this.root.className = 'wx-wind-layer';
    this.root.style.cssText =
      'position:absolute;left:0;top:0;pointer-events:none;will-change:transform;transition:opacity 180ms ease;';
    this.heat = document.createElement('canvas');
    this.heat.style.cssText = 'position:absolute;left:0;top:0;opacity:0.72;';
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
    map.on('resize', this.onMoveEnd);
    document.addEventListener('visibilitychange', this.onVisibility);
    if (typeof window !== 'undefined' && window.matchMedia) {
      this.reducedMql = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMql.addEventListener?.('change', this.onReducedChange);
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
      map.off('resize', this.onMoveEnd);
    }
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.reducedMql?.removeEventListener?.('change', this.onReducedChange);
    this.root.remove();
    this.map = null;
  }

  setAnimate(on: boolean): void {
    this.hostAnimate = on;
    this.syncLoop();
  }

  setHourIndex(i: number): void {
    const max = this.grid ? this.grid.timesMs.length - 1 : 0;
    const next = Math.max(0, Math.min(i, Math.max(0, max)));
    if (next === this.hourIndex && this.field) return;
    this.hourIndex = next;
    if (this.grid) {
      this.buildField();
      this.drawHeat();
      if (this.reducedMotion()) this.drawArrows();
    }
  }

  // --- events -------------------------------------------------------------
  private onMoveStart = () => {
    this.moving = true;
    this.clearTrail();
  };

  private onZoomStart = (_e?: LeafletEvent) => {
    this.root.style.opacity = '0';
  };

  private onMoveEnd = () => {
    this.moving = false;
    this.reset();
    this.root.style.opacity = '1';
    this.scheduleFetch(FETCH_DEBOUNCE_MS);
  };

  private onVisibility = () => this.syncLoop();
  private onReducedChange = () => {
    this.clearTrail();
    if (this.reducedMotion()) this.drawArrows();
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
    return {
      south: b.getSouth(),
      north: b.getNorth(),
      west: b.getWest(),
      east: b.getEast(),
      zoom: map.getZoom(),
      size: this.opts.gridSize,
      hourly: this.opts.hourly,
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
    const { key } = gridKey(req);
    if (this.grid && this.grid.key === key && Date.now() - this.grid.fetchedAt < GRID_TTL_MS) return;
    const cached = peekWindGrid(req);
    if (cached) {
      this.applyGrid(cached);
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
      this.opts.onStatus?.('error');
    }
  }

  private applyGrid(grid: WindGrid) {
    const prevTimes = this.grid?.timesMs;
    this.grid = grid;
    this.hourIndex = Math.min(this.hourIndex, grid.timesMs.length - 1);
    this.buildField();
    this.drawHeat();
    this.clearTrail();
    if (this.reducedMotion()) this.drawArrows();
    this.opts.onStatus?.('ready');
    if (
      !prevTimes ||
      prevTimes.length !== grid.timesMs.length ||
      prevTimes[0] !== grid.timesMs[0]
    ) {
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
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w !== this.width || h !== this.height || dpr !== this.dpr) {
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
      this.particles = new Float32Array(this.opts.particleCount * 4);
      for (let i = 0; i < this.opts.particleCount; i++) this.spawn(i, true);
    }
    if (this.grid) {
      this.buildField();
      this.drawHeat();
    }
    this.clearTrail();
    if (this.reducedMotion()) this.drawArrows();
  }

  /** Bilinear interpolation of the coarse lat/lon grid onto the low-res pixel field. */
  private buildField() {
    const map = this.map;
    const grid = this.grid;
    if (!map || !grid) return;
    const w = Math.max(1, Math.ceil(this.width / CELL));
    const h = Math.max(1, Math.ceil(this.height / CELL));
    const t = this.hourIndex;
    const spd = grid.speed[t] ?? grid.speed[0];
    const dir = grid.dir[t] ?? grid.dir[0];
    const n = grid.rows * grid.cols;
    const pu = new Float32Array(n);
    const pv = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const rad = ((dir[i] + 180) * Math.PI) / 180; // "from" → "toward"
      pu[i] = spd[i] * Math.sin(rad);
      pv[i] = spd[i] * Math.cos(rad);
    }
    // Mercator: longitude depends only on x, latitude only on y.
    const lon0 = grid.lons[0];
    const lonSpan = grid.lons[grid.cols - 1] - lon0 || 1;
    const lat0 = grid.lats[0];
    const latSpan = grid.lats[grid.rows - 1] - lat0 || 1;
    // Leaflet bounds and container→latlng share the same (unwrapped) world copy,
    // so grid longitudes and pixel longitudes are directly comparable.
    const gx = new Float32Array(w);
    const gy = new Float32Array(h);
    for (let x = 0; x < w; x++) {
      const lng = map.containerPointToLatLng([x * CELL + CELL / 2, 0]).lng;
      gx[x] = Math.max(0, Math.min(grid.cols - 1, ((lng - lon0) / lonSpan) * (grid.cols - 1)));
    }
    for (let y = 0; y < h; y++) {
      const lat = map.containerPointToLatLng([0, y * CELL + CELL / 2]).lat;
      gy[y] = Math.max(0, Math.min(grid.rows - 1, ((lat - lat0) / latSpan) * (grid.rows - 1)));
    }
    const u = new Float32Array(w * h);
    const v = new Float32Array(w * h);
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
        u[k] = pu[i00] * w00 + pu[i01] * w01 + pu[i10] * w10 + pu[i11] * w11;
        v[k] = pv[i00] * w00 + pv[i01] * w01 + pv[i10] * w10 + pv[i11] * w11;
        s[k] = spd[i00] * w00 + spd[i01] * w01 + spd[i10] * w10 + spd[i11] * w11;
      }
    }
    this.field = { w, h, u, v, s };
  }

  private drawHeat() {
    const f = this.field;
    const ctx = this.heat.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.heat.width, this.heat.height);
    if (!f) return;
    this.lowres.width = f.w;
    this.lowres.height = f.h;
    const lctx = this.lowres.getContext('2d');
    if (!lctx) return;
    const img = lctx.createImageData(f.w, f.h);
    const data = img.data;
    const maxIdx = LUT_MAX_KMH * LUT_STEPS_PER_KMH;
    for (let i = 0; i < f.s.length; i++) {
      const li = Math.min(maxIdx, Math.max(0, Math.round(f.s[i] * LUT_STEPS_PER_KMH))) * 3;
      const o = i * 4;
      data[o] = COLOR_LUT[li];
      data[o + 1] = COLOR_LUT[li + 1];
      data[o + 2] = COLOR_LUT[li + 2];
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
  private sample(x: number, y: number): [number, number] {
    const f = this.field;
    if (!f) return [0, 0];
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
    const u =
      f.u[a] * (1 - tx) * (1 - ty) + f.u[b] * tx * (1 - ty) + f.u[c] * (1 - tx) * ty + f.u[d] * tx * ty;
    const v =
      f.v[a] * (1 - tx) * (1 - ty) + f.v[b] * tx * (1 - ty) + f.v[c] * (1 - tx) * ty + f.v[d] * tx * ty;
    return [u, v];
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
    const ctx = this.trail.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.trail.width, this.trail.height);
  }

  private step = () => {
    this.raf = 0;
    if (!this.shouldAnimate()) return;
    const ctx = this.trail.getContext('2d');
    if (ctx && this.field && !this.moving) {
      const dpr = this.dpr;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.92)';
      ctx.fillRect(0, 0, this.trail.width, this.trail.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = 'rgba(255,255,255,0.68)';
      ctx.lineWidth = 1.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const p = this.particles;
      const n = p.length / 4;
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        const x = p[o];
        const y = p[o + 1];
        const [u, v] = this.sample(x, y);
        const nx = x + u * SPEED_PX_PER_KMH;
        const ny = y - v * SPEED_PX_PER_KMH;
        p[o + 2] += 1;
        if (
          p[o + 2] > p[o + 3] ||
          nx < 0 ||
          ny < 0 ||
          nx > this.width ||
          ny > this.height
        ) {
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
      !this.destroyed &&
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
  }

  /** Reduced-motion rendering: crisp static direction arrows over the heatmap. */
  private drawArrows() {
    const ctx = this.trail.getContext('2d');
    if (!ctx || !this.field) return;
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.trail.width, this.trail.height);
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
