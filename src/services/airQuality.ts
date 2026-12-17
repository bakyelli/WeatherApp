// Air quality (SPEC §6.3) — lazy, non-blocking, 60-minute cache (memory + localStorage).
import type { AirQuality } from '../types';

const URL_BASE = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const TTL_MS = 60 * 60_000;
const LS_KEY = 'weather_aq_v1';
const memo = new Map<string, AirQuality>();
const inflight = new Map<string, Promise<AirQuality | null>>();

function loadLs(): Record<string, AirQuality> {
  try {
    if (typeof localStorage === 'undefined') return {};
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}') as Record<string, AirQuality>;
  } catch {
    return {};
  }
}

function saveLs(key: string, aq: AirQuality) {
  try {
    if (typeof localStorage === 'undefined') return;
    const all = loadLs();
    all[key] = aq;
    const now = Date.now();
    for (const k of Object.keys(all)) if (now - all[k].fetchedAt > TTL_MS * 24) delete all[k];
    localStorage.setItem(LS_KEY, JSON.stringify(all));
  } catch {
    /* quota or private mode — ignore */
  }
}

export function parseAirQuality(payload: unknown, fetchedAt = Date.now()): AirQuality | null {
  const cur = (payload as { current?: Record<string, unknown> } | null)?.current;
  if (!cur) return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    europeanAqi: n(cur.european_aqi),
    usAqi: n(cur.us_aqi),
    pm25: n(cur.pm2_5),
    pm10: n(cur.pm10),
    fetchedAt,
  };
}

/** Cached air quality if fresh (< 60 min), else null. Synchronous. */
export function getCachedAirQuality(lat: number, lon: number): AirQuality | null {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const m = memo.get(key) ?? loadLs()[key];
  if (m && Date.now() - m.fetchedAt < TTL_MS) {
    memo.set(key, m);
    return m;
  }
  return null;
}

export async function fetchAirQuality(lat: number, lon: number, signal?: AbortSignal): Promise<AirQuality | null> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = getCachedAirQuality(lat, lon);
  if (cached) return cached;
  const running = inflight.get(key);
  if (running) return running;
  const p = (async () => {
    const url = `${URL_BASE}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=european_aqi,us_aqi,pm2_5,pm10&timezone=auto`;
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const aq = parseAirQuality(await res.json());
    if (aq) {
      memo.set(key, aq);
      saveLs(key, aq);
    }
    return aq;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
