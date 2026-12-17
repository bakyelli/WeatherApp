// Timezone-safe time helpers (SPEC §7.2). Never use host-timezone Date getters for city time.
import type { UnitPreferences } from '../types';

export type TimeFormatPref = UnitPreferences['timeFormat'];

export interface LocalParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  weekday: number; // 0 = Sunday .. 6 = Saturday
}

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(tz: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hourCycle: 'h23',
      });
    } catch {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hourCycle: 'h23',
      });
    }
    partsFormatters.set(tz, f);
  }
  return f;
}

/** City-local calendar parts for an instant, computed via Intl (never host timezone). */
export function getLocalParts(nowMs: number, tz: string): LocalParts {
  const parts = getPartsFormatter(tz || 'UTC').formatToParts(new Date(nowMs));
  const out: LocalParts = { year: 1970, month: 1, day: 1, hour: 0, minute: 0, weekday: 0 };
  for (const p of parts) {
    switch (p.type) {
      case 'year':
        out.year = Number(p.value);
        break;
      case 'month':
        out.month = Number(p.value);
        break;
      case 'day':
        out.day = Number(p.value);
        break;
      case 'hour':
        out.hour = Number(p.value) % 24; // some engines emit "24" at midnight
        break;
      case 'minute':
        out.minute = Number(p.value);
        break;
      case 'weekday':
        out.weekday = Math.max(0, WEEKDAYS_SHORT.indexOf(p.value));
        break;
    }
  }
  return out;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** City-local `YYYY-MM-DDTHH:mm` for an instant. */
export function localNowIso(nowMs: number, tz: string): string {
  const p = getLocalParts(nowMs, tz);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** City-local `YYYY-MM-DD`. */
export function localDateIso(nowMs: number, tz: string): string {
  return localNowIso(nowMs, tz).slice(0, 10);
}

/** Minutes since local midnight for a local ISO string (`YYYY-MM-DDTHH:mm`). */
export function minutesOfDay(localIso: string): number {
  const hh = Number(localIso.slice(11, 13));
  const mm = Number(localIso.slice(14, 16));
  return (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0);
}

let cachedAuto: '24h' | '12h' | null = null;

/** Resolves `'auto'` from the device locale. */
export function resolveTimeFormat(pref: TimeFormatPref): '24h' | '12h' {
  if (pref === '24h' || pref === '12h') return pref;
  if (cachedAuto) return cachedAuto;
  try {
    const opts = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions() as Intl.ResolvedDateTimeFormatOptions & {
      hourCycle?: string;
    };
    cachedAuto = opts.hourCycle === 'h11' || opts.hourCycle === 'h12' || opts.hour12 === true ? '12h' : '24h';
  } catch {
    cachedAuto = '24h';
  }
  return cachedAuto;
}

function fmtHM(hour: number, minute: number, pref: TimeFormatPref): string {
  if (resolveTimeFormat(pref) === '12h') {
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${h12}:${pad2(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
  }
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** City's current clock: `16:36` / `4:36 PM`. */
export function formatClock(nowMs: number, tz: string, timeFormat: TimeFormatPref): string {
  const p = getLocalParts(nowMs, tz);
  return fmtHM(p.hour, p.minute, timeFormat);
}

/** `'YYYY-MM-DDTHH:mm'` → `16:36` / `4:36 PM` (string slicing; DST-safe). */
export function formatLocalIsoTime(localIso: string, timeFormat: TimeFormatPref): string {
  const hh = Number(localIso.slice(11, 13)) || 0;
  const mm = Number(localIso.slice(14, 16)) || 0;
  return fmtHM(hh, mm, timeFormat);
}

/** Hour column label: `17` / `08` (24h) or `5PM` / `12AM` (12h). */
export function hourLabel(localIso: string, timeFormat: TimeFormatPref): string {
  const hh = Number(localIso.slice(11, 13)) || 0;
  if (resolveTimeFormat(timeFormat) === '12h') {
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return `${h12}${hh < 12 ? 'AM' : 'PM'}`;
  }
  return pad2(hh);
}

function dateParts(dateStr: string): { y: number; m: number; d: number } {
  return { y: Number(dateStr.slice(0, 4)), m: Number(dateStr.slice(5, 7)), d: Number(dateStr.slice(8, 10)) };
}

/** Weekday index (0 = Sun) of a calendar date string `YYYY-MM-DD` (pure calendar math). */
export function weekdayIndex(dateStr: string): number {
  const { y, m, d } = dateParts(dateStr);
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}

/**
 * `Fri` for a location-local date string. `tz` is accepted for API symmetry; the date string
 * is already local to the city so we use pure calendar math (no host timezone involved).
 */
export function weekdayShort(dateStr: string, _tz?: string): string {
  void _tz;
  return WEEKDAYS_SHORT[weekdayIndex(dateStr)] ?? '';
}

export function weekdayLong(dateStr: string): string {
  return WEEKDAYS_LONG[weekdayIndex(dateStr)] ?? '';
}

/** `Tuesday, 22 December`. */
export function formatLongDate(dateStr: string): string {
  const { m, d } = dateParts(dateStr);
  return `${weekdayLong(dateStr)}, ${d} ${MONTHS_LONG[m - 1] ?? ''}`;
}

/** `Just now` / `4m ago` / `3h ago` / `2d ago`. */
export function formatRelative(ms: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - ms);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/**
 * Converts an offset-less city-local ISO (`YYYY-MM-DDTHH:mm`) to epoch ms.
 * Uses `fallbackOffsetSec` as a first guess and corrects via Intl for DST transitions.
 */
export function zonedIsoToEpoch(localIso: string, tz: string, fallbackOffsetSec = 0): number {
  const y = Number(localIso.slice(0, 4));
  const mo = Number(localIso.slice(5, 7));
  const d = Number(localIso.slice(8, 10));
  const hh = Number(localIso.slice(11, 13)) || 0;
  const mi = Number(localIso.slice(14, 16)) || 0;
  const asUtc = Date.UTC(y, mo - 1, d, hh, mi);
  let guess = asUtc - fallbackOffsetSec * 1000;
  if (!tz) return guess;
  for (let i = 0; i < 2; i++) {
    const p = getLocalParts(guess, tz);
    const seen = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const delta = asUtc - seen;
    if (delta === 0) break;
    guess += delta;
  }
  return guess;
}

/** Adds whole days to a `YYYY-MM-DD` calendar date. */
export function addDays(dateStr: string, days: number): string {
  const { y, m, d } = dateParts(dateStr);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}
