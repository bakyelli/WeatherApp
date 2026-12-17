// Shared test fixtures for util tests (not imported by app code).
import type { DailyPoint, HourlyPoint, NormalizedForecast } from '../types';
import { addDays, zonedIsoToEpoch } from './time';

const pad2 = (n: number) => String(n).padStart(2, '0');

export interface FixtureOptions {
  timezone?: string;
  utcOffsetSeconds?: number;
  /** First local date of the hourly series (default: day before `today`). */
  today?: string;
  days?: number;
  sunrise?: string; // 'HH:mm'
  sunset?: string; // 'HH:mm'
  hour?: (time: string, index: number) => Partial<HourlyPoint>;
  day?: (date: string, index: number) => Partial<DailyPoint>;
  currentTempC?: number;
}

export function makeHourly(time: string, tz: string, offset: number, extra: Partial<HourlyPoint> = {}): HourlyPoint {
  const base: HourlyPoint = {
    time,
    epochMs: zonedIsoToEpoch(time, tz, offset),
    tempC: 5,
    feelsLikeC: 3,
    weatherCode: 3,
    iconId: 'cloud-fill',
    isDay: Number(time.slice(11, 13)) >= 8 && Number(time.slice(11, 13)) < 17,
    precipMm: 0,
    precipProbPct: 0,
    precipType: 'none',
    windSpeedKmh: 10,
    windGustKmh: 20,
    windDirDeg: 180,
    humidityPct: 80,
    dewPointC: 2,
    pressureHpa: 1015,
    visibilityKm: 20,
    uvIndex: 0,
    cloudCoverPct: 90,
  };
  return { ...base, ...extra };
}

/** Builds a full NormalizedForecast: hourly from yesterday 00:00 for `days + 1` days, daily from today. */
export function makeForecast(opts: FixtureOptions = {}): NormalizedForecast {
  const tz = opts.timezone ?? 'Europe/Zurich';
  const off = opts.utcOffsetSeconds ?? 3600;
  const today = opts.today ?? '2026-12-17';
  const days = opts.days ?? 10;
  const sunrise = opts.sunrise ?? '08:20';
  const sunset = opts.sunset ?? '16:36';
  const hourly: HourlyPoint[] = [];
  let idx = 0;
  for (let d = -1; d < days; d++) {
    const date = addDays(today, d);
    for (let h = 0; h < 24; h++) {
      const time = `${date}T${pad2(h)}:00`;
      hourly.push(makeHourly(time, tz, off, opts.hour?.(time, idx)));
      idx++;
    }
  }
  const daily: DailyPoint[] = [];
  for (let d = 0; d < days; d++) {
    const date = addDays(today, d);
    daily.push({
      date,
      weatherCode: 3,
      iconId: 'cloud-fill',
      conditionLabel: 'Cloudy',
      tempMinC: 2,
      tempMaxC: 7,
      sunrise: `${date}T${sunrise}`,
      sunset: `${date}T${sunset}`,
      precipSumMm: 0,
      precipProbMaxPct: 0,
      precipType: 'none',
      windSpeedMinKmh: 5,
      windSpeedMaxKmh: 15,
      windGustMaxKmh: 25,
      windDirDominantDeg: 180,
      uvIndexMax: 1,
      ...opts.day?.(date, d),
    });
  }
  return {
    providerId: 'openmeteo:ecmwf_ifs',
    providerLabel: 'ECMWF IFS (Open-Meteo)',
    attributionText: 'Weather data by Open-Meteo.com (CC BY 4.0)',
    attributionUrl: 'https://open-meteo.com/',
    fallbackNote: null,
    lat: 47.29,
    lon: 8.61,
    timezone: tz,
    utcOffsetSeconds: off,
    fetchedAt: Date.UTC(2026, 11, 17, 12),
    detailLevel: 'full',
    current: {
      observedAt: `${today}T12:00`,
      tempC: opts.currentTempC ?? 5,
      feelsLikeC: 3,
      isDay: true,
      weatherCode: 3,
      conditionLabel: 'Cloudy',
      iconId: 'cloud-fill',
      skyCondition: 'cloudy',
      cloudCoverPct: 90,
      humidityPct: 80,
      dewPointC: 2,
      pressureHpa: 1015,
      pressureTrend: 'steady',
      visibilityKm: 20,
      uvIndex: 0,
      windSpeedKmh: 12,
      windGustKmh: 22,
      windDirDeg: 180,
      precipMm: 0,
      precipType: 'none',
    },
    hourly,
    daily,
    alerts: [],
    airQuality: null,
  };
}

/** Epoch ms for a city-local wall time. */
export function at(localIso: string, tz = 'Europe/Zurich'): number {
  return zonedIsoToEpoch(localIso, tz, 0);
}
