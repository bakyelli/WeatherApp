/**
 * OpenWeatherMap One Call 3.0 adapter (BYOK, optional).
 * GET https://api.openweathermap.org/data/3.0/onecall?lat&lon&appid&units=metric&exclude=minutely
 * Horizon: 48 hourly + 8 daily rows (days 9–10 omitted; UI falls back to daily display for days 3–8).
 * Includes official alerts (`alerts[]`).
 */
import type { HourlyPoint, WeatherAlert } from '../../types';
import {
  type ByokAdapter,
  buildAlert,
  buildCurrent,
  buildDaily,
  buildHourly,
  envelope,
  fetchJson,
  finalizeDaily,
  fracToPct,
  localIsoFromEpoch,
  mapSeverity,
  msToKmh,
  num,
  requireKey,
  resolveTimezone,
  trimDaily,
  trimHourly,
} from './byokCommon';

const NAME = 'OpenWeatherMap';

interface OwmWeather { id?: number; icon?: string; description?: string }
interface OwmBase {
  dt: number;
  pressure?: number;
  humidity?: number;
  dew_point?: number;
  uvi?: number;
  clouds?: number;
  visibility?: number;
  wind_speed?: number;
  wind_deg?: number;
  wind_gust?: number;
  weather?: OwmWeather[];
}
interface OwmCurrent extends OwmBase {
  sunrise?: number;
  sunset?: number;
  temp: number;
  feels_like?: number;
  rain?: { '1h'?: number };
  snow?: { '1h'?: number };
}
interface OwmHour extends OwmBase {
  temp: number;
  feels_like?: number;
  pop?: number;
  rain?: { '1h'?: number };
  snow?: { '1h'?: number };
}
interface OwmDay extends OwmBase {
  sunrise?: number;
  sunset?: number;
  temp: { min: number; max: number };
  pop?: number;
  rain?: number;
  snow?: number;
}
interface OwmAlert {
  sender_name?: string;
  event?: string;
  start?: number;
  end?: number;
  description?: string;
  tags?: string[];
}
interface OwmResponse {
  timezone?: string;
  timezone_offset?: number;
  current?: OwmCurrent;
  hourly?: OwmHour[];
  daily?: OwmDay[];
  alerts?: OwmAlert[];
}

/** OWM condition id → closest WMO code. */
export function owmIdToWmo(id: number | undefined): number {
  if (id == null) return 3;
  if (id >= 200 && id < 300) return 95;
  if (id >= 300 && id < 400) {
    if (id === 300 || id === 310) return 51;
    if (id === 302 || id === 312 || id === 314) return 55;
    return 53;
  }
  if (id >= 500 && id < 600) {
    if (id === 500) return 61;
    if (id === 501) return 63;
    if (id >= 502 && id <= 504) return 65;
    if (id === 511) return 66;
    if (id === 520) return 80;
    if (id === 521) return 81;
    return 82;
  }
  if (id >= 600 && id < 700) {
    if (id === 600) return 71;
    if (id === 601) return 73;
    if (id === 602) return 75;
    if (id >= 611 && id <= 616) return 67;
    if (id === 622) return 86;
    return 85;
  }
  if (id === 781) return 99;
  if (id >= 700 && id < 800) return 45;
  if (id === 800) return 0;
  if (id === 801) return 1;
  if (id === 802) return 2;
  return 3;
}

const iconIsDay = (w: OwmWeather[] | undefined, fallback: boolean) => {
  const icon = w?.[0]?.icon;
  if (!icon) return fallback;
  return icon.endsWith('d');
};

export const fetchOwmOneCall: ByokAdapter = async (loc, opts) => {
  const key = requireKey(opts.secrets.openWeatherApiKey, NAME);
  const url =
    `https://api.openweathermap.org/data/3.0/onecall?lat=${loc.lat.toFixed(4)}&lon=${loc.lon.toFixed(4)}` +
    `&units=metric&exclude=minutely&appid=${encodeURIComponent(key)}`;
  const raw = await fetchJson<OwmResponse>(url, NAME, opts.signal);
  const nowMs = Date.now();
  const tz = resolveTimezone(loc, raw.timezone);

  const sunTimes = new Map<string, { sunrise: string | null; sunset: string | null }>();
  for (const d of raw.daily ?? []) {
    const date = localIsoFromEpoch(d.dt * 1000, tz).slice(0, 10);
    sunTimes.set(date, {
      sunrise: d.sunrise ? localIsoFromEpoch(d.sunrise * 1000, tz) : null,
      sunset: d.sunset ? localIsoFromEpoch(d.sunset * 1000, tz) : null,
    });
  }

  const hourly: HourlyPoint[] = trimHourly(
    (raw.hourly ?? []).map((h) =>
      buildHourly({
        epochMs: h.dt * 1000,
        tz,
        tempC: h.temp,
        feelsLikeC: num(h.feels_like),
        wmo: owmIdToWmo(h.weather?.[0]?.id),
        isDay: iconIsDay(h.weather, true),
        rainMm: num(h.rain?.['1h']) ?? 0,
        snowMm: num(h.snow?.['1h']) ?? 0,
        precipProbPct: fracToPct(h.pop),
        windSpeedKmh: msToKmh(h.wind_speed),
        windGustKmh: msToKmh(h.wind_gust),
        windDirDeg: num(h.wind_deg),
        humidityPct: num(h.humidity),
        dewPointC: num(h.dew_point),
        pressureHpa: num(h.pressure),
        visibilityKm: h.visibility != null ? h.visibility / 1000 : null,
        uvIndex: num(h.uvi),
        cloudCoverPct: num(h.clouds),
      }),
    ),
    nowMs,
    tz,
  );

  const dailyRaw = (raw.daily ?? []).map((d) => {
    const date = localIsoFromEpoch(d.dt * 1000, tz).slice(0, 10);
    const sun = sunTimes.get(date);
    return buildDaily({
      date,
      wmo: owmIdToWmo(d.weather?.[0]?.id),
      tempMinC: d.temp.min,
      tempMaxC: d.temp.max,
      sunrise: sun?.sunrise ?? null,
      sunset: sun?.sunset ?? null,
      rainMm: num(d.rain) ?? 0,
      snowMm: num(d.snow) ?? 0,
      precipProbMaxPct: fracToPct(d.pop),
      windSpeedMaxKmh: msToKmh(d.wind_speed),
      windGustMaxKmh: msToKmh(d.wind_gust),
      windDirDominantDeg: num(d.wind_deg),
      uvIndexMax: num(d.uvi),
      cloudCoverPct: num(d.clouds),
    });
  });
  const daily = trimDaily(finalizeDaily(dailyRaw, hourly), nowMs, tz);

  const c = raw.current;
  if (!c) throw new Error(`${NAME}: response missing current conditions`);
  const current = buildCurrent(
    {
      observedMs: c.dt * 1000,
      tz,
      tempC: c.temp,
      feelsLikeC: num(c.feels_like),
      wmo: owmIdToWmo(c.weather?.[0]?.id),
      isDay:
        c.sunrise && c.sunset ? c.dt >= c.sunrise && c.dt < c.sunset : iconIsDay(c.weather, true),
      cloudCoverPct: num(c.clouds),
      humidityPct: num(c.humidity),
      dewPointC: num(c.dew_point),
      pressureHpa: num(c.pressure),
      visibilityKm: c.visibility != null ? c.visibility / 1000 : null,
      uvIndex: num(c.uvi),
      windSpeedKmh: msToKmh(c.wind_speed),
      windGustKmh: msToKmh(c.wind_gust),
      windDirDeg: num(c.wind_deg),
      rainMm: num(c.rain?.['1h']) ?? 0,
      snowMm: num(c.snow?.['1h']) ?? 0,
    },
    hourly,
  );

  const alerts: WeatherAlert[] = (raw.alerts ?? []).map((a, i) => {
    const event = a.event?.trim() || a.tags?.[0] || 'Weather';
    return buildAlert({
      id: `owm-${a.start ?? 0}-${i}`,
      severity: mapSeverity(null, `${event} ${(a.tags ?? []).join(' ')}`),
      event,
      headline: event,
      description: a.description ?? '',
      sender: a.sender_name ?? 'OpenWeatherMap',
      effectiveMs: a.start != null ? a.start * 1000 : null,
      expiresMs: a.end != null ? a.end * 1000 : null,
    });
  });

  return envelope({
    providerId: 'owm_onecall',
    providerLabel: 'OpenWeatherMap One Call 3.0',
    attributionText: 'Weather data © OpenWeather',
    attributionUrl: 'https://openweathermap.org/',
    fallbackNote: `${daily.length}-day forecast · hourly for 48h`,
    loc,
    tz,
    nowMs,
    detail: opts.detail,
    current,
    hourly,
    daily,
    alerts,
  });
};
