// Unit conversion & formatting. All data is stored metric; convert only at render time.
import type { UnitPreferences } from '../types';

type WindUnit = UnitPreferences['wind'];
type PrecipUnit = UnitPreferences['precipitation'];
type PressureUnit = UnitPreferences['pressure'];
type DistanceUnit = UnitPreferences['distance'];

/** Normalizes -0 to 0 (so we never render "-0°"). */
function noNegZero(n: number): number {
  return n === 0 || Object.is(n, -0) ? 0 : n;
}

export function cToF(c: number): number {
  return (c * 9) / 5 + 32;
}

/** Rounded display temperature in the user's unit (-0 → 0). */
export function toDisplayTemp(c: number, u: 'C' | 'F'): number {
  if (!Number.isFinite(c)) return 0;
  const v = u === 'F' ? cToF(c) : c;
  return noNegZero(Math.round(v));
}

/** `"6°"` helper. */
export function formatTemp(c: number, u: 'C' | 'F'): string {
  return `${toDisplayTemp(c, u)}°`;
}

/** Beaufort upper bounds in km/h (exclusive): force n while kmh < BEAUFORT_KMH[n]. */
export const BEAUFORT_KMH = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118] as const;

export function beaufort(kmh: number): number {
  if (!Number.isFinite(kmh) || kmh < 0) return 0;
  for (let i = 0; i < BEAUFORT_KMH.length; i++) {
    if (kmh < BEAUFORT_KMH[i]) return i;
  }
  return 12;
}

/** Converts km/h to the chosen unit, rounded to an integer. */
export function toDisplayWind(kmh: number, unit: WindUnit): number {
  if (!Number.isFinite(kmh)) return 0;
  let v: number;
  switch (unit) {
    case 'mph':
      v = kmh / 1.609344;
      break;
    case 'ms':
      v = kmh / 3.6;
      break;
    case 'kt':
      v = kmh / 1.852;
      break;
    case 'bft':
      return beaufort(kmh);
    case 'kmh':
    default:
      v = kmh;
  }
  return noNegZero(Math.round(v));
}

export function windUnitLabel(unit: WindUnit): string {
  switch (unit) {
    case 'mph':
      return 'mph';
    case 'ms':
      return 'm/s';
    case 'kt':
      return 'kn';
    case 'bft':
      return 'Bft';
    case 'kmh':
    default:
      return 'km/h';
  }
}

export function mmToIn(mm: number): number {
  return mm / 25.4;
}

/**
 * Daily/period precipitation total.
 * mm: `< 0.2` → `0 mm`; `(0.2, 1)` → `1 mm`; else rounded integer (`31.5` → `32 mm`).
 * in: `0.0 in` / `0.04 in` / `1.3 in`.
 */
export function formatPrecipTotal(mm: number, unit: PrecipUnit): string {
  const v = Number.isFinite(mm) && mm > 0 ? mm : 0;
  if (unit === 'in') {
    if (v < 0.2) return '0.0 in';
    const inches = mmToIn(v);
    if (inches < 0.1) return `${inches.toFixed(2)} in`;
    return `${inches.toFixed(1)} in`;
  }
  if (v < 0.2) return '0 mm';
  if (v < 1) return '1 mm';
  return `${Math.round(v)} mm`;
}

/** Hourly precipitation intensity (`0.4 mm/h`, `12 mm/h`, `0.02 in/h`). */
export function formatPrecipRate(mmh: number, unit: PrecipUnit): string {
  const v = Number.isFinite(mmh) && mmh > 0 ? mmh : 0;
  if (unit === 'in') {
    const inches = mmToIn(v);
    return `${inches === 0 ? '0' : inches < 0.1 ? inches.toFixed(2) : inches.toFixed(1)} in/h`;
  }
  if (v < 0.05) return '0 mm/h';
  if (v < 10) return `${v.toFixed(1)} mm/h`;
  return `${Math.round(v)} mm/h`;
}

export function toDisplayPressure(hPa: number, unit: PressureUnit): number {
  if (!Number.isFinite(hPa)) return 0;
  switch (unit) {
    case 'inHg':
      return Math.round(hPa * 0.0295299830714 * 100) / 100;
    case 'mmHg':
      return Math.round(hPa * 0.750061683);
    case 'mbar':
    case 'hPa':
    default:
      return Math.round(hPa);
  }
}

export function pressureUnitLabel(unit: PressureUnit): string {
  return unit;
}

/** km → km|mi; one decimal below 10, integer above. */
export function toDisplayDistance(km: number, unit: DistanceUnit): number {
  if (!Number.isFinite(km)) return 0;
  const v = unit === 'mi' ? km / 1.609344 : km;
  return v < 10 ? Math.round(v * 10) / 10 : Math.round(v);
}

export function distanceUnitLabel(unit: DistanceUnit): string {
  return unit;
}

/** Rounds a percentage to the nearest 5% and clamps to 0..100. */
export function roundTo5(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  return Math.min(100, Math.max(0, Math.round(pct / 5) * 5));
}

/** 16-point compass label for a meteorological direction. */
export function compassLabel(deg: number | null): string {
  if (deg == null || !Number.isFinite(deg)) return '';
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
