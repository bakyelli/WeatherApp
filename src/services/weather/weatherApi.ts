/**
 * WeatherAPI.com adapter (BYOK, optional).
 * GET https://api.weatherapi.com/v1/forecast.json?key=KEY&q={lat},{lon}&days=10&aqi=no&alerts=yes
 * Free tier is strictly capped at a 3-day forecast (paid plans up to 14) — surfaced via fallbackNote.
 * Includes official alerts (`alerts.alert[]`).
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
  mapSeverity,
  num,
  parseAmPm,
  requireKey,
  resolveTimezone,
  trimDaily,
  trimHourly,
} from './byokCommon';

const NAME = 'WeatherAPI.com';

interface WaCondition { code?: number; text?: string }
interface WaHour {
  time_epoch: number;
  temp_c: number;
  is_day?: number;
  condition?: WaCondition;
  wind_kph?: number;
  wind_degree?: number;
  pressure_mb?: number;
  precip_mm?: number;
  snow_cm?: number;
  humidity?: number;
  cloud?: number;
  feelslike_c?: number;
  dewpoint_c?: number;
  chance_of_rain?: number;
  chance_of_snow?: number;
  vis_km?: number;
  gust_kph?: number;
  uv?: number;
}
interface WaDay {
  date: string;
  day?: {
    maxtemp_c?: number;
    mintemp_c?: number;
    maxwind_kph?: number;
    totalprecip_mm?: number;
    daily_chance_of_rain?: number;
    daily_chance_of_snow?: number;
    condition?: WaCondition;
    uv?: number;
  };
  astro?: { sunrise?: string; sunset?: string };
  hour?: WaHour[];
}
interface WaAlert {
  headline?: string;
  severity?: string;
  event?: string;
  note?: string;
  effective?: string;
  expires?: string;
  desc?: string;
  instruction?: string;
  areas?: string;
  category?: string;
}
interface WaResponse {
  location?: { tz_id?: string };
  current?: {
    last_updated_epoch?: number;
    temp_c: number;
    is_day?: number;
    condition?: WaCondition;
    wind_kph?: number;
    wind_degree?: number;
    pressure_mb?: number;
    precip_mm?: number;
    humidity?: number;
    cloud?: number;
    feelslike_c?: number;
    dewpoint_c?: number;
    vis_km?: number;
    uv?: number;
    gust_kph?: number;
  };
  forecast?: { forecastday?: WaDay[] };
  alerts?: { alert?: WaAlert[] };
}

/** WeatherAPI.com condition code → closest WMO code. */
export function weatherApiCodeToWmo(code: number | undefined): number {
  switch (code) {
    case 1000:
      return 0;
    case 1003:
      return 2;
    case 1006:
    case 1009:
      return 3;
    case 1030:
    case 1135:
      return 45;
    case 1147:
      return 48;
    case 1063:
    case 1180:
    case 1183:
      return 61;
    case 1186:
    case 1189:
      return 63;
    case 1192:
    case 1195:
      return 65;
    case 1150:
    case 1153:
      return 51;
    case 1072:
    case 1168:
    case 1171:
      return 56;
    case 1198:
    case 1201:
      return 66;
    case 1069:
    case 1204:
    case 1207:
    case 1237:
    case 1249:
    case 1252:
    case 1261:
    case 1264:
      return 67;
    case 1066:
    case 1210:
    case 1213:
      return 71;
    case 1114:
    case 1216:
    case 1219:
      return 73;
    case 1117:
    case 1222:
    case 1225:
      return 75;
    case 1240:
      return 80;
    case 1243:
      return 81;
    case 1246:
      return 82;
    case 1255:
      return 85;
    case 1258:
      return 86;
    case 1087:
    case 1273:
    case 1276:
    case 1279:
    case 1282:
      return 95;
    default:
      return 3;
  }
}

const isSnowWmo = (wmo: number) => (wmo >= 71 && wmo <= 77) || wmo === 85 || wmo === 86;

export const fetchWeatherApi: ByokAdapter = async (loc, opts) => {
  const key = requireKey(opts.secrets.weatherApiKey, NAME);
  const days = opts.detail === 'full' ? 10 : 1;
  const url =
    `https://api.weatherapi.com/v1/forecast.json?key=${encodeURIComponent(key)}` +
    `&q=${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}&days=${days}&aqi=no&alerts=yes`;
  const raw = await fetchJson<WaResponse>(url, NAME, opts.signal);
  const nowMs = Date.now();
  const tz = resolveTimezone(loc, raw.location?.tz_id);
  const fdays = raw.forecast?.forecastday ?? [];

  const hourly: HourlyPoint[] = trimHourly(
    fdays.flatMap((d) =>
      (d.hour ?? []).map((h) => {
        const wmo = weatherApiCodeToWmo(h.condition?.code);
        const mm = Math.max(0, num(h.precip_mm) ?? 0);
        const snowy = isSnowWmo(wmo) || ((h.chance_of_snow ?? 0) > (h.chance_of_rain ?? 0) && (h.snow_cm ?? 0) > 0);
        const prob = Math.max(num(h.chance_of_rain) ?? 0, num(h.chance_of_snow) ?? 0);
        return buildHourly({
          epochMs: h.time_epoch * 1000,
          tz,
          tempC: h.temp_c,
          feelsLikeC: num(h.feelslike_c),
          wmo,
          isDay: h.is_day == null ? true : h.is_day === 1,
          rainMm: snowy ? 0 : mm,
          snowMm: snowy ? mm : 0,
          precipProbPct: h.chance_of_rain == null && h.chance_of_snow == null ? null : prob,
          windSpeedKmh: num(h.wind_kph),
          windGustKmh: num(h.gust_kph),
          windDirDeg: num(h.wind_degree),
          humidityPct: num(h.humidity),
          dewPointC: num(h.dewpoint_c),
          pressureHpa: num(h.pressure_mb),
          visibilityKm: num(h.vis_km),
          uvIndex: num(h.uv),
          cloudCoverPct: num(h.cloud),
        });
      }),
    ),
    nowMs,
    tz,
  );

  const dailyRaw = fdays
    .filter((d) => num(d.day?.maxtemp_c) != null && num(d.day?.mintemp_c) != null)
    .map((d) => {
      const day = d.day!;
      const wmo = weatherApiCodeToWmo(day.condition?.code);
      const mm = Math.max(0, num(day.totalprecip_mm) ?? 0);
      const snowy = isSnowWmo(wmo) || (day.daily_chance_of_snow ?? 0) > (day.daily_chance_of_rain ?? 0);
      return buildDaily({
        date: d.date,
        wmo,
        tempMinC: day.mintemp_c as number,
        tempMaxC: day.maxtemp_c as number,
        sunrise: parseAmPm(d.date, d.astro?.sunrise),
        sunset: parseAmPm(d.date, d.astro?.sunset),
        rainMm: snowy ? 0 : mm,
        snowMm: snowy ? mm : 0,
        precipProbMaxPct: Math.max(num(day.daily_chance_of_rain) ?? 0, num(day.daily_chance_of_snow) ?? 0),
        windSpeedMaxKmh: num(day.maxwind_kph),
        uvIndexMax: num(day.uv),
      });
    });
  const daily = trimDaily(finalizeDaily(dailyRaw, hourly), nowMs, tz);

  const c = raw.current;
  if (!c) throw new Error(`${NAME}: response missing current conditions`);
  const curWmo = weatherApiCodeToWmo(c.condition?.code);
  const curMm = Math.max(0, num(c.precip_mm) ?? 0);
  const current = buildCurrent(
    {
      observedMs: (c.last_updated_epoch ?? Math.floor(nowMs / 1000)) * 1000,
      tz,
      tempC: c.temp_c,
      feelsLikeC: num(c.feelslike_c),
      wmo: curWmo,
      isDay: c.is_day == null ? true : c.is_day === 1,
      cloudCoverPct: num(c.cloud),
      humidityPct: num(c.humidity),
      dewPointC: num(c.dewpoint_c),
      pressureHpa: num(c.pressure_mb),
      visibilityKm: num(c.vis_km),
      uvIndex: num(c.uv),
      windSpeedKmh: num(c.wind_kph),
      windGustKmh: num(c.gust_kph),
      windDirDeg: num(c.wind_degree),
      rainMm: isSnowWmo(curWmo) ? 0 : curMm,
      snowMm: isSnowWmo(curWmo) ? curMm : 0,
    },
    hourly,
  );

  const seen = new Set<string>();
  const alerts: WeatherAlert[] = (raw.alerts?.alert ?? [])
    .filter((a) => {
      // WeatherAPI repeats the same alert per affected zone — de-duplicate.
      const k = `${a.headline}|${a.event}|${a.effective}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((a, i) => {
      const event = a.event?.trim() || a.category?.trim() || 'Weather';
      return buildAlert({
        id: `weatherapi-${a.effective ?? ''}-${i}`,
        severity: mapSeverity(a.severity, `${event} ${a.headline ?? ''}`),
        event,
        headline: a.headline || event,
        description: a.desc ?? a.note ?? '',
        instruction: a.instruction ?? null,
        sender: a.areas ? `WeatherAPI.com · ${a.areas.split(';')[0]}` : 'WeatherAPI.com',
        effectiveIso: a.effective ?? null,
        expiresIso: a.expires ?? null,
      });
    });

  return envelope({
    providerId: 'weatherapi',
    providerLabel: 'WeatherAPI.com',
    attributionText: 'Powered by WeatherAPI.com',
    attributionUrl: 'https://www.weatherapi.com/',
    fallbackNote:
      daily.length <= 3 && opts.detail === 'full'
        ? 'Free tier: 3-day forecast only'
        : daily.length < 10 && opts.detail === 'full'
          ? `${daily.length}-day forecast`
          : null,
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
