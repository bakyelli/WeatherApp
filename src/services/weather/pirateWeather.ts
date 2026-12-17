/**
 * Pirate Weather adapter (BYOK, optional) — Dark Sky-compatible schema (NOAA/ECMWF blend).
 * GET https://api.pirateweather.net/forecast/{key}/{lat},{lon}?units=ca&exclude=minutely&extend=hourly
 * `units=ca` → °C, km/h, mm/h intensities, km visibility, hPa. Horizon 7–8 days, 168h hourly.
 * Alerts (`alerts[]`) are passed through from the provider (NWS-sourced for the US).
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
  isDayAt,
  localIsoFromEpoch,
  mapSeverity,
  num,
  requireKey,
  resolveTimezone,
  trimDaily,
  trimHourly,
} from './byokCommon';

const NAME = 'Pirate Weather';

interface PwPoint {
  time: number;
  icon?: string;
  summary?: string;
  precipIntensity?: number;
  precipProbability?: number;
  precipType?: string;
  precipAccumulation?: number;
  temperature?: number;
  apparentTemperature?: number;
  dewPoint?: number;
  humidity?: number;
  pressure?: number;
  windSpeed?: number;
  windGust?: number;
  windBearing?: number;
  cloudCover?: number;
  uvIndex?: number;
  visibility?: number;
}
interface PwDay extends PwPoint {
  sunriseTime?: number;
  sunsetTime?: number;
  temperatureHigh?: number;
  temperatureLow?: number;
  temperatureMin?: number;
  temperatureMax?: number;
  precipIntensityMax?: number;
}
interface PwAlert {
  title?: string;
  regions?: string[];
  severity?: string;
  time?: number;
  expires?: number;
  description?: string;
  uri?: string;
}
interface PwResponse {
  timezone?: string;
  currently?: PwPoint;
  hourly?: { data?: PwPoint[] };
  daily?: { data?: PwDay[] };
  alerts?: PwAlert[];
}

/** Dark Sky icon + intensity → closest WMO code. */
export function pirateToWmo(icon: string | undefined, intensityMmH = 0, precipType?: string): number {
  const rate = intensityMmH ?? 0;
  switch (icon) {
    case 'clear-day':
    case 'clear-night':
      return 0;
    case 'partly-cloudy-day':
    case 'partly-cloudy-night':
      return 2;
    case 'cloudy':
    case 'wind':
      return 3;
    case 'fog':
      return 45;
    case 'thunderstorm':
      return 95;
    case 'hail':
      return 96;
    case 'sleet':
    case 'mixed':
      return 67;
    case 'snow':
      return rate < 1 ? 71 : rate < 3 ? 73 : 75;
    case 'rain':
      return rate < 2.5 ? 61 : rate < 7.6 ? 63 : 65;
    default:
      if (rate > 0.1) {
        if (precipType === 'snow') return 73;
        if (precipType === 'sleet') return 67;
        return rate < 2.5 ? 61 : 63;
      }
      return 3;
  }
}

function splitPrecip(p: PwPoint, mm: number): { rainMm: number; snowMm: number } {
  if (p.precipType === 'snow') return { rainMm: 0, snowMm: mm };
  if (p.precipType === 'sleet') return { rainMm: mm / 2, snowMm: mm / 2 };
  return { rainMm: mm, snowMm: 0 };
}

export const fetchPirateWeather: ByokAdapter = async (loc, opts) => {
  const key = requireKey(opts.secrets.pirateWeatherApiKey, NAME);
  const url =
    `https://api.pirateweather.net/forecast/${encodeURIComponent(key)}/${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}` +
    `?units=ca&exclude=minutely${opts.detail === 'full' ? '&extend=hourly' : ''}`;
  const raw = await fetchJson<PwResponse>(url, NAME, opts.signal);
  const nowMs = Date.now();
  const tz = resolveTimezone(loc, raw.timezone);

  const sunByDate = new Map<string, { sunrise: string | null; sunset: string | null }>();
  for (const d of raw.daily?.data ?? []) {
    const date = localIsoFromEpoch(d.time * 1000, tz).slice(0, 10);
    sunByDate.set(date, {
      sunrise: d.sunriseTime ? localIsoFromEpoch(d.sunriseTime * 1000, tz) : null,
      sunset: d.sunsetTime ? localIsoFromEpoch(d.sunsetTime * 1000, tz) : null,
    });
  }
  const dayFlag = (ms: number, icon?: string) => {
    if (icon?.endsWith('-night')) return false;
    if (icon?.endsWith('-day')) return true;
    const iso = localIsoFromEpoch(ms, tz);
    const sun = sunByDate.get(iso.slice(0, 10));
    return isDayAt(iso, sun?.sunrise ?? null, sun?.sunset ?? null);
  };

  const hourly: HourlyPoint[] = trimHourly(
    (raw.hourly?.data ?? [])
      .filter((h) => num(h.temperature) != null)
      .map((h) => {
        const mm = Math.max(0, num(h.precipIntensity) ?? 0);
        const { rainMm, snowMm } = splitPrecip(h, mm);
        return buildHourly({
          epochMs: h.time * 1000,
          tz,
          tempC: h.temperature as number,
          feelsLikeC: num(h.apparentTemperature),
          wmo: pirateToWmo(h.icon, mm, h.precipType),
          isDay: dayFlag(h.time * 1000, h.icon),
          rainMm,
          snowMm,
          precipProbPct: fracToPct(h.precipProbability),
          windSpeedKmh: num(h.windSpeed),
          windGustKmh: num(h.windGust),
          windDirDeg: num(h.windBearing),
          humidityPct: fracToPct(h.humidity),
          dewPointC: num(h.dewPoint),
          pressureHpa: num(h.pressure),
          visibilityKm: num(h.visibility),
          uvIndex: num(h.uvIndex),
          cloudCoverPct: fracToPct(h.cloudCover),
        });
      }),
    nowMs,
    tz,
  );

  const hourlySum = new Map<string, { mm: number; n: number }>();
  for (const h of hourly) {
    const k = h.time.slice(0, 10);
    const acc = hourlySum.get(k) ?? { mm: 0, n: 0 };
    acc.mm += h.precipMm;
    acc.n += 1;
    hourlySum.set(k, acc);
  }

  const dailyRaw = (raw.daily?.data ?? []).map((d) => {
    const date = localIsoFromEpoch(d.time * 1000, tz).slice(0, 10);
    const sun = sunByDate.get(date);
    const fromHourly = hourlySum.get(date);
    const mm =
      fromHourly && fromHourly.n >= 20
        ? fromHourly.mm
        : num(d.precipAccumulation) != null
          ? (d.precipAccumulation as number) * 10 // cm → mm
          : Math.max(0, num(d.precipIntensity) ?? 0) * 24;
    const { rainMm, snowMm } = splitPrecip(d, mm);
    const hi = num(d.temperatureMax) ?? num(d.temperatureHigh) ?? 0;
    const lo = num(d.temperatureMin) ?? num(d.temperatureLow) ?? hi;
    return buildDaily({
      date,
      wmo: pirateToWmo(d.icon, num(d.precipIntensityMax) ?? 0, d.precipType),
      tempMinC: lo,
      tempMaxC: hi,
      sunrise: sun?.sunrise ?? null,
      sunset: sun?.sunset ?? null,
      rainMm,
      snowMm,
      precipProbMaxPct: fracToPct(d.precipProbability),
      windSpeedMaxKmh: num(d.windSpeed),
      windGustMaxKmh: num(d.windGust),
      windDirDominantDeg: num(d.windBearing),
      uvIndexMax: num(d.uvIndex),
      cloudCoverPct: fracToPct(d.cloudCover),
    });
  });
  const daily = trimDaily(finalizeDaily(dailyRaw, hourly), nowMs, tz);

  const c = raw.currently;
  if (!c || num(c.temperature) == null) throw new Error(`${NAME}: response missing current conditions`);
  const curMm = Math.max(0, num(c.precipIntensity) ?? 0);
  const curSplit = splitPrecip(c, curMm);
  const current = buildCurrent(
    {
      observedMs: (c.time ?? nowMs / 1000) * 1000,
      tz,
      tempC: c.temperature as number,
      feelsLikeC: num(c.apparentTemperature),
      wmo: pirateToWmo(c.icon, curMm, c.precipType),
      isDay: dayFlag((c.time ?? nowMs / 1000) * 1000, c.icon),
      cloudCoverPct: fracToPct(c.cloudCover),
      humidityPct: fracToPct(c.humidity),
      dewPointC: num(c.dewPoint),
      pressureHpa: num(c.pressure),
      visibilityKm: num(c.visibility),
      uvIndex: num(c.uvIndex),
      windSpeedKmh: num(c.windSpeed),
      windGustKmh: num(c.windGust),
      windDirDeg: num(c.windBearing),
      rainMm: curSplit.rainMm,
      snowMm: curSplit.snowMm,
    },
    hourly,
  );

  const alerts: WeatherAlert[] = (raw.alerts ?? []).map((a, i) => {
    const title = a.title?.trim() || 'Weather Alert';
    return buildAlert({
      id: `pirate-${a.time ?? 0}-${i}`,
      severity: mapSeverity(a.severity, title),
      event: title.replace(/\s+(warning|watch|advisory|statement)$/i, '') || title,
      headline: title,
      description: a.description ?? '',
      sender: a.regions?.length ? `Pirate Weather · ${a.regions.slice(0, 3).join(', ')}` : 'Pirate Weather',
      effectiveMs: a.time != null ? a.time * 1000 : null,
      expiresMs: a.expires != null ? a.expires * 1000 : null,
      url: a.uri ?? null,
    });
  });

  return envelope({
    providerId: 'pirate_weather',
    providerLabel: 'Pirate Weather',
    attributionText: 'Weather data © Pirate Weather',
    attributionUrl: 'https://pirateweather.net/',
    fallbackNote: daily.length < 10 ? `${daily.length}-day forecast` : null,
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
