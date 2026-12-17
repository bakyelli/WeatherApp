// Day rollover for cached / SWR forecasts: once the city's local date passes the fetch date, the
// stale "yesterday" daily row must stop being shown as Today (10-day card, hero H/L, list cards,
// Day Detail). Pure + identity-preserving (returns the same object when nothing changes).
import type { NormalizedForecast, WeatherAlert } from '../types';
import { localDateIso } from './time';

const expired = (a: WeatherAlert, nowMs: number) => {
  if (!a.expiresAt) return false;
  const t = Date.parse(a.expiresAt);
  return Number.isFinite(t) && t <= nowMs;
};

/**
 * Drops daily rows dated before the city-local today and alerts whose `expiresAt` has passed.
 * Same object back when nothing changes.
 */
export function rollForecastToNow(forecast: NormalizedForecast, nowMs: number): NormalizedForecast {
  const d0 = forecast.daily[0];
  const today = d0 ? localDateIso(nowMs, forecast.timezone) : '';
  const staleDay = !!d0 && d0.date < today;
  const staleAlert = forecast.alerts.some((a) => expired(a, nowMs));
  if (!staleDay && !staleAlert) return forecast;
  return {
    ...forecast,
    daily: staleDay ? forecast.daily.filter((d) => d.date >= today) : forecast.daily,
    alerts: staleAlert ? forecast.alerts.filter((a) => !expired(a, nowMs)) : forecast.alerts,
  };
}

/** Index of the city-local today in `daily` (−1 when the forecast doesn't cover today). */
export function todayDailyIndex(forecast: NormalizedForecast, nowMs: number): number {
  const today = localDateIso(nowMs, forecast.timezone);
  return forecast.daily.findIndex((d) => d.date === today);
}
