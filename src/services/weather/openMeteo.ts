// Open-Meteo provider (SPEC §6.3): 8 built-in models/blends, batching, multi-model key suffixes,
// UV supplement, past_days=1, summary vs full detail.
import type {
  CurrentWeather,
  DailyPoint,
  ForecastLocation,
  HourlyPoint,
  NormalizedForecast,
  PrecipType,
  WeatherProviderId,
} from '../../types';
import {
  stitchHybrid,
  stitchShorterModel,
  supplementAifs,
  supplementNulls,
  type RawBlock,
  type RawModelData,
  type RawValue,
} from '../../utils/stitch';
import { addDays, localNowIso } from '../../utils/time';
import { HttpError, parseRetryAfter } from '../http';
import { describeWeather, precipTypeFromAmounts } from '../../utils/wmo';
import type { OpenMeteoModel } from './types';

export const OPEN_METEO_FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const OPEN_METEO_ATTRIBUTION = 'Weather data by Open-Meteo.com (CC BY 4.0)';
export const OPEN_METEO_ATTRIBUTION_URL = 'https://open-meteo.com/';

const FULL_CURRENT = [
  'temperature_2m',
  'apparent_temperature',
  'is_day',
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'weather_code',
  'cloud_cover',
  'pressure_msl',
  'relative_humidity_2m',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
];
const FULL_HOURLY = [
  'temperature_2m',
  'apparent_temperature',
  'relative_humidity_2m',
  'dew_point_2m',
  'precipitation_probability',
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'weather_code',
  'pressure_msl',
  'cloud_cover',
  'visibility',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'is_day',
  'uv_index',
];
const FULL_DAILY = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'sunrise',
  'sunset',
  'precipitation_sum',
  'rain_sum',
  'snowfall_sum',
  'precipitation_probability_max',
  'wind_speed_10m_max',
  'wind_gusts_10m_max',
  'wind_direction_10m_dominant',
  'uv_index_max',
];
const SUMMARY_CURRENT = [
  'temperature_2m',
  'apparent_temperature',
  'is_day',
  'precipitation',
  'weather_code',
  'cloud_cover',
  'wind_speed_10m',
  'wind_gusts_10m',
];
const SUMMARY_DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'sunrise', 'sunset'];

type Blend = 'single' | 'shorter' | 'hybrid' | 'aifs';

export interface ProviderPlan {
  label: string;
  models: OpenMeteoModel[]; // first = primary
  blend: Blend;
  uvSupplement: boolean; // parallel best_match UV request (models known to return null UV)
}

export const OPEN_METEO_PLANS: Record<string, ProviderPlan> = {
  'openmeteo:ecmwf_ifs': { label: 'ECMWF IFS (Open-Meteo)', models: ['ecmwf_ifs'], blend: 'single', uvSupplement: true },
  'openmeteo:best_match': { label: 'Best Match (Open-Meteo)', models: ['best_match'], blend: 'single', uvSupplement: false },
  'openmeteo:gfs_seamless': { label: 'NOAA GFS (Open-Meteo)', models: ['gfs_seamless'], blend: 'single', uvSupplement: false },
  'openmeteo:icon_seamless': {
    label: 'DWD ICON (Open-Meteo)',
    models: ['icon_seamless', 'ecmwf_ifs'],
    blend: 'shorter',
    uvSupplement: false,
  },
  'openmeteo:meteoswiss': {
    label: 'MeteoSwiss ICON-CH (Open-Meteo)',
    models: ['meteoswiss_icon_seamless', 'ecmwf_ifs'],
    blend: 'shorter',
    uvSupplement: false,
  },
  'openmeteo:ukmo_seamless': {
    label: 'UK Met Office (Open-Meteo)',
    models: ['ukmo_seamless', 'ecmwf_ifs'],
    blend: 'shorter',
    uvSupplement: false,
  },
  'openmeteo:hybrid_tr_eu': {
    label: 'ICON-EU + ECMWF IFS (Open-Meteo)',
    models: ['icon_eu', 'ecmwf_ifs'],
    blend: 'hybrid',
    uvSupplement: false,
  },
  'openmeteo:ecmwf_aifs': {
    label: 'ECMWF AIFS (Open-Meteo)',
    models: ['ecmwf_aifs025_single', 'ecmwf_ifs'],
    blend: 'aifs',
    uvSupplement: true,
  },
};

const MODEL_SHORT_LABEL: Record<string, string> = {
  icon_seamless: 'DWD ICON',
  meteoswiss_icon_seamless: 'MeteoSwiss',
  ukmo_seamless: 'UK Met Office',
};

export function isOpenMeteoProvider(id: WeatherProviderId): boolean {
  return id in OPEN_METEO_PLANS;
}

// ---------------------------------------------------------------------------
// Response parsing helpers
// ---------------------------------------------------------------------------

/** Rule 1: one coordinate → object, ≥ 2 → array. Throws on `{error: true, reason}` payloads. */
export function normalizeItems(raw: unknown): Record<string, unknown>[] {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as { error?: unknown }).error) {
    throw new Error(`Open-Meteo: ${String((raw as { reason?: unknown }).reason ?? 'request failed')}`);
  }
  const items = Array.isArray(raw) ? raw : [raw];
  return items.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
}

/**
 * Rule 2: with ≥ 2 models every variable key is suffixed with the model name
 * (`temperature_2m_icon_eu`). Falls back to the unsuffixed key (Open-Meteo leaves
 * `current` unsuffixed in multi-model calls).
 */
export function readField<T = RawValue>(obj: Record<string, unknown> | null | undefined, key: string, model: string, isMultiModel: boolean): T | undefined {
  if (!obj) return undefined;
  if (isMultiModel) {
    const suffixed = obj[`${key}_${model}`];
    if (suffixed !== undefined) return suffixed as T;
  }
  return obj[key] as T | undefined;
}

function readBlock(src: unknown, vars: string[], model: string, multi: boolean): RawBlock | null {
  if (!src || typeof src !== 'object') return null;
  const obj = src as Record<string, unknown>;
  const time = obj.time;
  if (!Array.isArray(time)) return null;
  const values: Record<string, RawValue[]> = {};
  for (const v of vars) {
    const arr = readField<unknown>(obj, v, model, multi);
    values[v] = Array.isArray(arr) ? (arr as RawValue[]).map((x) => (x === undefined ? null : x)) : new Array(time.length).fill(null);
  }
  return { time: time as string[], values };
}

function readCurrent(src: unknown, vars: string[], model: string, multi: boolean): Record<string, RawValue> | null {
  if (!src || typeof src !== 'object') return null;
  const obj = src as Record<string, unknown>;
  const out: Record<string, RawValue> = { time: (obj.time as string) ?? null };
  for (const v of vars) {
    const x = readField<unknown>(obj, v, model, multi);
    out[v] = typeof x === 'number' || typeof x === 'string' ? x : null;
  }
  return out;
}

/** Extracts one model's (unsuffixed) data from a response item. */
export function extractModel(
  item: Record<string, unknown>,
  model: string,
  isMultiModel: boolean,
  vars: { current: string[]; hourly: string[]; daily: string[] },
): RawModelData {
  return {
    latitude: Number(item.latitude),
    longitude: Number(item.longitude),
    timezone: String(item.timezone ?? 'UTC'),
    utcOffsetSeconds: Number(item.utc_offset_seconds ?? 0),
    current: vars.current.length ? readCurrent(item.current, vars.current, model, isMultiModel) : null,
    hourly: vars.hourly.length ? readBlock(item.hourly, vars.hourly, model, isMultiModel) : null,
    daily: vars.daily.length ? readBlock(item.daily, vars.daily, model, isMultiModel) : null,
  };
}

const num = (v: RawValue | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: RawValue | undefined): string | null => (typeof v === 'string' && v ? v : null);

function hourPrecipType(rain: number | null, showers: number | null, snow: number | null, fallback: PrecipType): PrecipType {
  const r = (rain ?? 0) + (showers ?? 0);
  return precipTypeFromAmounts(r, snow, fallback);
}

/** Converts merged raw data → NormalizedForecast (alerts/airQuality left empty; attached later). */
export function toNormalized(
  data: RawModelData,
  meta: { providerId: WeatherProviderId; providerLabel: string; fallbackNote: string | null; detail: 'summary' | 'full'; fetchedAt: number },
): NormalizedForecast {
  const tz = data.timezone || 'UTC';
  const curRaw = data.current;
  const off = Number.isFinite(data.utcOffsetSeconds) ? data.utcOffsetSeconds : 0;
  // Open-Meteo labels EVERY timestamp of a response with one fixed offset (the city's offset at
  // request time, `utc_offset_seconds`) — verified live: NYC on 2026-11-01 comes back as GMT-5 for
  // the whole series. So the true instant is `label − offset`; we then relabel to the real wall
  // clock of the city's IANA zone (identity unless a DST change falls inside the window).
  const epochOf = (iso: string): number => fixedOffsetEpoch(iso, off);
  const relabel = (iso: string): string => localNowIso(fixedOffsetEpoch(iso, off), tz);
  const rawNow = str(curRaw?.time ?? null);
  const nowIso = rawNow ? relabel(rawNow) : localNowIso(meta.fetchedAt, tz);
  const today = nowIso.slice(0, 10);
  const keepFrom = `${addDays(today, -1)}T18:00`;

  // ---- hourly
  const hourly: HourlyPoint[] = [];
  const hb = data.hourly;
  if (hb) {
    const v = (k: string, i: number) => num(hb.values[k]?.[i]);
    for (let i = 0; i < hb.time.length; i++) {
      const rawTime = hb.time[i];
      const tempC = v('temperature_2m', i);
      if (tempC == null || typeof rawTime !== 'string') continue;
      const epochMs = epochOf(rawTime);
      const time = localNowIso(epochMs, tz);
      if (time < keepFrom) continue;
      const isDay = v('is_day', i) !== 0;
      const code = v('weather_code', i) ?? 3;
      const cc = v('cloud_cover', i);
      const desc = describeWeather(code, isDay, cc);
      const speed = Math.max(0, v('wind_speed_10m', i) ?? 0);
      const gust = Math.max(speed, v('wind_gusts_10m', i) ?? speed);
      const vis = v('visibility', i);
      hourly.push({
        time,
        epochMs,
        tempC,
        feelsLikeC: v('apparent_temperature', i),
        weatherCode: code,
        iconId: desc.iconId,
        isDay,
        precipMm: Math.max(0, v('precipitation', i) ?? 0),
        precipProbPct: v('precipitation_probability', i),
        precipType: hourPrecipType(v('rain', i), v('showers', i), v('snowfall', i), desc.precipType),
        windSpeedKmh: speed,
        windGustKmh: gust,
        windDirDeg: v('wind_direction_10m', i),
        humidityPct: v('relative_humidity_2m', i),
        dewPointC: v('dew_point_2m', i),
        pressureHpa: v('pressure_msl', i),
        visibilityKm: vis == null ? null : vis / 1000,
        uvIndex: v('uv_index', i),
        cloudCoverPct: cc,
      });
    }
  }

  const nowHourPrefix = nowIso.slice(0, 13);
  let curIdx = hourly.findIndex((h) => h.time.slice(0, 13) === nowHourPrefix);
  if (curIdx < 0) {
    curIdx = hourly.findIndex((h) => h.time > nowIso);
    curIdx = curIdx > 0 ? curIdx - 1 : curIdx;
  }
  const curHour = curIdx >= 0 ? hourly[curIdx] : undefined;

  // ---- daily
  const daily: DailyPoint[] = [];
  const db = data.daily;
  if (db) {
    const v = (k: string, i: number) => num(db.values[k]?.[i]);
    for (let i = 0; i < db.time.length && daily.length < 10; i++) {
      const date = db.time[i];
      if (date < today) continue;
      const hours = hourly.filter((h) => h.time.slice(0, 10) === date);
      let tMax = v('temperature_2m_max', i);
      let tMin = v('temperature_2m_min', i);
      if ((tMax == null || tMin == null) && hours.length) {
        tMax = Math.max(...hours.map((h) => h.tempC));
        tMin = Math.min(...hours.map((h) => h.tempC));
      }
      if (tMax == null || tMin == null) continue;
      const code = v('weather_code', i) ?? 3;
      const desc = describeWeather(code, true);
      const speeds = hours.map((h) => h.windSpeedKmh);
      const dMax = v('wind_speed_10m_max', i);
      const gusts = hours.map((h) => h.windGustKmh);
      const windMax = speeds.length >= 12 ? Math.max(...speeds) : (dMax ?? (speeds.length ? Math.max(...speeds) : 0));
      const windMin = speeds.length ? Math.min(...speeds) : 0;
      const gustMax = Math.max(windMax, v('wind_gusts_10m_max', i) ?? 0, gusts.length ? Math.max(...gusts) : 0);
      const rainSum = v('rain_sum', i);
      const snowSum = v('snowfall_sum', i);
      let precipSum = v('precipitation_sum', i);
      if (precipSum == null && hours.length) precipSum = hours.reduce((a, h) => a + h.precipMm, 0);
      const probs = hours.map((h) => h.precipProbPct).filter((x): x is number => x != null);
      const sun = normalizeSunEvents(date, str(db.values.sunrise?.[i]), str(db.values.sunset?.[i]), relabel);
      daily.push({
        date,
        weatherCode: code,
        iconId: desc.iconId,
        conditionLabel: desc.label,
        tempMinC: tMin,
        tempMaxC: tMax,
        sunrise: sun.sunrise,
        sunset: sun.sunset,
        ...(sun.polar ? { polar: sun.polar } : {}),
        precipSumMm: Math.max(0, precipSum ?? 0),
        precipProbMaxPct: v('precipitation_probability_max', i) ?? (probs.length ? Math.max(...probs) : null),
        precipType: precipTypeFromAmounts(rainSum, snowSum, desc.precipType),
        windSpeedMinKmh: windMin,
        windSpeedMaxKmh: windMax,
        windGustMaxKmh: gustMax,
        windDirDominantDeg: v('wind_direction_10m_dominant', i),
        uvIndexMax: v('uv_index_max', i),
      });
    }
  }

  // ---- current
  const c = (k: string) => num(curRaw?.[k] ?? null);
  const tempC = c('temperature_2m') ?? curHour?.tempC ?? daily[0]?.tempMaxC ?? 0;
  const isDayRaw = c('is_day');
  const isDay = isDayRaw != null ? isDayRaw !== 0 : (curHour?.isDay ?? true);
  const code = c('weather_code') ?? curHour?.weatherCode ?? daily[0]?.weatherCode ?? 3;
  const cloud = c('cloud_cover') ?? curHour?.cloudCoverPct ?? null;
  const desc = describeWeather(code, isDay, cloud);
  const speed = Math.max(0, c('wind_speed_10m') ?? curHour?.windSpeedKmh ?? 0);
  const gust = Math.max(speed, c('wind_gusts_10m') ?? curHour?.windGustKmh ?? speed);
  const pressure = c('pressure_msl') ?? curHour?.pressureHpa ?? null;
  let pressureTrend: CurrentWeather['pressureTrend'] = null;
  if (curIdx >= 3) {
    const pNow = hourly[curIdx].pressureHpa;
    const pPrev = hourly[curIdx - 3].pressureHpa;
    if (pNow != null && pPrev != null) {
      const diff = pNow - pPrev;
      pressureTrend = diff > 1 ? 'rising' : diff < -1 ? 'falling' : 'steady';
    }
  }
  const current: CurrentWeather = {
    observedAt: nowIso.slice(0, 16),
    tempC,
    feelsLikeC: c('apparent_temperature') ?? curHour?.feelsLikeC ?? tempC,
    isDay,
    weatherCode: code,
    conditionLabel: desc.label,
    iconId: desc.iconId,
    skyCondition: desc.sky,
    cloudCoverPct: cloud,
    humidityPct: c('relative_humidity_2m') ?? curHour?.humidityPct ?? null,
    dewPointC: curHour?.dewPointC ?? null,
    pressureHpa: pressure,
    pressureTrend,
    visibilityKm: curHour?.visibilityKm ?? null,
    uvIndex: curHour?.uvIndex ?? null,
    windSpeedKmh: speed,
    windGustKmh: gust,
    windDirDeg: c('wind_direction_10m') ?? curHour?.windDirDeg ?? null,
    precipMm: Math.max(0, c('precipitation') ?? curHour?.precipMm ?? 0),
    precipType:
      curRaw && ('rain' in curRaw || 'snowfall' in curRaw)
        ? hourPrecipType(c('rain'), c('showers'), c('snowfall'), desc.precipType)
        : (curHour?.precipType ?? desc.precipType),
  };

  return {
    providerId: meta.providerId,
    providerLabel: meta.providerLabel,
    attributionText: OPEN_METEO_ATTRIBUTION,
    attributionUrl: OPEN_METEO_ATTRIBUTION_URL,
    fallbackNote: meta.fallbackNote,
    lat: data.latitude,
    lon: data.longitude,
    timezone: tz,
    utcOffsetSeconds: data.utcOffsetSeconds,
    fetchedAt: meta.fetchedAt,
    detailLevel: meta.detail,
    current,
    hourly,
    daily,
    alerts: [],
    airQuality: null,
  };
}

/** Epoch ms of an offset-less `YYYY-MM-DDTHH:mm` label written with a fixed UTC offset. */
export function fixedOffsetEpoch(iso: string, offsetSec: number): number {
  const ms = Date.UTC(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
    Number(iso.slice(11, 13)) || 0,
    Number(iso.slice(14, 16)) || 0,
  );
  return ms - offsetSec * 1000;
}

/**
 * Open-Meteo polar sentinels → nulls + a `polar` flag (verified live, Tromsø / Longyearbyen):
 * polar night = `sunrise === sunset === D T00:00`; midnight sun = `D T00:00` → `D+1 T00:00`.
 * Real events are relabelled to the city's wall clock.
 */
export function normalizeSunEvents(
  date: string,
  sunrise: string | null,
  sunset: string | null,
  relabel: (iso: string) => string = (s) => s,
): { sunrise: string | null; sunset: string | null; polar: 'day' | 'night' | null } {
  const midnight = `${date}T00:00`;
  if (sunrise && sunset && sunrise === sunset) return { sunrise: null, sunset: null, polar: 'night' };
  if (sunrise === midnight && sunset === `${addDays(date, 1)}T00:00`) return { sunrise: null, sunset: null, polar: 'day' };
  return { sunrise: sunrise ? relabel(sunrise) : null, sunset: sunset ? relabel(sunset) : null, polar: null };
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

const fix = (n: number) => (Math.round(n * 10000) / 10000).toString();

export async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const reason = body && typeof body === 'object' ? (body as { reason?: string }).reason : null;
    const label = res.status === 429 ? 'rate limit reached' : res.status >= 500 ? 'service unavailable' : '';
    throw new HttpError(
      res.status,
      `Open-Meteo ${res.status}${reason ? `: ${reason}` : label ? `: ${label}` : ''}`,
      parseRetryAfter(res.headers?.get?.('Retry-After')),
    );
  }
  return body;
}

export function buildForecastUrl(
  locs: Array<{ lat: number; lon: number }>,
  models: string[],
  detail: 'summary' | 'full',
  opts: { omitUv?: boolean } = {},
): string {
  const p = new URLSearchParams();
  p.set('latitude', locs.map((l) => fix(l.lat)).join(','));
  p.set('longitude', locs.map((l) => fix(l.lon)).join(','));
  p.set('models', models.join(','));
  if (detail === 'full') {
    p.set('current', FULL_CURRENT.join(','));
    // models with a known UV gap get UV from the parallel best_match call; don't ask twice (perf #103)
    p.set('hourly', (opts.omitUv ? FULL_HOURLY.filter((v) => v !== 'uv_index') : FULL_HOURLY).join(','));
    p.set('daily', (opts.omitUv ? FULL_DAILY.filter((v) => v !== 'uv_index_max') : FULL_DAILY).join(','));
    p.set('past_days', '1');
    p.set('forecast_days', '10');
  } else {
    p.set('current', SUMMARY_CURRENT.join(','));
    p.set('daily', SUMMARY_DAILY.join(','));
    p.set('forecast_days', '1');
  }
  p.set('temperature_unit', 'celsius');
  p.set('wind_speed_unit', 'kmh');
  p.set('precipitation_unit', 'mm');
  p.set('timezone', 'auto');
  return `${OPEN_METEO_FORECAST_URL}?${p.toString()}`;
}

function buildUvUrl(locs: Array<{ lat: number; lon: number }>): string {
  const p = new URLSearchParams();
  p.set('latitude', locs.map((l) => fix(l.lat)).join(','));
  p.set('longitude', locs.map((l) => fix(l.lon)).join(','));
  p.set('models', 'best_match');
  p.set('hourly', 'uv_index');
  p.set('daily', 'uv_index_max');
  p.set('timezone', 'auto');
  p.set('past_days', '1');
  p.set('forecast_days', '10');
  return `${OPEN_METEO_FORECAST_URL}?${p.toString()}`;
}

function anyNull(block: RawBlock | null, key: string): boolean {
  if (!block) return false;
  const temps = block.values.temperature_2m ?? [];
  const vals = block.values[key] ?? [];
  // only hours that actually exist (non-null temperature) count
  return block.time.some((_, i) => temps[i] != null && vals[i] == null);
}

/** Merges the raw model data of one response item according to the provider plan. */
export function mergeItem(
  item: Record<string, unknown>,
  plan: ProviderPlan,
  detail: 'summary' | 'full',
): { data: RawModelData; fallbackNote: string | null } {
  const vars =
    detail === 'full'
      ? { current: FULL_CURRENT, hourly: FULL_HOURLY, daily: FULL_DAILY }
      : { current: SUMMARY_CURRENT, hourly: [] as string[], daily: SUMMARY_DAILY };
  const multi = plan.models.length > 1;
  const primary = extractModel(item, plan.models[0], multi, vars);
  if (!multi) return { data: primary, fallbackNote: null };
  const fallback = extractModel(item, plan.models[1], multi, vars);
  const nowIso = str(primary.current?.time ?? null) ?? localNowIso(Date.now(), primary.timezone);
  switch (plan.blend) {
    case 'shorter':
      return stitchShorterModel(primary, fallback, {
        modelLabel: MODEL_SHORT_LABEL[plan.models[0]] ?? plan.models[0],
        todayDate: nowIso.slice(0, 10),
        totalDays: detail === 'full' ? 10 : 1,
      });
    case 'hybrid':
      return stitchHybrid(primary, fallback, nowIso);
    case 'aifs':
      return supplementAifs(primary, fallback);
    default:
      return { data: primary, fallbackNote: null };
  }
}

const CHUNK = 25;

/**
 * Batched fetch of many locations for one Open-Meteo provider in as few HTTP calls as possible.
 * Returns forecasts in input order.
 */
export async function fetchOpenMeteoBatch(
  locs: ForecastLocation[],
  providerId: WeatherProviderId,
  opts: { detail: 'summary' | 'full'; signal?: AbortSignal },
): Promise<NormalizedForecast[]> {
  const plan = OPEN_METEO_PLANS[providerId];
  if (!plan) throw new Error(`Unknown Open-Meteo provider ${providerId}`);
  const out: NormalizedForecast[] = [];
  for (let start = 0; start < locs.length; start += CHUNK) {
    const chunk = locs.slice(start, start + CHUNK);
    const wantUvParallel = opts.detail === 'full' && plan.uvSupplement;
    const [raw, uvRaw] = await Promise.all([
      getJson(buildForecastUrl(chunk, plan.models, opts.detail, { omitUv: wantUvParallel }), opts.signal),
      wantUvParallel ? getJson(buildUvUrl(chunk), opts.signal).catch(() => null) : Promise.resolve(null),
    ]);
    const items = normalizeItems(raw);
    if (items.length !== chunk.length) throw new Error('Open-Meteo: unexpected response length');
    const merged = items.map((it) => mergeItem(it, plan, opts.detail));
    let uvItems: Record<string, unknown>[] | null = null;
    if (uvRaw) {
      try {
        uvItems = normalizeItems(uvRaw);
      } catch {
        uvItems = null;
      }
    } else if (opts.detail === 'full' && merged.some((m) => anyNull(m.data.hourly, 'uv_index'))) {
      // models without a known gap: only supplement UV when some of it actually came back empty
      uvItems = await getJson(buildUvUrl(chunk), opts.signal)
        .then(normalizeItems)
        .catch(() => null);
    }
    const fetchedAt = Date.now();
    merged.forEach((m, i) => {
      let data = m.data;
      if (uvItems?.[i] && anyNull(data.hourly, 'uv_index')) {
        const uv = extractModel(uvItems[i], 'best_match', false, { current: [], hourly: ['uv_index'], daily: ['uv_index_max'] });
        data = supplementNulls(data, uv, ['uv_index'], ['uv_index_max']).data;
      }
      out.push(
        toNormalized(data, {
          providerId,
          providerLabel: plan.label,
          fallbackNote: m.fallbackNote,
          detail: opts.detail,
          fetchedAt,
        }),
      );
    });
  }
  return out;
}

export async function fetchOpenMeteoForecast(
  loc: ForecastLocation,
  providerId: WeatherProviderId,
  opts: { detail: 'summary' | 'full'; signal?: AbortSignal },
): Promise<NormalizedForecast> {
  const [f] = await fetchOpenMeteoBatch([loc], providerId, opts);
  return f;
}

const COMPARE_MODELS = [
  { model: 'ecmwf_ifs' as const, label: 'ECMWF IFS' },
  { model: 'icon_seamless' as const, label: 'DWD ICON' },
  { model: 'gfs_seamless' as const, label: 'NOAA GFS' },
];

/** 10-day daily rows for ECMWF IFS / ICON / GFS in a single multi-model call. */
export async function compareOpenMeteoModels(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<Array<{ model: 'ecmwf_ifs' | 'icon_seamless' | 'gfs_seamless'; label: string; days: DailyPoint[] }>> {
  const dailyVars = FULL_DAILY.filter((v) => v !== 'uv_index_max');
  const p = new URLSearchParams({
    latitude: fix(lat),
    longitude: fix(lon),
    models: COMPARE_MODELS.map((m) => m.model).join(','),
    daily: dailyVars.join(','),
    current: 'temperature_2m,is_day',
    timezone: 'auto',
    forecast_days: '10',
  });
  const raw = await getJson(`${OPEN_METEO_FORECAST_URL}?${p.toString()}`, signal);
  const [item] = normalizeItems(raw);
  const fetchedAt = Date.now();
  return COMPARE_MODELS.map(({ model, label }) => {
    const data = extractModel(item, model, true, { current: ['temperature_2m', 'is_day'], hourly: [], daily: dailyVars });
    const f = toNormalized(data, {
      providerId: 'openmeteo:ecmwf_ifs',
      providerLabel: label,
      fallbackNote: null,
      detail: 'summary',
      fetchedAt,
    });
    return { model, label, days: f.daily };
  });
}

// ---------------------------------------------------------------------------
// Wind grid for the animated wind map (SPEC §8.3)
// ---------------------------------------------------------------------------

export interface WindGridPoint {
  lat: number;
  lon: number;
  speedKmh: number;
  dirDeg: number;
  hourly?: { time: string[]; speedKmh: number[]; dirDeg: number[] };
}

/** One batched GET for a grid of points (current wind; optional 24 h hourly timeline). */
export async function fetchWindGrid(
  points: Array<{ lat: number; lon: number }>,
  opts: { hourly?: boolean; signal?: AbortSignal } = {},
): Promise<WindGridPoint[]> {
  if (!points.length) return [];
  const p = new URLSearchParams({
    latitude: points.map((x) => fix(x.lat)).join(','),
    longitude: points.map((x) => fix(x.lon)).join(','),
    current: 'wind_speed_10m,wind_direction_10m',
    wind_speed_unit: 'kmh',
    timezone: 'auto',
  });
  if (opts.hourly) {
    p.set('hourly', 'wind_speed_10m,wind_direction_10m');
    p.set('forecast_hours', '24');
  }
  const raw = await getJson(`${OPEN_METEO_FORECAST_URL}?${p.toString()}`, opts.signal);
  const items = normalizeItems(raw);
  return points.map((pt, i) => {
    const it = items[i] ?? {};
    const cur = (it.current ?? {}) as Record<string, unknown>;
    const res: WindGridPoint = {
      lat: pt.lat,
      lon: pt.lon,
      speedKmh: typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : 0,
      dirDeg: typeof cur.wind_direction_10m === 'number' ? cur.wind_direction_10m : 0,
    };
    const h = it.hourly as Record<string, unknown> | undefined;
    if (opts.hourly && h && Array.isArray(h.time)) {
      res.hourly = {
        time: h.time as string[],
        speedKmh: ((h.wind_speed_10m as Array<number | null>) ?? []).map((x) => x ?? 0),
        dirDeg: ((h.wind_direction_10m as Array<number | null>) ?? []).map((x) => x ?? 0),
      };
    }
    return res;
  });
}
