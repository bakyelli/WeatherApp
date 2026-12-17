/**
 * Tomorrow.io v4 adapter (BYOK, optional).
 * GET https://api.tomorrow.io/v4/weather/forecast?location={lat},{lon}&timesteps=1h,1d&units=metric&apikey=KEY
 * Horizon: ~120h hourly + 5–6 daily rows. Free tier is strictly capped at 25 calls/hour
 * (500/day), so this adapter keeps a local sliding-window guard and refuses to exceed it.
 * No alerts on the free tier → `alerts: []` (never synthesized).
 */
import type { HourlyPoint } from '../../types';
import {
  type ByokAdapter,
  buildCurrent,
  buildDaily,
  buildHourly,
  envelope,
  fetchJson,
  finalizeDaily,
  isDayAt,
  localIsoFromEpoch,
  msToKmh,
  num,
  ProviderHttpError,
  requireKey,
  resolveTimezone,
  trimDaily,
  trimHourly,
} from './byokCommon';

const NAME = 'Tomorrow.io';
const RATE_KEY = 'weather_tomorrow_calls_v1';
const HOURLY_CAP = 24; // keep one call of headroom under the 25/h hard cap

interface TmValues {
  temperature?: number;
  temperatureApparent?: number;
  humidity?: number;
  dewPoint?: number;
  precipitationProbability?: number;
  rainIntensity?: number;
  snowIntensity?: number;
  sleetIntensity?: number;
  freezingRainIntensity?: number;
  weatherCode?: number;
  windSpeed?: number;
  windGust?: number;
  windDirection?: number;
  pressureSeaLevel?: number;
  pressureSurfaceLevel?: number;
  visibility?: number;
  uvIndex?: number;
  cloudCover?: number;
}
interface TmDailyValues {
  temperatureMax?: number;
  temperatureMin?: number;
  precipitationProbabilityMax?: number;
  rainAccumulationSum?: number;
  rainAccumulationLweSum?: number;
  snowAccumulationLweSum?: number;
  snowAccumulationSum?: number;
  sleetAccumulationLweSum?: number;
  iceAccumulationSum?: number;
  windSpeedMax?: number;
  windGustMax?: number;
  windDirectionAvg?: number;
  uvIndexMax?: number;
  sunriseTime?: string;
  sunsetTime?: string;
  weatherCodeMax?: number;
  cloudCoverAvg?: number;
}
interface TmResponse {
  timelines?: {
    hourly?: Array<{ time: string; values: TmValues }>;
    daily?: Array<{ time: string; values: TmDailyValues }>;
  };
}

/** Tomorrow.io weatherCode (4-digit, or 5-digit with day/night suffix) → WMO. */
export function tomorrowCodeToWmo(code: number | undefined): number {
  if (code == null) return 3;
  const c = code >= 10000 ? Math.floor(code / 10) : code;
  switch (c) {
    case 1000:
      return 0;
    case 1100:
      return 1;
    case 1101:
      return 2;
    case 1102:
    case 1001:
      return 3;
    case 2000:
    case 2100:
      return 45;
    case 4000:
      return 53;
    case 4200:
      return 61;
    case 4001:
      return 63;
    case 4201:
      return 65;
    case 5001:
    case 5100:
      return 71;
    case 5000:
      return 73;
    case 5101:
      return 75;
    case 6000:
      return 56;
    case 6200:
      return 66;
    case 6001:
    case 6201:
    case 7000:
    case 7101:
    case 7102:
      return 67;
    case 8000:
      return 95;
    default:
      return 3;
  }
}

function checkRateLimit(nowMs: number): void {
  try {
    const raw = localStorage.getItem(RATE_KEY);
    const calls = (raw ? (JSON.parse(raw) as number[]) : []).filter((t) => nowMs - t < 3_600_000);
    if (calls.length >= HOURLY_CAP) {
      const waitMs = 3_600_000 - (nowMs - Math.min(...calls));
      const waitMin = Math.ceil(waitMs / 60000);
      throw new ProviderHttpError(429, `${NAME}: hourly cap (25/h) reached — try again in ${waitMin} min`, waitMs);
    }
    calls.push(nowMs);
    localStorage.setItem(RATE_KEY, JSON.stringify(calls));
  } catch (err) {
    if (err instanceof Error && err.message.startsWith(NAME)) throw err;
    /* storage unavailable: proceed */
  }
}

export const fetchTomorrowIo: ByokAdapter = async (loc, opts) => {
  const key = requireKey(opts.secrets.tomorrowApiKey, NAME);
  const nowMs = Date.now();
  checkRateLimit(nowMs);
  const url =
    `https://api.tomorrow.io/v4/weather/forecast?location=${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}` +
    `&timesteps=1h,1d&units=metric&apikey=${encodeURIComponent(key)}`;
  const raw = await fetchJson<TmResponse>(url, NAME, opts.signal);
  const tz = resolveTimezone(loc); // Tomorrow.io returns UTC timestamps only

  const toLocal = (iso: string | undefined) => {
    const ms = Date.parse(iso ?? '');
    return Number.isFinite(ms) ? localIsoFromEpoch(ms, tz) : null;
  };

  // Daily rows: timestamps are either 00:00Z or local 06:00 → resolve to the local calendar day.
  const dailyEntries = (raw.timelines?.daily ?? []).map((d) => {
    const ms = Date.parse(d.time);
    const iso = localIsoFromEpoch(ms, tz);
    const date = Number(iso.slice(11, 13)) >= 12 ? localIsoFromEpoch(ms + 12 * 3_600_000, tz).slice(0, 10) : iso.slice(0, 10);
    return { date, v: d.values };
  });
  const sunByDate = new Map(
    dailyEntries.map((d) => [d.date, { sunrise: toLocal(d.v.sunriseTime), sunset: toLocal(d.v.sunsetTime) }]),
  );

  const hourly: HourlyPoint[] = trimHourly(
    (raw.timelines?.hourly ?? [])
      .filter((h) => num(h.values.temperature) != null)
      .map((h) => {
        const v = h.values;
        const ms = Date.parse(h.time);
        const iso = localIsoFromEpoch(ms, tz);
        const sun = sunByDate.get(iso.slice(0, 10));
        const rain = (num(v.rainIntensity) ?? 0) + (num(v.freezingRainIntensity) ?? 0) + (num(v.sleetIntensity) ?? 0) / 2;
        const snow = (num(v.snowIntensity) ?? 0) + (num(v.sleetIntensity) ?? 0) / 2;
        return buildHourly({
          epochMs: ms,
          tz,
          tempC: v.temperature as number,
          feelsLikeC: num(v.temperatureApparent),
          wmo: tomorrowCodeToWmo(v.weatherCode),
          isDay: isDayAt(iso, sun?.sunrise ?? null, sun?.sunset ?? null),
          rainMm: rain,
          snowMm: snow,
          precipProbPct: num(v.precipitationProbability),
          windSpeedKmh: msToKmh(v.windSpeed),
          windGustKmh: msToKmh(v.windGust),
          windDirDeg: num(v.windDirection),
          humidityPct: num(v.humidity),
          dewPointC: num(v.dewPoint),
          pressureHpa: num(v.pressureSeaLevel) ?? num(v.pressureSurfaceLevel),
          visibilityKm: num(v.visibility),
          uvIndex: num(v.uvIndex),
          cloudCoverPct: num(v.cloudCover),
        });
      }),
    nowMs,
    tz,
  );

  const dailyRaw = dailyEntries
    .filter((d) => num(d.v.temperatureMax) != null && num(d.v.temperatureMin) != null)
    .map(({ date, v }) => {
      const sun = sunByDate.get(date);
      const rain = num(v.rainAccumulationLweSum) ?? num(v.rainAccumulationSum) ?? 0;
      const snow = (num(v.snowAccumulationLweSum) ?? 0) + (num(v.sleetAccumulationLweSum) ?? 0);
      return buildDaily({
        date,
        wmo: tomorrowCodeToWmo(v.weatherCodeMax),
        tempMinC: v.temperatureMin as number,
        tempMaxC: v.temperatureMax as number,
        sunrise: sun?.sunrise ?? null,
        sunset: sun?.sunset ?? null,
        rainMm: rain + (num(v.iceAccumulationSum) ?? 0),
        snowMm: snow,
        precipProbMaxPct: num(v.precipitationProbabilityMax),
        windSpeedMaxKmh: msToKmh(v.windSpeedMax),
        windGustMaxKmh: msToKmh(v.windGustMax),
        windDirDominantDeg: num(v.windDirectionAvg),
        uvIndexMax: num(v.uvIndexMax),
        cloudCoverPct: num(v.cloudCoverAvg),
      });
    });
  const daily = trimDaily(finalizeDaily(dailyRaw, hourly), nowMs, tz);

  // Current = the hourly row covering "now" (saves a separate realtime call under the 25/h cap).
  const nowPoint =
    [...hourly].reverse().find((h) => h.epochMs <= nowMs) ?? hourly.find((h) => h.epochMs > nowMs) ?? null;
  if (!nowPoint) throw new Error(`${NAME}: response contained no hourly data`);
  const current = buildCurrent(
    {
      observedMs: nowMs,
      tz,
      tempC: nowPoint.tempC,
      feelsLikeC: nowPoint.feelsLikeC,
      wmo: nowPoint.weatherCode,
      isDay: nowPoint.isDay,
      cloudCoverPct: nowPoint.cloudCoverPct,
      humidityPct: nowPoint.humidityPct,
      dewPointC: nowPoint.dewPointC,
      pressureHpa: nowPoint.pressureHpa,
      visibilityKm: nowPoint.visibilityKm,
      uvIndex: nowPoint.uvIndex,
      windSpeedKmh: nowPoint.windSpeedKmh,
      windGustKmh: nowPoint.windGustKmh,
      windDirDeg: nowPoint.windDirDeg,
      precipMm: nowPoint.precipMm,
      rainMm: nowPoint.precipType === 'snow' ? 0 : nowPoint.precipMm,
      snowMm: nowPoint.precipType === 'snow' ? nowPoint.precipMm : 0,
    },
    hourly,
  );

  return envelope({
    providerId: 'tomorrow_io',
    providerLabel: 'Tomorrow.io',
    attributionText: 'Weather data © Tomorrow.io',
    attributionUrl: 'https://www.tomorrow.io/weather-api/',
    fallbackNote: `${daily.length}-day forecast · 25 calls/hour cap`,
    loc,
    tz,
    nowMs,
    detail: opts.detail,
    current,
    hourly,
    daily,
    alerts: [],
  });
};
