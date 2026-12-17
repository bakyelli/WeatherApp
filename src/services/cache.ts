// Stale-while-revalidate forecast cache (SPEC §7.4): localStorage LRU (24), 10-min fresh,
// 24-h usable, in-flight dedupe, synchronous hydrate. Full and summary payloads are stored in
// separate LRU stores so tiny summaries never evict full forecasts.
import type { NormalizedForecast, WeatherProviderId } from '../types';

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

function load(kind: 'full' | 'summary'): Store {
  const existing = stores[kind];
  if (existing) return existing;
  let s: Store = {};
  if (hasLs()) {
    try {
      const raw = localStorage.getItem(lsKey(kind));
      if (raw) s = JSON.parse(raw) as Store;
    } catch {
      s = {};
    }
  }
  stores[kind] = s;
  return s;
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
    localStorage.setItem(lsKey(kind), JSON.stringify(s));
  } catch {
    // QuotaExceededError → prune oldest half and retry once.
    const keys = Object.keys(s).sort((a, b) => s[a].usedAt - s[b].usedAt);
    for (const k of keys.slice(0, Math.ceil(keys.length / 2))) delete s[k];
    try {
      localStorage.setItem(lsKey(kind), JSON.stringify(s));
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
  for (const k of dirty) persist(k);
  dirty.clear();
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
    r.usedAt = now;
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

const inflight = new Map<string, Promise<NormalizedForecast>>();

/** Runs `fn` once per key while in flight (StrictMode double effects / rapid swipes). */
export function dedupe(key: string, fn: () => Promise<NormalizedForecast>): Promise<NormalizedForecast> {
  const running = inflight.get(key);
  if (running) return running;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export function isInFlight(key: string): boolean {
  return inflight.has(key);
}

/** Test helper: drop in-memory state so the next read reloads from localStorage. */
export function __resetCacheMemory() {
  stores.full = null;
  stores.summary = null;
  inflight.clear();
}
