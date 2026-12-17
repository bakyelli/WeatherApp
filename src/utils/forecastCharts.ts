// Chart math for the Hourly & 10-Day cards (SPEC §4.6, §5.1.3, §5.1.4). Pure functions only.
import type { HourlyPoint, NormalizedForecast, TimelineItem } from '../types';
import { sunEventsForDay } from './sunMoon';
import { localNowIso, minutesOfDay } from './time';

// ---------------------------------------------------------------------------
// Color ramps
// ---------------------------------------------------------------------------

export type ColorStop = readonly [value: number, hex: string];

export const TEMP_STOPS: readonly ColorStop[] = [
  [-20, '#5E5CE6'],
  [-10, '#409CFF'],
  [0, '#52B2E8'],
  [5, '#61CEE3'],
  [10, '#6AD8B8'],
  [15, '#A5DC68'],
  [20, '#F6D347'],
  [25, '#F8A32E'],
  [30, '#F26A2E'],
  [38, '#E03A3A'],
];

export const WIND_STOPS: readonly ColorStop[] = [
  [0, '#22BAD1'],
  [15, '#1EC4B8'],
  [25, '#00BB82'],
  [35, '#92C93B'],
  [50, '#F5B727'],
  [70, '#F26B2E'],
  [100, '#E03B6A'],
];

export const PRECIP_COLORS = {
  activeSwitcher: '#00C0E8',
  rain: '#54DFFF',
  heavy: '#3399FF',
  extreme: '#8F7BFF',
  snow: '#E6F7FF',
  mixed: '#B794F4',
} as const;

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  const c = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

/** Linear RGB interpolation along a stop table (clamped to the ends). */
export function rampColor(stops: readonly ColorStop[], v: number): string {
  if (!Number.isFinite(v) || v <= stops[0][0]) return stops[0][1].toUpperCase();
  const last = stops[stops.length - 1];
  if (v >= last[0]) return last[1].toUpperCase();
  for (let i = 1; i < stops.length; i++) {
    const [v1, c1] = stops[i];
    if (v <= v1) {
      const [v0, c0] = stops[i - 1];
      const t = (v - v0) / (v1 - v0);
      const a = hexToRgb(c0);
      const b = hexToRgb(c1);
      return rgbToHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return last[1].toUpperCase();
}

export function tempToColor(c: number): string {
  return rampColor(TEMP_STOPS, c);
}

export function windToColor(kmh: number): string {
  return rampColor(WIND_STOPS, kmh);
}

/**
 * Vertical wind gradient stops for an SVG `<linearGradient gradientUnits="userSpaceOnUse"
 * x1=0 y1={chartHeight} x2=0 y2=0>`: offsets 0 (bottom, 0 km/h) .. 1 (top, scaleMax).
 */
export function windGradientStops(scaleMax: number): Array<{ offset: number; color: string }> {
  const out: Array<{ offset: number; color: string }> = [];
  for (const [v, c] of WIND_STOPS) {
    if (v > scaleMax) break;
    out.push({ offset: v / scaleMax, color: c });
  }
  out.push({ offset: 1, color: windToColor(scaleMax) });
  return out;
}

/** CSS `linear-gradient(90deg, …)` for a capsule spanning lowC..highC, sampled every 2 °C. */
export function tempGradientCss(lowC: number, highC: number): string {
  const lo = Math.min(lowC, highC);
  const hi = Math.max(lowC, highC);
  const span = hi - lo;
  if (span < 0.01) {
    const c = tempToColor(lo);
    return `linear-gradient(90deg, ${c} 0%, ${c} 100%)`;
  }
  const values: number[] = [lo];
  for (let t = Math.ceil(lo / 2) * 2; t < hi; t += 2) if (t > lo) values.push(t);
  values.push(hi);
  const stops = values.map((v) => `${tempToColor(v)} ${(((v - lo) / span) * 100).toFixed(1)}%`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

// ---------------------------------------------------------------------------
// Temperature range bar
// ---------------------------------------------------------------------------

export function tempSpan(globalMin: number, globalMax: number): number {
  return Math.max(0.5, globalMax - globalMin);
}

/** Capsule position for a day within the 10-day global min/max (absolute °C scale). */
export function tempBarSlice(lowC: number, highC: number, globalMin: number, globalMax: number): { leftPct: number; widthPct: number } {
  const span = tempSpan(globalMin, globalMax);
  const widthPct = Math.min(100, Math.max(6, ((highC - lowC) / span) * 100));
  let leftPct = ((lowC - globalMin) / span) * 100;
  leftPct = Math.max(0, Math.min(100 - widthPct, leftPct));
  return { leftPct, widthPct };
}

/** Today's effective range, expanded to include the current temperature. */
export function todayRange(forecast: NormalizedForecast): { minC: number; maxC: number } {
  const d0 = forecast.daily[0];
  const cur = forecast.current.tempC;
  if (!d0) return { minC: cur, maxC: cur };
  return { minC: Math.min(d0.tempMinC, cur), maxC: Math.max(d0.tempMaxC, cur) };
}

/** Effective (min, max) per daily row, with Today expanded by current temp. */
export function dailyRanges(forecast: NormalizedForecast): Array<{ minC: number; maxC: number }> {
  return forecast.daily.map((d, i) => (i === 0 ? todayRange(forecast) : { minC: d.tempMinC, maxC: d.tempMaxC }));
}

/** Global (min of lows, max of highs) across the daily rows (Today expanded). */
export function globalTempRange(forecast: NormalizedForecast): { globalMin: number; globalMax: number } {
  const r = dailyRanges(forecast);
  if (!r.length) return { globalMin: forecast.current.tempC, globalMax: forecast.current.tempC };
  return { globalMin: Math.min(...r.map((x) => x.minC)), globalMax: Math.max(...r.map((x) => x.maxC)) };
}

/** Position (0..100%) of the Today dot. */
export function dotPct(currentC: number, globalMin: number, globalMax: number): number {
  const span = tempSpan(globalMin, globalMax);
  return Math.max(0, Math.min(100, ((currentC - globalMin) / span) * 100));
}

// ---------------------------------------------------------------------------
// Precipitation
// ---------------------------------------------------------------------------

/** Hourly 44×72 track fill height (0..100%), piecewise by intensity. */
export function precipHourlyFillPct(mmh: number): number {
  const v = Number.isFinite(mmh) ? mmh : 0;
  if (v <= 0) return 0;
  if (v <= 2.5) return 8 + (v / 2.5) * 25;
  if (v <= 7.6) return 33 + ((v - 2.5) / 5.1) * 33;
  return 66 + Math.min(1, (v - 7.6) / 17.4) * 34;
}

/** Fill color for an hourly precipitation bar. */
export function precipFillColor(mmh: number, type: 'none' | 'rain' | 'snow' | 'mixed' = 'rain'): string {
  if (type === 'snow') return PRECIP_COLORS.snow;
  if (type === 'mixed') return PRECIP_COLORS.mixed;
  if (mmh > 20) return PRECIP_COLORS.extreme;
  if (mmh > 7.6) return PRECIP_COLORS.heavy;
  return PRECIP_COLORS.rain;
}

/** 2-hour bucket capsule fill height in px (0..28), non-linear piecewise. */
export function precipBucketHeightPx(sumMm: number): number {
  const s = Number.isFinite(sumMm) ? sumMm : 0;
  if (s <= 0) return 0;
  if (s <= 0.2) return 2;
  if (s <= 2.0) return 3 + ((s - 0.2) / 1.8) * 5;
  if (s <= 8.0) return 8 + ((s - 2.0) / 6.0) * 10;
  return 18 + Math.min(1, (s - 8.0) / 12.0) * 10;
}

export interface PrecipBucket {
  sumMm: number;
  isDay: boolean;
  isCurrent: boolean;
  heightPx: number;
}

/** 12 two-hour buckets `[2k:00, 2k+2:00)` for a daily row (Today includes elapsed hours). */
export function precipBuckets(forecast: NormalizedForecast, dayIndex: number, nowMs: number): PrecipBucket[] {
  const day = forecast.daily[dayIndex];
  const sums = new Array<number>(12).fill(0);
  if (day) {
    for (const h of forecast.hourly) {
      if (h.time.slice(0, 10) !== day.date) continue;
      const hr = Number(h.time.slice(11, 13));
      const k = Math.floor(hr / 2);
      if (k >= 0 && k < 12) sums[k] += Math.max(0, h.precipMm || 0);
    }
  }
  const { sunriseMin, sunsetMin } = sunEventsForDay(forecast, dayIndex);
  const srH = sunriseMin / 60;
  const ssH = sunsetMin / 60;
  const nowIso = localNowIso(nowMs, forecast.timezone);
  const isToday = !!day && nowIso.slice(0, 10) === day.date;
  const curK = Math.floor(Number(nowIso.slice(11, 13)) / 2);
  return sums.map((sum, k) => {
    const start = 2 * k;
    const sumMm = Math.round(sum * 100) / 100;
    return {
      sumMm,
      isDay: start >= srH && start < ssH,
      isCurrent: isToday && k === curK,
      heightPx: precipBucketHeightPx(sumMm),
    };
  });
}

// ---------------------------------------------------------------------------
// Wind
// ---------------------------------------------------------------------------

/** Shared 10-day vertical scale for daily sparklines: `max(30, maxGust × 1.1)`. */
export function windScaleMax10d(forecast: NormalizedForecast): number {
  let maxGust = 0;
  for (const d of forecast.daily) maxGust = Math.max(maxGust, d.windGustMaxKmh || 0, d.windSpeedMaxKmh || 0);
  for (const h of forecast.hourly) maxGust = Math.max(maxGust, h.windGustKmh || 0, h.windSpeedKmh || 0);
  return Math.max(30, maxGust * 1.1);
}

type Pt = readonly [number, number];

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

/** Straight polyline path. */
export function linePath(pts: readonly Pt[]): string {
  if (!pts.length) return '';
  return pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`).join(' ');
}

/**
 * Smooth path through points (monotone-x cubic, no overshoot). If `continueFrom` is true the
 * path starts with `L` instead of `M` (for appending to another path).
 */
export function smoothPath(pts: readonly Pt[], continueFrom = false): string {
  const n = pts.length;
  if (n === 0) return '';
  if (n < 3) return (continueFrom ? 'L' : 'M') + pts.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(' L');
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    slope[i] = dx[i] === 0 ? 0 : (pts[i + 1][1] - pts[i][1]) / dx[i];
  }
  const m: number[] = new Array(n);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  }
  // Fritsch–Carlson monotonicity constraint.
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slope[i];
    const b = m[i + 1] / slope[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * slope[i];
      m[i + 1] = t * b * slope[i];
    }
  }
  let d = `${continueFrom ? 'L' : 'M'}${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const h = dx[i] / 3;
    d += ` C${fmt(x0 + h)} ${fmt(y0 + m[i] * h)} ${fmt(x1 - h)} ${fmt(y1 - m[i + 1] * h)} ${fmt(x1)} ${fmt(y1)}`;
  }
  return d;
}

/** Linear interpolation of y at x along a polyline (clamped). */
function yAt(pts: readonly Pt[], x: number): number {
  if (!pts.length) return 0;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const t = x1 === x0 ? 0 : (x - x0) / (x1 - x0);
      return y0 + (y1 - y0) * t;
    }
  }
  return pts[pts.length - 1][1];
}

/** Splits a polyline at x into [left (…, split), right (split, …)] sharing the split point. */
function splitAt(pts: readonly Pt[], x: number): [Pt[], Pt[]] {
  const y = yAt(pts, x);
  const left: Pt[] = pts.filter((p) => p[0] < x);
  const right: Pt[] = pts.filter((p) => p[0] > x);
  return [[...left, [x, y]], [[x, y], ...right]];
}

/** Closed band polygon between an upper series and a lower series (same xs). */
function bandPath(upper: readonly Pt[], lower: readonly Pt[]): string {
  if (!upper.length) return '';
  const top = smoothPath(upper);
  const rev = [...lower].reverse();
  const bottom = smoothPath(rev, true);
  return `${top} ${bottom} Z`;
}

export interface WindSparklineResult {
  speedPath: string;
  gustBandPath: string;
  nowX: number | null;
  nowY: number | null;
  pastPath: string;
  futurePath: string;
  sunriseFrac: number;
  sunsetFrac: number;
  minKmh: number;
  maxKmh: number;
  /** false when the provider has no hourly data for this day (render a daily-range fallback). */
  hasHourly: boolean;
  /** userSpaceOnUse gradient endpoints: y1 = 0 km/h (bottom), y2 = scaleMax (top). Use with windGradientStops(scaleMax). */
  gradientY1: number;
  gradientY2: number;
}

/** 24-hour daily wind sparkline (108×28, padY 3) with optional Today past/future split. */
export function windSparkline(
  forecast: NormalizedForecast,
  dayIndex: number,
  nowMs: number,
  opts: { width: number; height: number; scaleMax: number; padY?: number },
): WindSparklineResult {
  const { width, height, scaleMax } = opts;
  const padY = opts.padY ?? 3;
  const day = forecast.daily[dayIndex];
  const { sunriseMin, sunsetMin } = sunEventsForDay(forecast, dayIndex);
  const hours: HourlyPoint[] = day ? forecast.hourly.filter((h) => h.time.slice(0, 10) === day.date) : [];
  const y = (v: number) => padY + (1 - Math.min(1, Math.max(0, v / scaleMax))) * (height - 2 * padY);
  // x = minutes/1440 so the Today dot and sunrise/sunset bands share the line's time axis.
  const x = (hr: number) => (hr / 24) * width;
  const speedPts: Pt[] = hours.map((h) => [x(Number(h.time.slice(11, 13))), y(h.windSpeedKmh)] as Pt);
  const gustPts: Pt[] = hours.map(
    (h) => [x(Number(h.time.slice(11, 13))), y(Math.max(h.windGustKmh, h.windSpeedKmh))] as Pt,
  );
  if (hours.length && Number(hours[hours.length - 1].time.slice(11, 13)) === 23) {
    // close the day at x = width with the next midnight (or hour 23 if unavailable)
    const nextIdx = forecast.hourly.indexOf(hours[hours.length - 1]) + 1;
    const tail = forecast.hourly[nextIdx] ?? hours[hours.length - 1];
    speedPts.push([width, y(tail.windSpeedKmh)]);
    gustPts.push([width, y(Math.max(tail.windGustKmh, tail.windSpeedKmh))]);
  }
  const speeds = hours.map((h) => h.windSpeedKmh);
  const minKmh = speeds.length ? Math.min(...speeds) : (day?.windSpeedMinKmh ?? 0);
  const maxKmh = speeds.length ? Math.max(...speeds) : (day?.windSpeedMaxKmh ?? 0);
  const res: WindSparklineResult = {
    speedPath: smoothPath(speedPts),
    gustBandPath: bandPath(gustPts, speedPts),
    nowX: null,
    nowY: null,
    pastPath: '',
    futurePath: '',
    sunriseFrac: sunriseMin / 1440,
    sunsetFrac: sunsetMin / 1440,
    minKmh,
    maxKmh,
    hasHourly: hours.length >= 2,
    gradientY1: height - padY,
    gradientY2: padY,
  };
  const nowIso = localNowIso(nowMs, forecast.timezone);
  if (day && nowIso.slice(0, 10) === day.date && speedPts.length >= 2) {
    const nowX = (minutesOfDay(nowIso) / 1440) * width;
    const [left, right] = splitAt(speedPts, nowX);
    res.nowX = nowX;
    res.nowY = yAt(speedPts, nowX);
    res.pastPath = smoothPath(left);
    res.futurePath = smoothPath(right);
  } else {
    res.futurePath = res.speedPath;
  }
  return res;
}

export interface HourlyWindChartResult {
  areaPath: string;
  gustPath: string;
  pastPath: string;
  futurePath: string;
  nowX: number;
  nowY: number;
  scaleMax: number;
  width: number;
  height: number;
  /** userSpaceOnUse gradient endpoints: y1 = 0 km/h (bottom), y2 = scaleMax (top). */
  gradientY1: number;
  gradientY2: number;
  /** y of the sustained line at each item's column center (for the Sunrise/Sunset pill). */
  itemY: number[];
}

/**
 * Flush-bottom hourly wind chart (column pitch 73, height 70). Item 0 is assumed to be `Now`.
 * A leading point at x = 0 represents 1 hour earlier (`past`).
 */
export function hourlyWindChart(
  items: TimelineItem[],
  past: HourlyPoint | null,
  opts: { pitch: number; height: number; topPad?: number; bottomPad?: number; minScale?: number },
): HourlyWindChartResult {
  const { pitch, height } = opts;
  const topPad = opts.topPad ?? 6;
  // QA vs IMG_0091/0093: calm wind (3–5 km/h) sits ~17–23px above the card bottom, clear of the
  // 20px corner radius → 8px bottom pad and an 18 km/h scale floor (spec text said 30).
  const bottomPad = opts.bottomPad ?? 8;
  const minScale = opts.minScale ?? 18;
  const width = items.length * pitch;
  let maxGust = 0;
  for (const it of items) maxGust = Math.max(maxGust, it.point.windGustKmh, it.point.windSpeedKmh);
  const scaleMax = Math.max(minScale, maxGust * 1.15);
  const y = (v: number) =>
    height - bottomPad - Math.min(1, Math.max(0, v / scaleMax)) * (height - topPad - bottomPad);
  const speedPts: Pt[] = [];
  const gustPts: Pt[] = [];
  if (items.length) {
    const lead = past ?? items[0].point;
    speedPts.push([0, y(lead.windSpeedKmh)]);
    gustPts.push([0, y(Math.max(lead.windGustKmh, lead.windSpeedKmh))]);
  }
  items.forEach((it, i) => {
    const cx = (i + 0.5) * pitch;
    speedPts.push([cx, y(it.point.windSpeedKmh)]);
    gustPts.push([cx, y(Math.max(it.point.windGustKmh, it.point.windSpeedKmh))]);
  });
  if (items.length) {
    const lastIt = items[items.length - 1].point;
    speedPts.push([width, y(lastIt.windSpeedKmh)]);
    gustPts.push([width, y(Math.max(lastIt.windGustKmh, lastIt.windSpeedKmh))]);
  }
  const nowX = pitch / 2;
  const nowY = speedPts.length > 1 ? speedPts[1][1] : height;
  const [left, right] = splitAt(speedPts, nowX);
  const speedSmooth = smoothPath(speedPts);
  const areaPath = speedPts.length ? `${speedSmooth} L${fmt(width)} ${fmt(height)} L0 ${fmt(height)} Z` : '';
  return {
    areaPath,
    gustPath: bandPath(gustPts, speedPts),
    pastPath: smoothPath(left),
    futurePath: smoothPath(right),
    nowX,
    nowY,
    scaleMax,
    width,
    height,
    gradientY1: height - bottomPad,
    gradientY2: topPad,
    itemY: items.map((_, i) => speedPts[i + 1][1]),
  };
}
