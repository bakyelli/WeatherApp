/**
 * Google Maps Platform Weather API adapter (BYOK, optional).
 * Base: https://weather.googleapis.com/v1/ — CORS verified, key in query string.
 * Endpoints: currentConditions:lookup, forecast/days:lookup (10d),
 * forecast/hours:lookup (240h, 24 per page), publicAlerts:lookup (official alerts).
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
  isDayAt,
  localIsoFromEpoch,
  mapSeverity,
  num,
  requireKey,
  resolveTimezone,
  trimDaily,
  trimHourly,
} from './byokCommon';

const BASE = 'https://weather.googleapis.com/v1';
const NAME = 'Google Weather';

interface GDegrees { degrees?: number; unit?: string }
interface GCondition { type?: string; description?: { text?: string } }
interface GPrecip { probability?: { percent?: number; type?: string }; qpf?: { quantity?: number; unit?: string } }
interface GWind {
  direction?: { degrees?: number };
  speed?: { value?: number; unit?: string };
  gust?: { value?: number; unit?: string };
}

interface GCurrent {
  currentTime?: string;
  timeZone?: { id?: string };
  isDaytime?: boolean;
  weatherCondition?: GCondition;
  temperature?: GDegrees;
  feelsLikeTemperature?: GDegrees;
  dewPoint?: GDegrees;
  relativeHumidity?: number;
  uvIndex?: number;
  precipitation?: GPrecip;
  airPressure?: { meanSeaLevelMillibars?: number };
  wind?: GWind;
  visibility?: { distance?: number; unit?: string };
  cloudCover?: number;
}

interface GHour {
  interval?: { startTime?: string };
  isDaytime?: boolean;
  weatherCondition?: GCondition;
  temperature?: GDegrees;
  feelsLikeTemperature?: GDegrees;
  dewPoint?: GDegrees;
  relativeHumidity?: number;
  uvIndex?: number;
  precipitation?: GPrecip;
  airPressure?: { meanSeaLevelMillibars?: number };
  wind?: GWind;
  visibility?: { distance?: number; unit?: string };
  cloudCover?: number;
}

interface GDayPart {
  weatherCondition?: GCondition;
  precipitation?: GPrecip;
  wind?: GWind;
  uvIndex?: number;
  cloudCover?: number;
}

interface GDay {
  displayDate?: { year?: number; month?: number; day?: number };
  daytimeForecast?: GDayPart;
  nighttimeForecast?: GDayPart;
  maxTemperature?: GDegrees;
  minTemperature?: GDegrees;
  sunEvents?: { sunriseTime?: string; sunsetTime?: string };
}

interface GAlert {
  alertId?: string;
  alertTitle?: { text?: string };
  eventType?: string;
  areaName?: string;
  description?: string;
  instruction?: string[] | string;
  severity?: string;
  startTime?: string;
  expirationTime?: string;
  dataSource?: { publisher?: string; name?: string; authorityUri?: string };
}

/** Google `WeatherCondition.Type` → closest WMO code (so icons/labels/skies stay canonical). */
export function googleTypeToWmo(type: string | undefined): number {
  switch (type) {
    case 'CLEAR':
      return 0;
    case 'MOSTLY_CLEAR':
      return 1;
    case 'PARTLY_CLOUDY':
      return 2;
    case 'MOSTLY_CLOUDY':
    case 'CLOUDY':
    case 'WINDY':
      return 3;
    case 'WIND_AND_RAIN':
    case 'RAIN':
    case 'LIGHT_TO_MODERATE_RAIN':
      return 63;
    case 'LIGHT_RAIN':
      return 61;
    case 'MODERATE_TO_HEAVY_RAIN':
    case 'HEAVY_RAIN':
    case 'RAIN_PERIODICALLY_HEAVY':
      return 65;
    case 'LIGHT_RAIN_SHOWERS':
    case 'CHANCE_OF_SHOWERS':
    case 'SCATTERED_SHOWERS':
      return 80;
    case 'RAIN_SHOWERS':
      return 81;
    case 'HEAVY_RAIN_SHOWERS':
      return 82;
    case 'LIGHT_SNOW_SHOWERS':
    case 'CHANCE_OF_SNOW_SHOWERS':
    case 'SCATTERED_SNOW_SHOWERS':
    case 'SNOW_SHOWERS':
      return 85;
    case 'HEAVY_SNOW_SHOWERS':
      return 86;
    case 'LIGHT_SNOW':
    case 'LIGHT_TO_MODERATE_SNOW':
      return 71;
    case 'SNOW':
    case 'BLOWING_SNOW':
      return 73;
    case 'MODERATE_TO_HEAVY_SNOW':
    case 'HEAVY_SNOW':
    case 'SNOWSTORM':
    case 'SNOW_PERIODICALLY_HEAVY':
    case 'HEAVY_SNOW_STORM':
      return 75;
    case 'RAIN_AND_SNOW':
      return 67;
    case 'HAIL':
    case 'HAIL_SHOWERS':
      return 96;
    case 'THUNDERSTORM':
    case 'THUNDERSHOWER':
    case 'LIGHT_THUNDERSTORM_RAIN':
    case 'SCATTERED_THUNDERSTORMS':
      return 95;
    case 'HEAVY_THUNDERSTORM':
      return 99;
    default:
      return 3;
  }
}

/** Google returns metric when unitsSystem=METRIC; guard against imperial anyway. */
function tempC(d: GDegrees | undefined): number | null {
  const v = num(d?.degrees);
  if (v == null) return null;
  return d?.unit === 'FAHRENHEIT' ? ((v - 32) * 5) / 9 : v;
}

function speedKmh(s: { value?: number; unit?: string } | undefined): number | null {
  const v = num(s?.value);
  if (v == null) return null;
  return s?.unit === 'MILES_PER_HOUR' ? v * 1.609344 : v;
}

function qpfMm(p: GPrecip | undefined): number | null {
  const v = num(p?.qpf?.quantity);
  if (v == null) return null;
  return p?.qpf?.unit === 'INCHES' ? v * 25.4 : v;
}

function visKm(v: { distance?: number; unit?: string } | undefined): number | null {
  const d = num(v?.distance);
  if (d == null) return null;
  return v?.unit === 'MILES' ? d * 1.609344 : d;
}

function isSnowType(p: GPrecip | undefined): boolean {
  return p?.probability?.type === 'SNOW';
}

function dateOf(d: GDay): string | null {
  const dd = d.displayDate;
  if (!dd?.year || !dd.month || !dd.day) return null;
  return `${dd.year}-${String(dd.month).padStart(2, '0')}-${String(dd.day).padStart(2, '0')}`;
}

export const fetchGoogleWeather: ByokAdapter = async (loc, opts) => {
  const key = requireKey(opts.secrets.googleWeatherApiKey, NAME);
  const common = `key=${encodeURIComponent(key)}&location.latitude=${loc.lat.toFixed(4)}&location.longitude=${loc.lon.toFixed(4)}`;
  const nowMs = Date.now();
  const full = opts.detail === 'full';

  const currentP = fetchJson<GCurrent>(`${BASE}/currentConditions:lookup?${common}&unitsSystem=METRIC`, NAME, opts.signal);

  const daysP = (async () => {
    const out: GDay[] = [];
    let token: string | undefined;
    const days = full ? 10 : 1;
    for (let page = 0; page < 3; page++) {
      const url = `${BASE}/forecast/days:lookup?${common}&unitsSystem=METRIC&days=${days}&pageSize=10${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
      const res = await fetchJson<{ forecastDays?: GDay[]; nextPageToken?: string; timeZone?: { id?: string } }>(url, NAME, opts.signal);
      out.push(...(res.forecastDays ?? []));
      token = res.nextPageToken;
      if (!token || out.length >= days) break;
    }
    return out;
  })();

  const hoursP = full
    ? (async () => {
        const out: GHour[] = [];
        let token: string | undefined;
        // 240h at 24 per page → max 10 sequential pages (page tokens are sequential).
        for (let page = 0; page < 10; page++) {
          const url = `${BASE}/forecast/hours:lookup?${common}&unitsSystem=METRIC&hours=240&pageSize=24${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
          const res = await fetchJson<{ forecastHours?: GHour[]; nextPageToken?: string }>(url, NAME, opts.signal);
          out.push(...(res.forecastHours ?? []));
          token = res.nextPageToken;
          if (!token) break;
        }
        return out;
      })()
    : Promise.resolve([] as GHour[]);

  // Alerts are best-effort: a failure (e.g. API not enabled for the key) never blocks the forecast.
  const alertsP = fetchJson<{ weatherAlerts?: GAlert[] }>(`${BASE}/publicAlerts:lookup?${common}`, NAME, opts.signal).catch(
    (err) => {
      if ((err as Error)?.name === 'AbortError') throw err;
      return { weatherAlerts: [] as GAlert[] };
    },
  );

  const [cur, gDays, gHours, gAlerts] = await Promise.all([currentP, daysP, hoursP, alertsP]);
  const tz = resolveTimezone(loc, cur.timeZone?.id);

  const hourly: HourlyPoint[] = trimHourly(
    gHours
      .map((h) => {
        const startMs = Date.parse(h.interval?.startTime ?? '');
        const t = tempC(h.temperature);
        if (!Number.isFinite(startMs) || t == null) return null;
        const qpf = qpfMm(h.precipitation) ?? 0;
        const snow = isSnowType(h.precipitation);
        return buildHourly({
          epochMs: startMs,
          tz,
          tempC: t,
          feelsLikeC: tempC(h.feelsLikeTemperature),
          wmo: googleTypeToWmo(h.weatherCondition?.type),
          isDay: h.isDaytime ?? true,
          rainMm: snow ? 0 : qpf,
          snowMm: snow ? qpf : 0,
          precipProbPct: num(h.precipitation?.probability?.percent),
          windSpeedKmh: speedKmh(h.wind?.speed),
          windGustKmh: speedKmh(h.wind?.gust),
          windDirDeg: num(h.wind?.direction?.degrees),
          humidityPct: num(h.relativeHumidity),
          dewPointC: tempC(h.dewPoint),
          pressureHpa: num(h.airPressure?.meanSeaLevelMillibars),
          visibilityKm: visKm(h.visibility),
          uvIndex: num(h.uvIndex),
          cloudCoverPct: num(h.cloudCover),
        });
      })
      .filter((h): h is HourlyPoint => h != null),
    nowMs,
    tz,
  );

  const toLocal = (iso: string | undefined) => {
    const ms = Date.parse(iso ?? '');
    return Number.isFinite(ms) ? localIsoFromEpoch(ms, tz) : null;
  };

  const dailyRaw = gDays
    .map((d) => {
      const date = dateOf(d);
      const hi = tempC(d.maxTemperature);
      const lo = tempC(d.minTemperature);
      if (!date || hi == null || lo == null) return null;
      const day = d.daytimeForecast ?? {};
      const night = d.nighttimeForecast ?? {};
      const dayQ = qpfMm(day.precipitation) ?? 0;
      const nightQ = qpfMm(night.precipitation) ?? 0;
      const dayType = day.precipitation?.probability?.type;
      const nightType = night.precipitation?.probability?.type;
      const snowMm = (dayType === 'SNOW' ? dayQ : 0) + (nightType === 'SNOW' ? nightQ : 0);
      const rainMm = dayQ + nightQ - snowMm;
      const probs = [day.precipitation?.probability?.percent, night.precipitation?.probability?.percent]
        .map(num)
        .filter((v): v is number => v != null);
      const winds = [speedKmh(day.wind?.speed), speedKmh(night.wind?.speed)].filter((v): v is number => v != null);
      const gusts = [speedKmh(day.wind?.gust), speedKmh(night.wind?.gust)].filter((v): v is number => v != null);
      return buildDaily({
        date,
        wmo: googleTypeToWmo(day.weatherCondition?.type ?? night.weatherCondition?.type),
        tempMinC: lo,
        tempMaxC: hi,
        sunrise: toLocal(d.sunEvents?.sunriseTime),
        sunset: toLocal(d.sunEvents?.sunsetTime),
        rainMm,
        snowMm,
        precipProbMaxPct: probs.length ? Math.max(...probs) : null,
        windSpeedMaxKmh: winds.length ? Math.max(...winds) : null,
        windGustMaxKmh: gusts.length ? Math.max(...gusts) : null,
        windDirDominantDeg: num(day.wind?.direction?.degrees) ?? num(night.wind?.direction?.degrees),
        uvIndexMax: num(day.uvIndex),
        cloudCoverPct: num(day.cloudCover),
      });
    })
    .filter((d): d is NonNullable<typeof d> => d != null);

  const daily = trimDaily(finalizeDaily(dailyRaw, hourly), nowMs, tz);

  const observedMs = Date.parse(cur.currentTime ?? '') || nowMs;
  const curTemp = tempC(cur.temperature) ?? hourly[0]?.tempC ?? 0;
  const curQpf = qpfMm(cur.precipitation) ?? 0;
  const curIso = localIsoFromEpoch(observedMs, tz);
  const current = buildCurrent(
    {
      observedMs,
      tz,
      tempC: curTemp,
      feelsLikeC: tempC(cur.feelsLikeTemperature),
      wmo: googleTypeToWmo(cur.weatherCondition?.type),
      isDay: cur.isDaytime ?? isDayAt(curIso, daily[0]?.sunrise ?? null, daily[0]?.sunset ?? null),
      cloudCoverPct: num(cur.cloudCover),
      humidityPct: num(cur.relativeHumidity),
      dewPointC: tempC(cur.dewPoint),
      pressureHpa: num(cur.airPressure?.meanSeaLevelMillibars),
      visibilityKm: visKm(cur.visibility),
      uvIndex: num(cur.uvIndex),
      windSpeedKmh: speedKmh(cur.wind?.speed),
      windGustKmh: speedKmh(cur.wind?.gust),
      windDirDeg: num(cur.wind?.direction?.degrees),
      precipMm: curQpf,
    },
    hourly,
  );

  const alerts: WeatherAlert[] = (gAlerts.weatherAlerts ?? []).map((a, i) => {
    const title = a.alertTitle?.text ?? '';
    const event = (a.eventType ?? title ?? 'Weather')
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const instruction = Array.isArray(a.instruction) ? a.instruction.join('\n') : a.instruction;
    return buildAlert({
      id: a.alertId ?? `google-${i}`,
      severity: mapSeverity(a.severity === 'UNKNOWN' ? '' : a.severity, title),
      event,
      headline: title || null,
      description: a.description ?? '',
      instruction: instruction ?? null,
      sender: a.dataSource?.name ?? a.dataSource?.publisher ?? 'Google Weather',
      effectiveIso: a.startTime ?? null,
      expiresIso: a.expirationTime ?? null,
      url: a.dataSource?.authorityUri ?? null,
    });
  });

  return envelope({
    providerId: 'google_weather',
    providerLabel: 'Google Weather API',
    attributionText: 'Weather data © Google',
    attributionUrl: 'https://developers.google.com/maps/documentation/weather',
    fallbackNote: full && daily.length < 10 ? `${daily.length}-day forecast available` : null,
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
