// Stale-while-revalidate forecast cache (SPEC §7.4): localStorage LRU (24), 10-min fresh,
// 24-h usable, in-flight dedupe, synchronous hydrate. Full and summary payloads are stored in
// separate LRU stores so tiny summaries never evict full forecasts.
import type { DailyPoint, HourlyPoint, NormalizedForecast, PrecipType, WeatherProviderId } from '../types';

export const CACHE_KEY_FULL = 'weather_cache_v1';
export const CACHE_KEY_SUMMARY = 'weather_cache_summary_v1';
export const CACHE_LIMIT = 24;
export const FRESH_MS = 600_000;
export const STALE_MS = 24 * 60 * 60_000;

export interface CacheRecord {
  forecast: NormalizedForecast;
  savedAt: number;
  usedAt: number;
}

type Store = Record<string, CacheRecord>;

export function cacheKey(providerId: WeatherProviderId, lat: number, lon: number): string {
  return `${providerId}:${lat.toFixed(2)},${lon.toFixed(2)}`;
}

const stores: { full: Store | null; summary: Store | null } = { full: null, summary: null };
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const dirty = new Set<'full' | 'summary'>();
/** LRU `usedAt` bumps from reads: persisted lazily (next real write or pagehide), never per read. */
const touched = new Set<'full' | 'summary'>();

const hasLs = () => {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
};

function lsKey(kind: 'full' | 'summary') {
  return kind === 'full' ? CACHE_KEY_FULL : CACHE_KEY_SUMMARY;
}

// ---- compact storage: `hourly` is ~95% of a full forecast and mostly repeated JSON keys,
// timestamps, and icon strings. Persist as a lossless tuple table (v2: omit strictly-hourly
// `epochMs`, date-prefix `time`, intern `iconId`, compact `isDay`/`precipType`, hoist constant
// columns, and pack `daily`) — ~90 KB → ~18–20 KB per full forecast (perf #103, SPEC §7.4).
// In-memory NormalizedForecast is unchanged; legacy row-object and v1 records still load.
const HOUR_MS = 3_600_000;
const PRECIP_TYPES: readonly PrecipType[] = ['none', 'rain', 'snow', 'mixed'];
const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

type PackedHourly = {
  v?: 2;
  k: string[];
  t0?: number;
  ic?: string[];
  c?: Record<string, unknown>;
  r: unknown[][];
};
type PackedDaily = { k: string[]; r: unknown[][] };
type StoredForecast = Omit<NormalizedForecast, 'hourly' | 'daily'> & {
  hourly: HourlyPoint[];
  daily: DailyPoint[];
  h?: PackedHourly;
  d?: PackedDaily;
};

function packDaily(daily: DailyPoint[]): PackedDaily {
  const k: string[] = [];
  for (const row of daily) for (const key of Object.keys(row)) if (!k.includes(key)) k.push(key);
  const r = daily.map((row) => k.map((key) => (row as unknown as Record<string, unknown>)[key] ?? null));
  return { k, r };
}

function unpackDaily(d: PackedDaily): DailyPoint[] {
  return d.r.map((row) => {
    const o: Record<string, unknown> = {};
    for (let i = 0; i < d.k.length; i++) {
      const key = d.k[i];
      const val = row[i];
      if (key === 'polar' && val == null) continue;
      o[key] = val;
    }
    return o as unknown as DailyPoint;
  });
}

export function packForecast(f: NormalizedForecast): StoredForecast {
  if (!f.hourly.length && !f.daily.length) return f;
  const out: StoredForecast = { ...f };
  if (f.hourly.length) {
    const hourly = f.hourly;
    const rawKeys = Object.keys(hourly[0]);
    const t0 = hourly[0].epochMs;
    const uniform = Number.isFinite(t0) && hourly.every((p, i) => p.epochMs === t0 + i * HOUR_MS);
    const c: Record<string, unknown> = {};
    const k: string[] = [];
    for (const key of rawKeys) {
      if (key === 'epochMs' && uniform) continue;
      const first = (hourly[0] as unknown as Record<string, unknown>)[key] ?? null;
      if (hourly.every((p) => ((p as unknown as Record<string, unknown>)[key] ?? null) === first)) {
        c[key] = first;
      } else {
        k.push(key);
      }
    }
    const ic: string[] = [];
    let prevDate = '';
    const r = hourly.map((p) => {
      const rec = p as unknown as Record<string, unknown>;
      return k.map((key) => {
        const v = rec[key] ?? null;
        if (key === 'time' && typeof v === 'string' && v.length === 16 && v.endsWith(':00')) {
          const date = v.slice(0, 10);
          const hr = Number(v.slice(11, 13));
          if (date === prevDate && Number.isInteger(hr) && hr >= 0 && hr <= 23) return hr;
          prevDate = date;
          return v;
        }
        if (key === 'time' && typeof v === 'string' && v.length >= 10) {
          prevDate = v.slice(0, 10);
          return v;
        }
        if (key === 'isDay') return v ? 1 : 0;
        if (key === 'precipType' && typeof v === 'string') {
          const idx = PRECIP_TYPES.indexOf(v as PrecipType);
          return idx >= 0 ? idx : v;
        }
        if (key === 'iconId' && typeof v === 'string') {
          let idx = ic.indexOf(v);
          if (idx < 0) {
            idx = ic.length;
            ic.push(v);
          }
          return idx;
        }
        return v;
      });
    });
    const h: PackedHourly = { v: 2, k, r };
    if (uniform) h.t0 = t0;
    if (ic.length) h.ic = ic;
    if (Object.keys(c).length) h.c = c;
    out.hourly = [];
    out.h = h;
  }
  if (f.daily.length) {
    out.daily = [];
    out.d = packDaily(f.daily);
  }
  return out;
}

export function unpackForecast(f: StoredForecast): NormalizedForecast {
  if (!f.h && !f.d) return f;
  const { h, d, ...rest } = f;
  let hourly = rest.hourly;
  if (h) {
    if (h.v !== 2) {
      hourly = h.r.map((row) => {
        const o: Record<string, unknown> = {};
        for (let i = 0; i < h.k.length; i++) o[h.k[i]] = row[i];
        return o as unknown as HourlyPoint;
      });
    } else {
      let prevDate = '';
      hourly = h.r.map((row, idx) => {
        const o: Record<string, unknown> = h.c ? { ...h.c } : {};
        if (h.t0 !== undefined) o.epochMs = h.t0 + idx * HOUR_MS;
        for (let i = 0; i < h.k.length; i++) {
          const key = h.k[i];
          const v = row[i];
          if (key === 'time') {
            if (typeof v === 'number') {
              o.time = `${prevDate}T${pad2(v)}:00`;
            } else {
              const s = String(v);
              if (s.length >= 10) prevDate = s.slice(0, 10);
              o.time = s;
            }
          } else if (key === 'isDay') {
            o.isDay = Boolean(v);
          } else if (key === 'precipType') {
            o.precipType = typeof v === 'number' ? (PRECIP_TYPES[v] ?? 'none') : v;
          } else if (key === 'iconId') {
            o.iconId = typeof v === 'number' && h.ic ? h.ic[v] : v;
          } else {
            o[key] = v;
          }
        }
        return o as unknown as HourlyPoint;
      });
    }
  }
  return { ...rest, hourly, daily: d ? unpackDaily(d) : rest.daily };
}

function load(kind: 'full' | 'summary'): Store {
  const existing = stores[kind];
  if (existing) return existing;
  let s: Store = {};
  if (hasLs()) {
    try {
      const raw = localStorage.getItem(lsKey(kind));
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, CacheRecord & { forecast: StoredForecast }>;
        for (const [k, r] of Object.entries(parsed)) {
          if (r && r.forecast) s[k] = { ...r, forecast: unpackForecast(r.forecast) };
        }
      }
    } catch {
      s = {};
    }
  }
  stores[kind] = s;
  return s;
}

function serialize(s: Store): string {
  const out: Record<string, unknown> = {};
  for (const [k, r] of Object.entries(s)) out[k] = { ...r, forecast: packForecast(r.forecast) };
  return JSON.stringify(out);
}

function prune(s: Store, max: number) {
  const keys = Object.keys(s);
  if (keys.length <= max) return;
  keys.sort((a, b) => s[a].usedAt - s[b].usedAt);
  for (const k of keys.slice(0, keys.length - max)) delete s[k];
}

function persist(kind: 'full' | 'summary') {
  if (!hasLs()) return;
  const s = load(kind);
  try {
    localStorage.setItem(lsKey(kind), serialize(s));
  } catch {
    // QuotaExceededError → prune oldest half and retry once.
    const keys = Object.keys(s).sort((a, b) => s[a].usedAt - s[b].usedAt);
    for (const k of keys.slice(0, Math.ceil(keys.length / 2))) delete s[k];
    try {
      localStorage.setItem(lsKey(kind), serialize(s));
    } catch {
      /* give up silently */
    }
  }
}

/** Writes pending changes now (also called on pagehide). */
export function flushCache() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  for (const k of new Set([...dirty, ...touched])) persist(k);
  dirty.clear();
  touched.clear();
}

function schedule(kind: 'full' | 'summary') {
  dirty.add(kind);
  if (flushTimer) return;
  flushTimer = setTimeout(flushCache, 300);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushCache);
}

/** Stores a forecast (routes by `detailLevel`). */
export function writeCache(providerId: WeatherProviderId, lat: number, lon: number, forecast: NormalizedForecast, now = Date.now()) {
  const kind = forecast.detailLevel === 'full' ? 'full' : 'summary';
  const s = load(kind);
  s[cacheKey(providerId, lat, lon)] = { forecast, savedAt: now, usedAt: now };
  prune(s, CACHE_LIMIT);
  schedule(kind);
}

/** Raw records for a key (null when missing or older than 24 h). */
export function readCache(
  providerId: WeatherProviderId,
  lat: number,
  lon: number,
  now = Date.now(),
): { full: CacheRecord | null; summary: CacheRecord | null } {
  const key = cacheKey(providerId, lat, lon);
  const pick = (kind: 'full' | 'summary') => {
    const r = load(kind)[key];
    if (!r || now - r.savedAt > STALE_MS) return null;
    if (r.usedAt !== now) {
      r.usedAt = now;
      touched.add(kind);
    }
    return r;
  };
  return { full: pick('full'), summary: pick('summary') };
}

/**
 * Best forecast to display for a key: the full forecast (patched with a newer summary's current
 * conditions when available), else the summary.
 */
export function bestCached(
  providerId: WeatherProviderId,
  lat: number,
  lon: number,
  now = Date.now(),
): { forecast: NormalizedForecast; savedAt: number } | null {
  const { full, summary } = readCache(providerId, lat, lon, now);
  if (full && summary && summary.savedAt > full.savedAt) {
    return { forecast: mergeSummaryIntoFull(full.forecast, summary.forecast), savedAt: full.savedAt };
  }
  if (full) return { forecast: full.forecast, savedAt: full.savedAt };
  if (summary) return { forecast: summary.forecast, savedAt: summary.savedAt };
  return null;
}

/** Overlays a newer summary's current conditions & today's range onto a full forecast. */
export function mergeSummaryIntoFull(full: NormalizedForecast, summary: NormalizedForecast): NormalizedForecast {
  const s0 = summary.daily[0];
  const daily = full.daily.slice();
  if (s0 && daily[0] && daily[0].date === s0.date) {
    daily[0] = { ...daily[0], tempMinC: s0.tempMinC, tempMaxC: s0.tempMaxC };
  }
  return {
    ...full,
    current: {
      ...full.current,
      observedAt: summary.current.observedAt,
      tempC: summary.current.tempC,
      feelsLikeC: summary.current.feelsLikeC,
      isDay: summary.current.isDay,
      weatherCode: summary.current.weatherCode,
      conditionLabel: summary.current.conditionLabel,
      iconId: summary.current.iconId,
      skyCondition: summary.current.skyCondition,
      cloudCoverPct: summary.current.cloudCoverPct ?? full.current.cloudCoverPct,
      precipMm: summary.current.precipMm,
    },
    daily,
    // the newer summary's alerts always win (an expired warning must disappear)
    alerts: summary.alerts,
  };
}

export function isFresh(savedAt: number, now = Date.now()): boolean {
  return now - savedAt < FRESH_MS;
}

export function isUsable(savedAt: number, now = Date.now()): boolean {
  return now - savedAt < STALE_MS;
}

export function clearForecastCache() {
  stores.full = {};
  stores.summary = {};
  dirty.clear();
  touched.clear();
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (hasLs()) {
    try {
      localStorage.removeItem(CACHE_KEY_FULL);
      localStorage.removeItem(CACHE_KEY_SUMMARY);
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// In-flight dedupe
// ---------------------------------------------------------------------------

const inflight = new Map<string, { p: Promise<NormalizedForecast>; signal?: AbortSignal }>();

/**
 * Runs `fn` once per key while in flight (StrictMode double effects / rapid swipes). A running
 * request whose `signal` was aborted is never reused (StrictMode unmount → remount refetches).
 */
export function dedupe(key: string, fn: () => Promise<NormalizedForecast>, signal?: AbortSignal): Promise<NormalizedForecast> {
  const running = inflight.get(key);
  if (running && !running.signal?.aborted) return running.p;
  const entry = { signal } as { p: Promise<NormalizedForecast>; signal?: AbortSignal };
  entry.p = fn().finally(() => {
    if (inflight.get(key) === entry) inflight.delete(key);
  });
  inflight.set(key, entry);
  return entry.p;
}

export function isInFlight(key: string): boolean {
  const e = inflight.get(key);
  return !!e && !e.signal?.aborted;
}

/** Test helper: drop in-memory state so the next read reloads from localStorage. */
export function __resetCacheMemory() {
  stores.full = null;
  stores.summary = null;
  dirty.clear();
  touched.clear();
  inflight.clear();
}
