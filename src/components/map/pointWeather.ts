/**
 * Point weather for the fullscreen map's tap popover: ONE Open-Meteo call per tap
 * (current temperature / wind / precipitation / weather code), cached 10 min per
 * ~0.05° cell. Metric in, metric out — the popover converts at render time.
 */

export interface PointWeather {
  lat: number;
  lon: number;
  /** epoch ms of the observation/model step */
  timeMs: number;
  tempC: number | null;
  windKmh: number | null;
  /** meteorological degrees ("from") */
  windDirDeg: number | null;
  /** mm in the preceding hour */
  precipMm: number | null;
  weatherCode: number | null;
  isDay: boolean;
  /** IANA timezone of the point (for the time label). */
  timezone: string;
}

const TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 40;
const cache = new Map<string, { at: number; data: PointWeather }>();

export const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Cache cell (~5 km) for a tap. */
export function pointKey(lat: number, lon: number): string {
  const r = (n: number) => (Math.round(n * 20) / 20).toFixed(2);
  return `${r(lat)},${r(wrapLon(lon))}`;
}

export function pointWeatherUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    latitude: (Math.round(lat * 1000) / 1000).toString(),
    longitude: (Math.round(wrapLon(lon) * 1000) / 1000).toString(),
    current: 'temperature_2m,wind_speed_10m,wind_direction_10m,precipitation,weather_code,is_day',
    wind_speed_unit: 'kmh',
    timeformat: 'unixtime',
    timezone: 'auto',
  });
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

interface OmCurrent {
  time?: number;
  temperature_2m?: number | null;
  wind_speed_10m?: number | null;
  wind_direction_10m?: number | null;
  precipitation?: number | null;
  weather_code?: number | null;
  is_day?: number | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parsePointWeather(
  json: { current?: OmCurrent; timezone?: string; latitude?: number; longitude?: number },
  lat: number,
  lon: number,
  nowMs = Date.now(),
): PointWeather {
  const c = json.current ?? {};
  return {
    lat,
    lon: wrapLon(lon),
    timeMs: typeof c.time === 'number' && Number.isFinite(c.time) ? c.time * 1000 : nowMs,
    tempC: num(c.temperature_2m),
    windKmh: num(c.wind_speed_10m),
    windDirDeg: num(c.wind_direction_10m),
    precipMm: num(c.precipitation),
    weatherCode: num(c.weather_code),
    isDay: c.is_day == null ? true : c.is_day === 1,
    timezone: typeof json.timezone === 'string' && json.timezone ? json.timezone : 'UTC',
  };
}

export async function fetchPointWeather(lat: number, lon: number, signal?: AbortSignal): Promise<PointWeather> {
  const key = pointKey(lat, lon);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return { ...hit.data, lat, lon: wrapLon(lon) };
  const res = await fetch(pointWeatherUrl(lat, lon), { signal });
  if (!res.ok) throw new Error(`Point weather HTTP ${res.status}`);
  const data = parsePointWeather(await res.json(), lat, lon);
  cache.delete(key);
  cache.set(key, { at: Date.now(), data });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return data;
}

/** `47.29° N, 8.61° E` */
export function formatLatLon(lat: number, lon: number): string {
  const w = wrapLon(lon);
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = w >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}° ${ns}, ${Math.abs(w).toFixed(2)}° ${ew}`;
}
