// Sun / moon / time-of-day helpers and the hourly timeline builder (SPEC §4.4, §5.1.3, §4.5).
import type { HourlyPoint, NormalizedForecast, TimeOfDay, TimelineItem } from '../types';
import { formatLocalIsoTime, hourLabel, localNowIso, minutesOfDay, type TimeFormatPref } from './time';

/** Pure window classification (minutes since local midnight). */
export function timeOfDayFromMinutes(nowMin: number, sunriseMin: number | null, sunsetMin: number | null): TimeOfDay {
  if (sunriseMin == null || sunsetMin == null) return 'day';
  if (nowMin >= sunriseMin - 50 && nowMin <= sunriseMin + 40) return 'dawn';
  if (nowMin >= sunsetMin - 45 && nowMin <= sunsetMin + 45) return 'dusk';
  if (nowMin > sunriseMin + 40 && nowMin < sunsetMin - 45) return 'day';
  return 'night';
}

function todayIndex(forecast: NormalizedForecast, nowMs: number): number {
  const today = localNowIso(nowMs, forecast.timezone).slice(0, 10);
  const idx = forecast.daily.findIndex((d) => d.date === today);
  return idx >= 0 ? idx : 0;
}

/** `dawn` / `day` / `dusk` / `night` for the city's local now. */
export function getTimeOfDay(nowMs: number, forecast: NormalizedForecast): TimeOfDay {
  const day = forecast.daily[todayIndex(forecast, nowMs)];
  const nowMin = minutesOfDay(localNowIso(nowMs, forecast.timezone));
  if (!day || !day.sunrise || !day.sunset) {
    // Polar day/night or missing data: trust the provider's is_day flag.
    return forecast.current.isDay ? 'day' : 'night';
  }
  return timeOfDayFromMinutes(nowMin, minutesOfDay(day.sunrise), minutesOfDay(day.sunset));
}

/** Sunrise/sunset minutes for a daily row (fallbacks for polar days use hourly is_day). */
export function sunEventsForDay(forecast: NormalizedForecast, dayIndex: number): { sunriseMin: number; sunsetMin: number } {
  const day = forecast.daily[dayIndex];
  if (day?.sunrise && day?.sunset) {
    return { sunriseMin: minutesOfDay(day.sunrise), sunsetMin: minutesOfDay(day.sunset) };
  }
  if (day) {
    const hours = forecast.hourly.filter((h) => h.time.slice(0, 10) === day.date);
    const dayHours = hours.filter((h) => h.isDay);
    if (hours.length && dayHours.length === 0) return { sunriseMin: 0, sunsetMin: 0 };
    if (dayHours.length) {
      const first = minutesOfDay(dayHours[0].time);
      const last = minutesOfDay(dayHours[dayHours.length - 1].time) + 60;
      return { sunriseMin: first, sunsetMin: Math.min(1440, last) };
    }
  }
  return { sunriseMin: 360, sunsetMin: 1080 };
}

/** Index of the hourly point covering the city's current local hour (or the next one). */
export function currentHourIndex(forecast: NormalizedForecast, nowMs: number): number {
  const nowIso = localNowIso(nowMs, forecast.timezone);
  const prefix = nowIso.slice(0, 13);
  const hourly = forecast.hourly;
  for (let i = 0; i < hourly.length; i++) {
    const p = hourly[i].time.slice(0, 13);
    if (p === prefix) return i;
    if (p > prefix) return Math.max(0, i - 1);
  }
  return hourly.length ? hourly.length - 1 : -1;
}

/** Hourly point 1h before now (for the dashed past wind line); null if unavailable. */
export function pastPoint(forecast: NormalizedForecast, nowMs: number): HourlyPoint | null {
  const i = currentHourIndex(forecast, nowMs);
  if (i <= 0) return null;
  return forecast.hourly[i - 1] ?? null;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpN = (a: number | null, b: number | null, t: number): number | null =>
  a == null ? b : b == null ? a : lerp(a, b, t);

/** Interpolates a point between two hourly points at a local ISO time within [a.time, b.time]. */
export function interpolatePoint(a: HourlyPoint, b: HourlyPoint | undefined, atIso: string): HourlyPoint {
  if (!b) return { ...a, time: atIso };
  const t = Math.min(1, Math.max(0, (minutesOfDay(atIso) - minutesOfDay(a.time) + (atIso.slice(0, 10) === a.time.slice(0, 10) ? 0 : 1440)) / 60));
  const speed = lerp(a.windSpeedKmh, b.windSpeedKmh, t);
  return {
    ...a,
    time: atIso,
    epochMs: Math.round(lerp(a.epochMs, b.epochMs, t)),
    tempC: lerp(a.tempC, b.tempC, t),
    feelsLikeC: lerpN(a.feelsLikeC, b.feelsLikeC, t),
    windSpeedKmh: speed,
    windGustKmh: Math.max(speed, lerp(a.windGustKmh, b.windGustKmh, t)),
  };
}

export interface TimelineOptions {
  spliceSunEvents: boolean;
  hours?: number;
  timeFormat?: TimeFormatPref;
}

/**
 * `Now` + next N whole local hours, optionally with sunrise/sunset spliced in chronologically.
 * The `Now` item merges live `current` values into the current hour's point.
 */
export function buildHourlyTimeline(forecast: NormalizedForecast, nowMs: number, opts: TimelineOptions): TimelineItem[] {
  const hours = opts.hours ?? 24;
  const tf: TimeFormatPref = opts.timeFormat ?? '24h';
  const hourly = forecast.hourly;
  const i0 = currentHourIndex(forecast, nowMs);
  if (i0 < 0 || !hourly.length) return [];
  const nowIso = localNowIso(nowMs, forecast.timezone);
  const cur = forecast.current;
  const base = hourly[i0];
  const nowPoint: HourlyPoint = {
    ...base,
    tempC: cur.tempC,
    feelsLikeC: cur.feelsLikeC ?? base.feelsLikeC,
    weatherCode: cur.weatherCode,
    iconId: cur.iconId,
    isDay: cur.isDay,
    windSpeedKmh: cur.windSpeedKmh,
    windGustKmh: Math.max(cur.windSpeedKmh, cur.windGustKmh),
    windDirDeg: cur.windDirDeg ?? base.windDirDeg,
  };
  type Sortable = TimelineItem & { sortKey: string };
  const items: Sortable[] = [{ kind: 'hour', key: 'now', label: 'Now', point: nowPoint, isNow: true, sortKey: nowIso }];
  const last = Math.min(hourly.length - 1, i0 + hours);
  for (let i = i0 + 1; i <= last; i++) {
    const h = hourly[i];
    items.push({ kind: 'hour', key: h.time, label: hourLabel(h.time, tf), point: h, isNow: false, sortKey: h.time });
  }
  if (opts.spliceSunEvents && last > i0) {
    const endIso = hourly[last].time;
    for (const day of forecast.daily) {
      for (const kind of ['sunrise', 'sunset'] as const) {
        const iso = day[kind];
        if (!iso || iso <= nowIso || iso > endIso) continue;
        const prefix = iso.slice(0, 13);
        const idx = hourly.findIndex((h) => h.time.slice(0, 13) === prefix);
        if (idx < 0) continue;
        const point = interpolatePoint(hourly[idx], hourly[idx + 1], iso);
        items.push({
          kind,
          key: `${kind}-${iso}`,
          label: formatLocalIsoTime(iso, tf),
          point,
          isNow: false,
          // sort sun events after an identical whole hour (e.g. sunset 17:00 after the 17 column)
          sortKey: `${iso}~`,
        });
      }
    }
    items.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  }
  return items.map(({ sortKey: _s, ...rest }) => {
    void _s;
    return rest;
  });
}

const LUNAR_EPOCH_MS = Date.UTC(2000, 0, 6, 18, 14, 0);
export const SYNODIC_DAYS = 29.53058867;

/** Lunar phase 0..1 (0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter). */
export function lunarPhase(ms: number): number {
  const days = (ms - LUNAR_EPOCH_MS) / 86_400_000;
  const phase = (days / SYNODIC_DAYS) % 1;
  return phase < 0 ? phase + 1 : phase;
}

/** True when the moon should be hidden/dimmed (near new moon). */
export function isNewMoon(phase: number): boolean {
  return phase < 0.04 || phase > 0.96;
}
