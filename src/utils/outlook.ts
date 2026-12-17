// Precipitation totals / outlook and one-sentence day summaries (pure, timezone-safe).
// Totals use true instants (`epochMs`), so DST days and host timezones don't matter. Open-Meteo's
// hourly `precipitation` is the sum of the preceding hour; sentences name the same hour column the
// Hourly strip draws the bar under (what the user cross-checks), not a shifted hour.
import type { HourlyPoint, NormalizedForecast, PrecipType, UnitPreferences } from '../types';
import { currentHourIndex } from './sunMoon';
import { formatLocalIsoTime, localNowIso, type TimeFormatPref } from './time';
import { formatPrecipTotal, toDisplayTemp, toDisplayWind, windUnitLabel } from './units';

const HOUR_MS = 3_600_000;
/** An hour counts as wet from 0.1 mm (Open-Meteo's resolution) — never from probability alone. */
export const WET_MM = 0.1;
const round1 = (n: number) => Math.round(n * 10) / 10;

export interface PrecipTotals {
  /** Precipitation that fell in the 24 h before now; null when < 20 h of past data is available. */
  last24hMm: number | null;
  /** Expected in the next 24 h; null when < 20 h of forecast is available (short BYOK horizons). */
  next24hMm: number | null;
}

export function precipTotals(forecast: NormalizedForecast, nowMs: number): PrecipTotals {
  let past = 0;
  let pastN = 0;
  let next = 0;
  let nextN = 0;
  for (const h of forecast.hourly) {
    if (!Number.isFinite(h.epochMs)) continue;
    const mm = Number.isFinite(h.precipMm) && h.precipMm > 0 ? h.precipMm : 0;
    if (h.epochMs > nowMs - 24 * HOUR_MS && h.epochMs <= nowMs) {
      past += mm;
      pastN++;
    } else if (h.epochMs > nowMs && h.epochMs <= nowMs + 24 * HOUR_MS) {
      next += mm;
      nextN++;
    }
  }
  return { last24hMm: pastN >= 20 ? round1(past) : null, next24hMm: nextN >= 20 ? round1(next) : null };
}

export interface PrecipOutlook {
  kind: 'now' | 'soon' | 'later' | 'none' | 'unknown';
  /** Short honest sentence, e.g. "Rain expected around 21:00." ('' when unknown). */
  text: string;
  /** Local ISO of the first wet hour (soon/later) or the first dry hour (now, when it stops). */
  atIso: string | null;
  type: PrecipType;
}

const PRECIP_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]);

function typeWord(t: PrecipType): string {
  return t === 'snow' ? 'Snow' : t === 'mixed' ? 'Rain and snow' : 'Rain';
}

const isWet = (h: HourlyPoint) => Number.isFinite(h.precipMm) && h.precipMm >= WET_MM;

function dominantType(points: HourlyPoint[]): PrecipType {
  let rain = 0;
  let snow = 0;
  for (const p of points) {
    if (p.precipType === 'snow') snow += p.precipMm;
    else if (p.precipType === 'mixed') {
      rain += p.precipMm / 2;
      snow += p.precipMm / 2;
    } else rain += p.precipMm;
  }
  if (rain + snow <= 0) return 'rain';
  if (snow / (rain + snow) > 0.8) return 'snow';
  if (rain / (rain + snow) > 0.8) return 'rain';
  return 'mixed';
}

/** One-line outlook for the next 24 h based on hourly amounts only (no invented certainty). */
export function precipOutlook(forecast: NormalizedForecast, nowMs: number, timeFormat: TimeFormatPref = '24h'): PrecipOutlook {
  const hourly = forecast.hourly;
  const i0 = currentHourIndex(forecast, nowMs);
  // hours whose accumulation window ends after now, up to +24 h
  const ahead = i0 < 0 ? [] : hourly.slice(i0 + 1).filter((h) => h.epochMs > nowMs && h.epochMs <= nowMs + 24 * HOUR_MS);
  if (ahead.length < 2) return { kind: 'unknown', text: '', atIso: null, type: 'none' };
  const cur = forecast.current;
  const nowWet = cur.precipMm >= WET_MM || (PRECIP_CODES.has(cur.weatherCode) && (ahead[0] ? isWet(ahead[0]) : false));
  const today = localNowIso(nowMs, forecast.timezone).slice(0, 10);
  const when = (h: HourlyPoint) =>
    `${h.time.slice(0, 10) !== today ? 'tomorrow ' : ''}around ${formatLocalIsoTime(h.time, timeFormat)}`;

  if (nowWet) {
    const type = cur.precipType !== 'none' ? cur.precipType : dominantType(ahead.filter(isWet));
    // stops = first hour followed by at least one more dry hour (ignore a single dry gap)
    for (let k = 0; k < ahead.length; k++) {
      if (!isWet(ahead[k]) && (k + 1 >= ahead.length || !isWet(ahead[k + 1]))) {
        const stop = ahead[k];
        if (stop.epochMs <= nowMs + 30 * 60_000) {
          return { kind: 'now', text: `${typeWord(type)} expected to stop soon.`, atIso: stop.time, type };
        }
        return { kind: 'now', text: `${typeWord(type)} expected to stop ${when(stop)}.`, atIso: stop.time, type };
      }
    }
    return { kind: 'now', text: `${typeWord(type)} expected to continue for the next 24 h.`, atIso: null, type };
  }

  const first = ahead.findIndex(isWet);
  if (first < 0) return { kind: 'none', text: 'No rain expected in the next 24 h.', atIso: null, type: 'none' };
  const wet = ahead[first];
  const type = dominantType(ahead.slice(first, first + 3).filter(isWet));
  const start = wet;
  if (start.epochMs <= nowMs + 60 * 60_000) {
    return { kind: 'soon', text: `${typeWord(type)} expected within the hour.`, atIso: start.time, type };
  }
  return { kind: 'later', text: `${typeWord(type)} expected ${when(start)}.`, atIso: start.time, type };
}

/**
 * One-sentence summary for the Day Detail sheet, in the user's units, e.g.
 * "Rain from 14:00 to 18:00 (6 mm), high 12° and low 4°, gusts up to 60 km/h."
 */
export function daySummary(forecast: NormalizedForecast, dayIndex: number, units: UnitPreferences): string {
  const day = forecast.daily[dayIndex];
  if (!day) return '';
  const tf = units.timeFormat;
  const hours = forecast.hourly.filter((h) => h.time.slice(0, 10) === day.date);
  const wetHours = hours.filter(isWet);
  const precipWords = /rain|drizzle|shower|snow|sleet|thunder|storm|hail/i;
  const cond = day.conditionLabel || 'Mixed conditions';
  let lead = cond;

  if (wetHours.length) {
    const type = dominantType(wetHours);
    const noun = type === 'snow' ? 'snow' : type === 'mixed' ? 'rain and snow' : 'rain';
    const startIso = wetHours[0].time;
    const endIso = wetHours[wetHours.length - 1].time;
    const span = Math.round((wetHours[wetHours.length - 1].epochMs - wetHours[0].epochMs) / HOUR_MS) + 1;
    const gappy = span > wetHours.length + 1;
    let window: string;
    if (wetHours.length >= 18) window = 'through the day';
    else if (wetHours.length === 1) window = `around ${formatLocalIsoTime(startIso, tf)}`;
    else window = `${gappy ? 'on and off ' : ''}from ${formatLocalIsoTime(startIso, tf)} to ${formatLocalIsoTime(endIso, tf)}`;
    const total = wetHours.reduce((a, h) => a + h.precipMm, 0);
    const amount = total >= 0.2 ? ` (${formatPrecipTotal(total, units.precipitation)})` : '';
    lead = precipWords.test(cond) ? `${cond} ${window}${amount}` : `${cond} with ${noun} ${window}${amount}`;
  } else if (!hours.length && day.precipSumMm >= 0.2) {
    const noun = day.precipType === 'snow' ? 'snow' : day.precipType === 'mixed' ? 'rain and snow' : 'rain';
    const amount = formatPrecipTotal(day.precipSumMm, units.precipitation);
    lead = precipWords.test(cond) ? `${cond} (${amount})` : `${cond} with ${amount} of ${noun}`;
  }

  const t = (c: number) => `${toDisplayTemp(c, units.temperature)}°`;
  let s = `${lead}, high ${t(day.tempMaxC)} and low ${t(day.tempMinC)}`;

  const wind = (kmh: number) => (units.wind === 'bft' ? `force ${toDisplayWind(kmh, 'bft')}` : `${toDisplayWind(kmh, units.wind)} ${windUnitLabel(units.wind)}`);
  const gust = Math.max(day.windGustMaxKmh || 0, day.windSpeedMaxKmh || 0);
  if (day.windSpeedMaxKmh >= 40) s += `, windy with gusts up to ${wind(gust)}`;
  else if (gust >= 50) s += `, gusts up to ${wind(gust)}`;
  else if (day.windSpeedMaxKmh >= 25) s += `, breezy at up to ${wind(day.windSpeedMaxKmh)}`;
  return `${s}.`;
}
