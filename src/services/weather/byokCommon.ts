/**
 * Shared helpers for the optional BYOK (bring-your-own-key) provider adapters
 * (Google Weather, OWM One Call 3.0, Pirate Weather, Tomorrow.io, WeatherAPI.com).
 *
 * Owned by `sheets`. Every adapter maps its provider payload into the canonical
 * metric `NormalizedForecast` (°C, km/h, mm, hPa, km) so the UI converts strictly
 * at render time. Keys are passed in at call time from Firestore/localStorage
 * secrets — never hardcoded.
 */
import type {
  AlertSeverity,
  CurrentWeather,
  FetchForecastOptions,
  ForecastLocation,
  DailyPoint,
  HourlyPoint,
  NormalizedForecast,
  PrecipType,
  ProviderAdapter,
  SkyCondition,
  WeatherAlert,
  WeatherProviderId,
} from '../../types';
import { describeWeather } from '../../utils/wmo';
import { HttpError, parseRetryAfter } from '../http';

export type ByokLocation = ForecastLocation;
export type ByokOptions = FetchForecastOptions;
export type ByokAdapter = ProviderAdapter;

export class ProviderHttpError extends HttpError {
  constructor(status: number, message: string, retryAfterMs: number | null = null) {
    super(status, message, retryAfterMs);
    this.name = 'ProviderHttpError';
  }
}

export function requireKey(value: string | undefined, providerName: string): string {
  const key = value?.trim();
  if (!key) throw new Error(`Missing API key for ${providerName}`);
  return key;
}

/** GET JSON with friendly errors. Never includes the key/URL in the thrown message. */
export async function fetchJson<T>(url: string, providerName: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new Error(`${providerName}: network error`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as { message?: string; error?: { message?: string } | string };
      const raw = typeof body.error === 'string' ? body.error : body.error?.message ?? body.message ?? '';
      detail = typeof raw === 'string' ? raw.slice(0, 140) : '';
    } catch {
      /* ignore */
    }
    let msg: string;
    if (res.status === 401 || res.status === 403) msg = 'API key rejected (unauthorized)';
    else if (res.status === 429) msg = 'Quota exceeded (HTTP 429)';
    else msg = `HTTP ${res.status}`;
    throw new ProviderHttpError(
      res.status,
      `${providerName}: ${msg}${detail ? ` — ${detail}` : ''}`,
      parseRetryAfter(res.headers?.get?.('Retry-After')),
    );
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Time helpers (timezone-safe; never rely on the browser timezone)
// ---------------------------------------------------------------------------

const fmtCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
    } catch {
      f = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
    }
    fmtCache.set(tz, f);
  }
  return f;
}

/** Epoch ms → local ISO `YYYY-MM-DDTHH:mm` in `tz`. */
export function localIsoFromEpoch(ms: number, tz: string): string {
  const parts = partsFormatter(tz).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

/** UTC offset (seconds) of `tz` at instant `ms`. */
export function offsetSecondsAt(ms: number, tz: string): number {
  const iso = localIsoFromEpoch(ms, tz);
  const asUtc = Date.UTC(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
    Number(iso.slice(11, 13)),
    Number(iso.slice(14, 16)),
  );
  const floored = Math.floor(ms / 60000) * 60000;
  return Math.round((asUtc - floored) / 60000) * 60;
}

/** Local ISO (`YYYY-MM-DDTHH:mm`) + offset → epoch ms. */
export function epochFromLocalIso(iso: string, offsetSeconds: number): number {
  const ms = Date.UTC(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
    Number(iso.slice(11, 13) || 0),
    Number(iso.slice(14, 16) || 0),
  );
  return ms - offsetSeconds * 1000;
}

/** Local ISO truncated to the hour: `YYYY-MM-DDTHH:00`. */
export function toHourIso(localIso: string): string {
  return `${localIso.slice(0, 13)}:00`;
}

export function resolveTimezone(loc: ByokLocation, providerTz?: string | null): string {
  const candidate = providerTz || loc.timezone;
  if (candidate) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: candidate });
      return candidate;
    } catch {
      /* fall through */
    }
  }
  return 'UTC';
}

/** Parse `07:12 AM` (WeatherAPI astro) on `date` → `YYYY-MM-DDTHH:mm`. */
export function parseAmPm(date: string, text: string | undefined | null): string | null {
  if (!text) return null;
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  return `${date}T${String(h).padStart(2, '0')}:${m[2]}`;
}

// ---------------------------------------------------------------------------
// Numeric helpers
// ---------------------------------------------------------------------------

export const msToKmh = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v * 3.6 : null;

export function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function numOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function clampPct(v: number | null): number | null {
  if (v == null) return null;
  return Math.max(0, Math.min(100, Math.round(v)));
}

/** Fractions 0..1 → 0..100, leave >1 values as already-percent. */
export function fracToPct(v: unknown): number | null {
  const n = num(v);
  if (n == null) return null;
  return clampPct(n <= 1 ? n * 100 : n);
}

export function precipTypeFrom(rainMm: number, snowMm: number, codeType: PrecipType): PrecipType {
  if (rainMm > 0 && snowMm > 0) return 'mixed';
  if (snowMm > 0) return 'snow';
  if (rainMm > 0) return 'rain';
  return codeType;
}

// ---------------------------------------------------------------------------
// Point builders
// ---------------------------------------------------------------------------

export interface Described {
  label: string;
  iconId: string;
  sky: SkyCondition;
  precipType: PrecipType;
}

export function describe(code: number, isDay: boolean, cloudPct: number | null): Described {
  const d = describeWeather(code, isDay, cloudPct ?? undefined);
  return { label: d.label, iconId: d.iconId, sky: d.sky, precipType: d.precipType };
}

export interface HourlyInput {
  epochMs: number;
  tz: string;
  tempC: number;
  feelsLikeC?: number | null;
  wmo: number;
  isDay: boolean;
  precipMm?: number | null;
  rainMm?: number | null;
  snowMm?: number | null;
  precipProbPct?: number | null;
  windSpeedKmh?: number | null;
  windGustKmh?: number | null;
  windDirDeg?: number | null;
  humidityPct?: number | null;
  dewPointC?: number | null;
  pressureHpa?: number | null;
  visibilityKm?: number | null;
  uvIndex?: number | null;
  cloudCoverPct?: number | null;
}

export function buildHourly(h: HourlyInput): HourlyPoint {
  const d = describe(h.wmo, h.isDay, h.cloudCoverPct ?? null);
  const speed = Math.max(0, h.windSpeedKmh ?? 0);
  const gust = Math.max(speed, h.windGustKmh ?? speed);
  const precip = Math.max(0, h.precipMm ?? (h.rainMm ?? 0) + (h.snowMm ?? 0));
  return {
    time: toHourIso(localIsoFromEpoch(h.epochMs, h.tz)),
    epochMs: h.epochMs,
    tempC: h.tempC,
    feelsLikeC: h.feelsLikeC ?? null,
    weatherCode: h.wmo,
    iconId: d.iconId,
    isDay: h.isDay,
    precipMm: precip,
    precipProbPct: clampPct(h.precipProbPct ?? null),
    precipType: precipTypeFrom(h.rainMm ?? 0, h.snowMm ?? 0, precip > 0 ? d.precipType : 'none'),
    windSpeedKmh: speed,
    windGustKmh: gust,
    windDirDeg: h.windDirDeg ?? null,
    humidityPct: clampPct(h.humidityPct ?? null),
    dewPointC: h.dewPointC ?? null,
    pressureHpa: h.pressureHpa ?? null,
    visibilityKm: h.visibilityKm ?? null,
    uvIndex: h.uvIndex ?? null,
    cloudCoverPct: clampPct(h.cloudCoverPct ?? null),
  };
}

export interface DailyInput {
  date: string;
  wmo: number;
  tempMinC: number;
  tempMaxC: number;
  sunrise?: string | null;
  sunset?: string | null;
  precipSumMm?: number | null;
  rainMm?: number | null;
  snowMm?: number | null;
  precipProbMaxPct?: number | null;
  windSpeedMaxKmh?: number | null;
  windGustMaxKmh?: number | null;
  windDirDominantDeg?: number | null;
  uvIndexMax?: number | null;
  cloudCoverPct?: number | null;
}

export function buildDaily(d: DailyInput): DailyPoint {
  const desc = describe(d.wmo, true, d.cloudCoverPct ?? null);
  const precip = Math.max(0, d.precipSumMm ?? (d.rainMm ?? 0) + (d.snowMm ?? 0));
  const maxWind = Math.max(0, d.windSpeedMaxKmh ?? 0);
  return {
    date: d.date,
    weatherCode: d.wmo,
    iconId: desc.iconId,
    conditionLabel: desc.label,
    tempMinC: Math.min(d.tempMinC, d.tempMaxC),
    tempMaxC: Math.max(d.tempMinC, d.tempMaxC),
    sunrise: d.sunrise ?? null,
    sunset: d.sunset ?? null,
    precipSumMm: precip,
    precipProbMaxPct: clampPct(d.precipProbMaxPct ?? null),
    precipType: precipTypeFrom(d.rainMm ?? 0, d.snowMm ?? 0, precip > 0 ? desc.precipType : 'none'),
    windSpeedMinKmh: 0,
    windSpeedMaxKmh: maxWind,
    windGustMaxKmh: Math.max(maxWind, d.windGustMaxKmh ?? maxWind),
    windDirDominantDeg: d.windDirDominantDeg ?? null,
    uvIndexMax: d.uvIndexMax ?? null,
  };
}

/**
 * Derive per-day wind min/max (spec §7.1: from that day's hourly) and fill the
 * daily precip/UV/prob fallbacks from hourly when the provider's daily is thin.
 */
export function finalizeDaily(daily: DailyPoint[], hourly: HourlyPoint[]): DailyPoint[] {
  const byDate = new Map<string, HourlyPoint[]>();
  for (const h of hourly) {
    const k = h.time.slice(0, 10);
    const arr = byDate.get(k);
    if (arr) arr.push(h);
    else byDate.set(k, [h]);
  }
  return daily.map((d) => {
    const hours = byDate.get(d.date);
    if (!hours || hours.length < 6) {
      // Not enough hourly coverage: use a sensible fallback range.
      return { ...d, windSpeedMinKmh: Math.min(d.windSpeedMinKmh || d.windSpeedMaxKmh * 0.4, d.windSpeedMaxKmh) };
    }
    const speeds = hours.map((h) => h.windSpeedKmh);
    const min = Math.min(...speeds);
    const max = Math.max(...speeds);
    const gust = Math.max(...hours.map((h) => h.windGustKmh));
    const fullDay = hours.length >= 20;
    const uvs = hours.map((h) => h.uvIndex).filter((v): v is number => v != null);
    return {
      ...d,
      windSpeedMinKmh: fullDay ? min : Math.min(min, d.windSpeedMaxKmh),
      windSpeedMaxKmh: fullDay ? max : Math.max(max, d.windSpeedMaxKmh),
      windGustMaxKmh: Math.max(d.windGustMaxKmh, gust, fullDay ? max : d.windSpeedMaxKmh),
      uvIndexMax: d.uvIndexMax ?? (uvs.length ? Math.max(...uvs) : null),
    };
  });
}

/** `pressure(now) - pressure(now-3h)` → rising / falling / steady (spec §6.3). */
export function pressureTrendFrom(
  hourly: HourlyPoint[],
  nowMs: number,
  history?: { nowHpa: number | null; pastHpa: number | null },
): CurrentWeather['pressureTrend'] {
  let nowP: number | null = history?.nowHpa ?? null;
  let pastP: number | null = history?.pastHpa ?? null;
  if (nowP == null || pastP == null) {
    // Providers here only give future hours; use now → +3h as a forecast trend.
    const idx = hourly.findIndex((h) => h.epochMs > nowMs - 3_600_000);
    if (idx < 0) return null;
    const a = hourly[idx]?.pressureHpa ?? null;
    const b = hourly[idx + 3]?.pressureHpa ?? null;
    if (a == null || b == null) return null;
    nowP = b;
    pastP = a;
  }
  const diff = nowP - pastP;
  if (diff > 1) return 'rising';
  if (diff < -1) return 'falling';
  return 'steady';
}

export interface CurrentInput {
  observedMs: number;
  tz: string;
  tempC: number;
  feelsLikeC?: number | null;
  wmo: number;
  isDay: boolean;
  cloudCoverPct?: number | null;
  humidityPct?: number | null;
  dewPointC?: number | null;
  pressureHpa?: number | null;
  visibilityKm?: number | null;
  uvIndex?: number | null;
  windSpeedKmh?: number | null;
  windGustKmh?: number | null;
  windDirDeg?: number | null;
  precipMm?: number | null;
  rainMm?: number | null;
  snowMm?: number | null;
}

export function buildCurrent(c: CurrentInput, hourly: HourlyPoint[]): CurrentWeather {
  const d = describe(c.wmo, c.isDay, c.cloudCoverPct ?? null);
  const speed = Math.max(0, c.windSpeedKmh ?? 0);
  const precip = Math.max(0, c.precipMm ?? (c.rainMm ?? 0) + (c.snowMm ?? 0));
  return {
    observedAt: localIsoFromEpoch(c.observedMs, c.tz),
    tempC: c.tempC,
    feelsLikeC: c.feelsLikeC ?? c.tempC,
    isDay: c.isDay,
    weatherCode: c.wmo,
    conditionLabel: d.label,
    iconId: d.iconId,
    skyCondition: d.sky,
    cloudCoverPct: clampPct(c.cloudCoverPct ?? null),
    humidityPct: clampPct(c.humidityPct ?? null),
    dewPointC: c.dewPointC ?? null,
    pressureHpa: c.pressureHpa ?? null,
    pressureTrend: pressureTrendFrom(hourly, c.observedMs),
    visibilityKm: c.visibilityKm ?? null,
    uvIndex: c.uvIndex ?? null,
    windSpeedKmh: speed,
    windGustKmh: Math.max(speed, c.windGustKmh ?? speed),
    windDirDeg: c.windDirDeg ?? null,
    precipMm: precip,
    precipType: precipTypeFrom(c.rainMm ?? 0, c.snowMm ?? 0, precip > 0 ? d.precipType : 'none'),
  };
}

/** Keep daily rows from today (location tz) onward, max 10. */
export function trimDaily(daily: DailyPoint[], nowMs: number, tz: string): DailyPoint[] {
  const today = localIsoFromEpoch(nowMs, tz).slice(0, 10);
  const seen = new Set<string>();
  return daily
    .filter((d) => {
      if (d.date < today || seen.has(d.date)) return false;
      seen.add(d.date);
      return true;
    })
    .slice(0, 10);
}

/** Today 00:00 onward (local), sorted, de-duplicated by hour. */
export function trimHourly(hourly: HourlyPoint[], nowMs: number, tz: string): HourlyPoint[] {
  const today = localIsoFromEpoch(nowMs, tz).slice(0, 10);
  const seen = new Set<string>();
  return hourly
    .filter((h) => h.time.slice(0, 10) >= today)
    .sort((a, b) => a.epochMs - b.epochMs)
    .filter((h) => {
      if (seen.has(h.time)) return false;
      seen.add(h.time);
      return true;
    });
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

/** Map CAP / provider severities and coloured warning wording onto our 4 levels. */
export function mapSeverity(severity: string | null | undefined, text = ''): AlertSeverity {
  const s = (severity ?? '').toLowerCase();
  if (s === 'extreme') return 'red';
  if (s === 'severe') return 'orange';
  if (s === 'moderate') return 'yellow';
  if (s === 'minor') return 'advisory';
  const t = `${s} ${text}`.toLowerCase();
  if (/\bred\b|extreme/.test(t)) return 'red';
  if (/\borange\b|\bamber\b|severe/.test(t)) return 'orange';
  if (/\byellow\b|moderate/.test(t)) return 'yellow';
  if (/warning/.test(t)) return 'orange';
  if (/watch/.test(t)) return 'yellow';
  return 'advisory';
}

const SEVERITY_WORD: Record<AlertSeverity, string> = {
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  advisory: 'Advisory',
};

export function buildAlert(a: {
  id: string;
  severity: AlertSeverity;
  event: string;
  headline?: string | null;
  description?: string | null;
  instruction?: string | null;
  sender?: string | null;
  effectiveMs?: number | null;
  expiresMs?: number | null;
  effectiveIso?: string | null;
  expiresIso?: string | null;
  url?: string | null;
}): WeatherAlert {
  const event = a.event.trim() || 'Weather';
  const headline =
    a.headline?.trim() ||
    (a.severity === 'advisory' ? `${event} Advisory` : `${SEVERITY_WORD[a.severity]} Warning for ${event}`);
  const toIso = (ms?: number | null, iso?: string | null) =>
    iso ? iso : ms != null && Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  return {
    id: a.id,
    severity: a.severity,
    event,
    headline,
    description: (a.description ?? '').trim(),
    instruction: a.instruction?.trim() || null,
    sender: a.sender?.trim() || 'Provider',
    effectiveAt: toIso(a.effectiveMs, a.effectiveIso),
    expiresAt: toIso(a.expiresMs, a.expiresIso),
    url: a.url && /^https?:\/\//i.test(a.url) ? a.url : null,
  };
}

/** Drop expired alerts; never synthesize any. */
export function activeAlerts(alerts: WeatherAlert[], nowMs: number): WeatherAlert[] {
  return alerts.filter((a) => !a.expiresAt || Date.parse(a.expiresAt) > nowMs);
}

// ---------------------------------------------------------------------------
// Envelope
// ---------------------------------------------------------------------------

export function envelope(args: {
  providerId: WeatherProviderId;
  providerLabel: string;
  attributionText: string;
  attributionUrl: string;
  fallbackNote: string | null;
  loc: ByokLocation;
  tz: string;
  nowMs: number;
  detail: 'summary' | 'full';
  current: CurrentWeather;
  hourly: HourlyPoint[];
  daily: DailyPoint[];
  alerts: WeatherAlert[];
}): NormalizedForecast {
  return {
    providerId: args.providerId,
    providerLabel: args.providerLabel,
    attributionText: args.attributionText,
    attributionUrl: args.attributionUrl,
    fallbackNote: args.fallbackNote,
    lat: args.loc.lat,
    lon: args.loc.lon,
    timezone: args.tz,
    utcOffsetSeconds: offsetSecondsAt(args.nowMs, args.tz),
    fetchedAt: args.nowMs,
    detailLevel: args.detail,
    current: args.current,
    hourly: args.hourly,
    daily: args.daily,
    alerts: activeAlerts(args.alerts, args.nowMs),
    airQuality: null,
  };
}

/** Sun is up at `ms` given that day's sunrise/sunset local ISO strings. */
export function isDayAt(localIso: string, sunrise: string | null, sunset: string | null): boolean {
  if (!sunrise || !sunset) {
    const h = Number(localIso.slice(11, 13));
    return h >= 7 && h < 19;
  }
  const t = localIso.slice(11, 16);
  return t >= sunrise.slice(11, 16) && t < sunset.slice(11, 16);
}
