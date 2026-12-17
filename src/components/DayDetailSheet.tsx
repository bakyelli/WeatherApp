import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowUp, ChevronDown } from 'lucide-react';
import type { DailyPoint, ForecastMode, HourlyPoint, NormalizedForecast, UnitPreferences, WeatherIconId } from '../types';
import { useApp } from '../state/AppContext';
import {
  beaufort,
  compassLabel,
  cToF,
  distanceUnitLabel,
  formatPrecipTotal,
  pressureUnitLabel,
  roundTo5,
  toDisplayDistance,
  toDisplayPressure,
  toDisplayTemp,
  toDisplayWind,
  windUnitLabel,
} from '../utils/units';
import { formatLocalIsoTime, formatLongDate, hourLabel, localDateIso, localNowIso, weekdayShort, zonedIsoToEpoch } from '../utils/time';
import { PRECIP_COLORS, smoothPath, tempToColor, todayRange, windToColor } from '../utils/forecastCharts';
import { daySummary, precipOutlook, precipTotals } from '../utils/outlook';
import { moonInfo, type MoonInfo } from '../utils/moon';
import { SunriseIcon, SunsetIcon, WeatherIcon } from './icons/WeatherIcons';
import { Sheet } from './Sheet';

// ---------------------------------------------------------------------------
// Metric definitions
// ---------------------------------------------------------------------------

type MetricId = 'conditions' | 'precipitation' | 'wind' | 'uv' | 'humidity' | 'feelsLike' | 'visibility' | 'pressure';

const METRICS: Array<{ id: MetricId; label: string }> = [
  { id: 'conditions', label: 'Conditions' },
  { id: 'precipitation', label: 'Precipitation' },
  { id: 'wind', label: 'Wind' },
  { id: 'uv', label: 'UV Index' },
  { id: 'humidity', label: 'Humidity' },
  { id: 'feelsLike', label: 'Feels Like' },
  { id: 'visibility', label: 'Visibility' },
  { id: 'pressure', label: 'Pressure' },
];

const MODE_TO_METRIC: Record<ForecastMode, MetricId> = {
  conditions: 'conditions',
  precipitation: 'precipitation',
  wind: 'wind',
};

const UV_STOPS = [
  [0, '#34C759'],
  [3, '#FFD60A'],
  [6, '#FF9F0A'],
  [8, '#FF453A'],
  [11, '#BF5AF2'],
] as const;

function uvLevel(uv: number): string {
  if (uv < 3) return 'Low';
  if (uv < 6) return 'Moderate';
  if (uv < 8) return 'High';
  if (uv < 11) return 'Very High';
  return 'Extreme';
}

function uvColor(uv: number): string {
  let c: string = UV_STOPS[0][1];
  for (const [v, col] of UV_STOPS) if (uv >= v) c = col;
  return c;
}

// Unrounded display-unit converters (chart geometry uses the user's units so ticks are "nice").
function tempU(c: number, u: UnitPreferences['temperature']): number {
  return u === 'F' ? cToF(c) : c;
}
function windU(kmh: number, u: UnitPreferences['wind']): number {
  switch (u) {
    case 'mph':
      return kmh / 1.609344;
    case 'ms':
      return kmh / 3.6;
    case 'kt':
      return kmh / 1.852;
    case 'bft':
      return beaufort(kmh);
    default:
      return kmh;
  }
}
function precipU(mm: number, u: UnitPreferences['precipitation']): number {
  return u === 'in' ? mm / 25.4 : mm;
}
function distU(km: number, u: UnitPreferences['distance']): number {
  return u === 'mi' ? km / 1.609344 : km;
}
function pressU(hPa: number, u: UnitPreferences['pressure']): number {
  if (u === 'inHg') return hPa * 0.0295299830714;
  if (u === 'mmHg') return hPa * 0.750061683;
  return hPa;
}

function niceStep(range: number, count: number): number {
  const raw = range / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return nice * mag;
}

function niceDomain(min: number, max: number, count = 4, floorZero = false): { min: number; max: number; ticks: number[] } {
  let lo = floorZero ? 0 : min;
  let hi = max;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 0;
    hi = 1;
  }
  if (hi - lo < 1e-6) {
    hi = lo + 1;
    if (!floorZero) lo -= 1;
  }
  const step = niceStep(hi - lo, count);
  const nlo = Math.floor(lo / step) * step;
  const nhi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = nlo; v <= nhi + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return { min: nlo, max: nhi, ticks };
}

interface ChartModel {
  kind: 'line' | 'area' | 'bars';
  primary: Array<number | null>;
  secondary?: Array<number | null>;
  secondaryKind?: 'line' | 'dashed';
  secondaryScale?: { min: number; max: number };
  domain: { min: number; max: number; ticks: number[] };
  tickLabel(v: number): string;
  /** Color per value (bars) or for the gradient stops (lines). */
  colorAt(v: number): string;
  stroke: string;
  legend?: Array<{ label: string; color: string; dashed?: boolean }>;
}

function slotsForDay(hourly: HourlyPoint[], date: string): Array<HourlyPoint | null> {
  const slots: Array<HourlyPoint | null> = new Array(24).fill(null);
  for (const h of hourly) {
    if (h.time.slice(0, 10) !== date) continue;
    const hh = Number(h.time.slice(11, 13));
    if (hh >= 0 && hh < 24) slots[hh] = h;
  }
  return slots;
}

const finite = (xs: Array<number | null>) => xs.filter((v): v is number => v != null && Number.isFinite(v));

function buildModel(metric: MetricId, slots: Array<HourlyPoint | null>, u: UnitPreferences): ChartModel {
  const pick = (f: (h: HourlyPoint) => number | null) => slots.map((h) => (h ? f(h) : null));
  switch (metric) {
    case 'conditions':
    case 'feelsLike': {
      const temps = pick((h) => tempU(h.tempC, u.temperature));
      const feels = pick((h) => (h.feelsLikeC == null ? null : tempU(h.feelsLikeC, u.temperature)));
      const primary = metric === 'conditions' ? temps : feels;
      const secondary = metric === 'conditions' ? undefined : temps;
      const all = finite([...primary, ...(secondary ?? [])]);
      const d = niceDomain(Math.min(...all) - 1, Math.max(...all) + 1, 4);
      const toC = (v: number) => (u.temperature === 'F' ? ((v - 32) * 5) / 9 : v);
      return {
        kind: 'line',
        primary,
        secondary,
        secondaryKind: 'dashed',
        domain: d,
        tickLabel: (v) => `${Math.round(v)}°`,
        colorAt: (v) => tempToColor(toC(v)),
        stroke: '#FFFFFF',
        legend: secondary
          ? [
              { label: 'Feels like', color: '#FFFFFF' },
              { label: 'Actual', color: 'rgba(255,255,255,0.55)', dashed: true },
            ]
          : undefined,
      };
    }
    case 'precipitation': {
      const mm = pick((h) => precipU(h.precipMm, u.precipitation));
      const prob = pick((h) => h.precipProbPct);
      const maxV = Math.max(precipU(2, u.precipitation), ...finite(mm).map((v) => v * 1.15));
      const d = niceDomain(0, maxV, 4, true);
      return {
        kind: 'bars',
        primary: mm,
        secondary: prob,
        secondaryKind: 'dashed',
        secondaryScale: { min: 0, max: 100 },
        domain: d,
        tickLabel: (v) => (u.precipitation === 'in' ? v.toFixed(v < 0.1 && v > 0 ? 2 : 1) : `${Math.round(v * 10) / 10}`),
        colorAt: (v) => {
          const mmv = u.precipitation === 'in' ? v * 25.4 : v;
          return mmv >= 8 ? PRECIP_COLORS.extreme : mmv >= 2.5 ? PRECIP_COLORS.heavy : PRECIP_COLORS.rain;
        },
        stroke: PRECIP_COLORS.rain,
        legend: [
          { label: u.precipitation === 'in' ? 'in/h' : 'mm/h', color: PRECIP_COLORS.rain },
          { label: 'Chance %', color: 'rgba(255,255,255,0.7)', dashed: true },
        ],
      };
    }
    case 'wind': {
      const speed = pick((h) => windU(h.windSpeedKmh, u.wind));
      const gust = pick((h) => windU(h.windGustKmh, u.wind));
      const d = niceDomain(0, Math.max(windU(10, u.wind), ...finite(gust).map((v) => v * 1.1)), 4, true);
      const toKmh = (v: number) => {
        switch (u.wind) {
          case 'mph':
            return v * 1.609344;
          case 'ms':
            return v * 3.6;
          case 'kt':
            return v * 1.852;
          case 'bft':
            return [0, 3, 9, 16, 24, 34, 44, 56, 68, 82, 96, 110, 125][Math.round(v)] ?? 125;
          default:
            return v;
        }
      };
      return {
        kind: 'area',
        primary: speed,
        secondary: gust,
        secondaryKind: 'dashed',
        domain: d,
        tickLabel: (v) => `${Math.round(v)}`,
        colorAt: (v) => windToColor(toKmh(v)),
        stroke: '#FFFFFF',
        legend: [
          { label: `Wind (${windUnitLabel(u.wind)})`, color: '#1EC4B8' },
          { label: 'Gusts', color: 'rgba(255,255,255,0.7)', dashed: true },
        ],
      };
    }
    case 'uv': {
      const uv = pick((h) => h.uvIndex);
      const d = niceDomain(0, Math.max(8, ...finite(uv).map((v) => v + 1)), 4, true);
      return {
        kind: 'bars',
        primary: uv,
        domain: d,
        tickLabel: (v) => `${Math.round(v)}`,
        colorAt: uvColor,
        stroke: '#FFD60A',
      };
    }
    case 'humidity': {
      const hum = pick((h) => h.humidityPct);
      return {
        kind: 'area',
        primary: hum,
        domain: { min: 0, max: 100, ticks: [0, 25, 50, 75, 100] },
        tickLabel: (v) => `${Math.round(v)}%`,
        colorAt: () => '#64D2FF',
        stroke: '#64D2FF',
      };
    }
    case 'visibility': {
      const vis = pick((h) => (h.visibilityKm == null ? null : distU(h.visibilityKm, u.distance)));
      const d = niceDomain(0, Math.max(distU(10, u.distance), ...finite(vis)), 4, true);
      return {
        kind: 'area',
        primary: vis,
        domain: d,
        tickLabel: (v) => `${Math.round(v)}`,
        colorAt: () => '#A6B8FF',
        stroke: '#C3D0FF',
      };
    }
    case 'pressure': {
      const p = pick((h) => (h.pressureHpa == null ? null : pressU(h.pressureHpa, u.pressure)));
      const vals = finite(p);
      const pad = u.pressure === 'inHg' ? 0.05 : 2;
      const d = niceDomain(Math.min(...vals) - pad, Math.max(...vals) + pad, 4);
      return {
        kind: 'line',
        primary: p,
        domain: d,
        tickLabel: (v) => (u.pressure === 'inHg' ? v.toFixed(2) : `${Math.round(v)}`),
        colorAt: () => '#E5E5EA',
        stroke: '#FFFFFF',
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Headline & summary text
// ---------------------------------------------------------------------------

interface Headline {
  primary: string;
  secondary: string;
  iconId?: WeatherIconId;
}

function avg(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function headlineFor(
  metric: MetricId,
  day: DailyPoint,
  slots: Array<HourlyPoint | null>,
  scrub: HourlyPoint | null,
  u: UnitPreferences,
  forecast: NormalizedForecast,
  isToday: boolean,
): Headline {
  const t = (c: number) => `${toDisplayTemp(c, u.temperature)}°`;
  const hours = slots.filter((h): h is HourlyPoint => h != null);
  const when = scrub ? formatLocalIsoTime(scrub.time, u.timeFormat) : '';
  const wu = windUnitLabel(u.wind);
  switch (metric) {
    case 'conditions': {
      if (scrub) return { primary: t(scrub.tempC), secondary: when, iconId: scrub.iconId as WeatherIconId };
      if (isToday)
        return {
          primary: t(forecast.current.tempC),
          secondary: `H:${t(day.tempMaxC)}  L:${t(day.tempMinC)} · ${day.conditionLabel}`,
          iconId: forecast.current.iconId as WeatherIconId,
        };
      return {
        primary: `${t(day.tempMaxC)}`,
        secondary: `L:${t(day.tempMinC)} · ${day.conditionLabel}`,
        iconId: day.iconId as WeatherIconId,
      };
    }
    case 'precipitation': {
      if (scrub)
        return {
          primary: formatPrecipTotal(scrub.precipMm, u.precipitation),
          secondary: `${scrub.precipProbPct == null ? '—' : `${roundTo5(scrub.precipProbPct)}%`} chance · ${when}`,
        };
      return {
        primary: formatPrecipTotal(day.precipSumMm, u.precipitation),
        secondary: `Total for the day${day.precipProbMaxPct != null ? ` · ${roundTo5(day.precipProbMaxPct)}% chance` : ''}`,
      };
    }
    case 'wind': {
      if (scrub)
        return {
          primary: `${toDisplayWind(scrub.windSpeedKmh, u.wind)} ${wu}`,
          secondary: `Gusts ${toDisplayWind(scrub.windGustKmh, u.wind)} ${wu}${scrub.windDirDeg != null ? ` · ${compassLabel(scrub.windDirDeg)}` : ''} · ${when}`,
        };
      return {
        primary: `${toDisplayWind(day.windSpeedMinKmh, u.wind)}–${toDisplayWind(day.windSpeedMaxKmh, u.wind)} ${wu}`,
        secondary: `Gusts up to ${toDisplayWind(day.windGustMaxKmh, u.wind)} ${wu}${day.windDirDominantDeg != null ? ` · from ${compassLabel(day.windDirDominantDeg)}` : ''}`,
      };
    }
    case 'uv': {
      if (scrub) {
        const v = scrub.uvIndex;
        return { primary: v == null ? '—' : `${Math.round(v)}`, secondary: `${v == null ? 'No UV data' : uvLevel(v)} · ${when}` };
      }
      const max = day.uvIndexMax ?? (finite(hours.map((h) => h.uvIndex)).length ? Math.max(...finite(hours.map((h) => h.uvIndex))) : null);
      return { primary: max == null ? '—' : `${Math.round(max)}`, secondary: max == null ? 'No UV data' : `${uvLevel(max)} · daily maximum` };
    }
    case 'humidity': {
      if (scrub)
        return {
          primary: scrub.humidityPct == null ? '—' : `${Math.round(scrub.humidityPct)}%`,
          secondary: `${scrub.dewPointC != null ? `Dew point ${t(scrub.dewPointC)} · ` : ''}${when}`,
        };
      const a = avg(finite(hours.map((h) => h.humidityPct)));
      const dews = finite(hours.map((h) => h.dewPointC));
      return {
        primary: a == null ? '—' : `${Math.round(a)}%`,
        secondary: `Average${dews.length ? ` · dew point ${t(Math.min(...dews))} to ${t(Math.max(...dews))}` : ''}`,
      };
    }
    case 'feelsLike': {
      if (scrub)
        return {
          primary: scrub.feelsLikeC == null ? '—' : t(scrub.feelsLikeC),
          secondary: `Actual ${t(scrub.tempC)} · ${when}`,
        };
      const fl = finite(hours.map((h) => h.feelsLikeC));
      if (!fl.length) return { primary: '—', secondary: 'No feels-like data' };
      return { primary: t(Math.max(...fl)), secondary: `Feels-like high · low ${t(Math.min(...fl))}` };
    }
    case 'visibility': {
      const du = distanceUnitLabel(u.distance);
      if (scrub)
        return {
          primary: scrub.visibilityKm == null ? '—' : `${toDisplayDistance(scrub.visibilityKm, u.distance)} ${du}`,
          secondary: when,
        };
      const vs = finite(hours.map((h) => h.visibilityKm));
      if (!vs.length) return { primary: '—', secondary: 'No visibility data' };
      return {
        primary: `${toDisplayDistance(Math.min(...vs), u.distance)} ${du}`,
        secondary: `Lowest of the day · up to ${toDisplayDistance(Math.max(...vs), u.distance)} ${du}`,
      };
    }
    case 'pressure': {
      const pu = pressureUnitLabel(u.pressure);
      if (scrub)
        return {
          primary: scrub.pressureHpa == null ? '—' : `${toDisplayPressure(scrub.pressureHpa, u.pressure)} ${pu}`,
          secondary: when,
        };
      const ps = hours.filter((h) => h.pressureHpa != null);
      if (!ps.length) return { primary: '—', secondary: 'No pressure data' };
      const first = ps[0].pressureHpa as number;
      const last = ps[ps.length - 1].pressureHpa as number;
      const trend = last - first > 1 ? 'Rising' : last - first < -1 ? 'Falling' : 'Steady';
      const mean = avg(ps.map((h) => h.pressureHpa as number)) as number;
      return { primary: `${toDisplayPressure(mean, u.pressure)} ${pu}`, secondary: `Daily average · ${trend}` };
    }
  }
}

// ---------------------------------------------------------------------------
// Chart
// ---------------------------------------------------------------------------

const CHART_H = 196;
const PAD_T = 34; // room for the floating readout pill
const PAD_B = 24; // x-axis labels
const PAD_R = 42; // y-axis labels (fits 4-digit hPa / 2-decimal inHg)
const PAD_L = 2;

function useElementWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const cw = Math.round(entries[0]?.contentRect.width ?? el.clientWidth);
      setW((prev) => (prev === cw ? prev : cw));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Split a series into contiguous non-null runs of [x, y] points. */
function runs(values: Array<number | null>, x: (i: number) => number, y: (v: number) => number): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = [];
  let cur: Array<[number, number]> = [];
  values.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) {
      if (cur.length) out.push(cur);
      cur = [];
    } else {
      cur.push([x(i), y(v)]);
    }
  });
  if (cur.length) out.push(cur);
  return out;
}

interface ChartProps {
  model: ChartModel;
  slots: Array<HourlyPoint | null>;
  metric: MetricId;
  nowSlot: number | null;
  scrubIdx: number | null;
  onScrub(idx: number | null): void;
  readout: string | null;
  timeFormat: UnitPreferences['timeFormat'];
  ariaLabel: string;
}

function DayChart({ model, slots, metric, nowSlot, scrubIdx, onScrub, readout, timeFormat, ariaLabel }: ChartProps) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const draggingRef = useRef(false);
  const touchAxisRef = useRef<{ x: number; y: number; locked: 'h' | 'v' | null } | null>(null);
  const gradId = useMemo(() => `dd-grad-${Math.random().toString(36).slice(2, 8)}`, []);

  // In WebKit iOS Safari, block vertical scrolling once a horizontal scrub drag locks so
  // slightly diagonal drags across the chart don't trigger pointercancel.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      touchAxisRef.current = t ? { x: t.clientX, y: t.clientY, locked: null } : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const a = touchAxisRef.current;
      const t = e.touches[0];
      if (!a || !t) return;
      if (!a.locked) {
        const dx = Math.abs(t.clientX - a.x);
        const dy = Math.abs(t.clientY - a.y);
        if (dx > 6 && dx >= dy) a.locked = 'h';
        else if (dy > 8) a.locked = 'v';
      }
      if (a.locked === 'h' && e.cancelable) e.preventDefault();
    };
    const onTouchEnd = () => {
      touchAxisRef.current = null;
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [wrapRef]);

  const W = Math.max(200, width);
  const plotW = W - PAD_L - PAD_R;
  const plotH = CHART_H - PAD_T - PAD_B;
  const slotW = plotW / 24;
  const x = useCallback((i: number) => PAD_L + (i + 0.5) * slotW, [slotW]);
  const { min, max, ticks } = model.domain;
  const y = useCallback((v: number) => PAD_T + plotH - ((v - min) / (max - min || 1)) * plotH, [plotH, min, max]);
  const baseY = PAD_T + plotH;

  const idxFromEvent = (e: ReactPointerEvent<HTMLDivElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    return Math.max(0, Math.min(23, Math.floor((px - PAD_L) / slotW)));
  };

  const hasData = model.primary.some((v) => v != null);

  const primaryRuns = runs(model.primary, x, y);
  const sec = model.secondary;
  const secScale = model.secondaryScale;
  const ySec = secScale ? (v: number) => PAD_T + plotH - ((v - secScale.min) / (secScale.max - secScale.min || 1)) * plotH : y;
  const secondaryRuns = sec ? runs(sec, x, ySec) : [];

  // Vertical gradient stops for line/area series, mapped from the domain.
  const gradStops = useMemo(() => {
    const n = 6;
    return Array.from({ length: n }, (_, k) => {
      const v = max - ((max - min) * k) / (n - 1);
      return { offset: k / (n - 1), color: model.colorAt(v) };
    });
  }, [model, min, max]);

  const scrubPoint = scrubIdx != null ? slots[scrubIdx] : null;
  const scrubVal = scrubIdx != null ? model.primary[scrubIdx] : null;
  const pillHalf = readout ? Math.max(48, Math.min(W / 2 - 4, readout.length * 4.2 + 16)) : 48;
  const pillX = scrubIdx != null ? Math.max(pillHalf, Math.min(W - pillHalf, x(scrubIdx))) : 0;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const cur = scrubIdx ?? nowSlot ?? 12;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onScrub(Math.min(23, cur + (scrubIdx == null ? 0 : 1)));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onScrub(Math.max(0, cur - (scrubIdx == null ? 0 : 1)));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onScrub(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onScrub(23);
    } else if (e.key === 'Escape' && scrubIdx != null) {
      e.stopPropagation();
      onScrub(null);
    }
  };

  const tickHours = [0, 6, 12, 18];
  const iconHours = metric === 'conditions' ? [0, 3, 6, 9, 12, 15, 18, 21] : [];
  const arrowHours = metric === 'wind' ? [0, 3, 6, 9, 12, 15, 18, 21] : [];

  return (
    <div className="mt-3">
      {iconHours.length > 0 && width > 0 && (
        <div className="relative h-7" style={{ width: W }} aria-hidden="true">
          {iconHours.map((hh) => {
            const p = slots[hh];
            return p ? (
              <span key={hh} className="absolute top-0 -translate-x-1/2" style={{ left: x(hh) }}>
                <WeatherIcon id={p.iconId as WeatherIconId} size={22} />
              </span>
            ) : null;
          })}
        </div>
      )}
      <div
        ref={wrapRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={23}
        aria-valuenow={scrubIdx ?? nowSlot ?? 0}
        aria-valuetext={readout ?? 'Use left and right arrow keys to inspect hours'}
        onKeyDown={onKey}
        onBlur={() => onScrub(null)}
        onPointerDown={(e) => {
          if (!hasData) return;
          draggingRef.current = true;
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            /* WebKit throws NotFoundError for non-active/synthetic pointer IDs */
          }
          onScrub(idxFromEvent(e));
        }}
        onPointerMove={(e) => {
          if (!hasData) return;
          if (e.pointerType === 'touch' && touchAxisRef.current?.locked === 'v') {
            draggingRef.current = false;
            onScrub(null);
            return;
          }
          if (draggingRef.current || e.pointerType === 'mouse') onScrub(idxFromEvent(e));
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          if (e.pointerType !== 'mouse') onScrub(null);
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          onScrub(null);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse' && !draggingRef.current) onScrub(null);
        }}
        className="relative w-full cursor-crosshair rounded-[12px] outline-none select-none focus-visible:ring-2 focus-visible:ring-white/50"
        style={{ height: CHART_H, touchAction: 'pan-y' }}
      >
        {width > 0 && (
          <svg width={W} height={CHART_H} className="block overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient id={gradId} x1="0" y1={PAD_T} x2="0" y2={baseY} gradientUnits="userSpaceOnUse">
                {gradStops.map((s) => (
                  <stop key={s.offset} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
              <linearGradient id={`${gradId}-fill`} x1="0" y1={PAD_T} x2="0" y2={baseY} gradientUnits="userSpaceOnUse">
                {gradStops.map((s, k) => (
                  <stop key={s.offset} offset={s.offset} stopColor={s.color} stopOpacity={0.55 - k * 0.08} />
                ))}
              </linearGradient>
            </defs>

            {/* Grid + y ticks */}
            {ticks.map((tv) => (
              <g key={tv}>
                <line x1={PAD_L} x2={PAD_L + plotW} y1={y(tv)} y2={y(tv)} stroke="rgba(255,255,255,0.12)" strokeWidth={1} />
                <text
                  x={W - 2}
                  y={y(tv) + 4}
                  textAnchor="end"
                  fontSize={12}
                  fill="rgba(255,255,255,0.6)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {model.tickLabel(tv)}
                </text>
              </g>
            ))}
            {/* X ticks: 00 06 12 18 */}
            {tickHours.map((hh) => (
              <g key={hh}>
                <line
                  x1={PAD_L + hh * slotW}
                  x2={PAD_L + hh * slotW}
                  y1={PAD_T}
                  y2={baseY}
                  stroke="rgba(255,255,255,0.12)"
                  strokeDasharray="2 3"
                />
                <text
                  x={PAD_L + hh * slotW + 2}
                  y={CHART_H - 6}
                  fontSize={12}
                  fill="rgba(255,255,255,0.6)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {hourLabel(`2000-01-01T${String(hh).padStart(2, '0')}:00`, timeFormat)}
                </text>
              </g>
            ))}

            {/* Primary series */}
            {model.kind === 'bars' &&
              model.primary.map((v, i) =>
                v == null || v <= 0 ? null : (
                  <rect
                    key={i}
                    x={x(i) - slotW * 0.32}
                    width={slotW * 0.64}
                    y={y(Math.min(v, max))}
                    height={Math.max(1.5, baseY - y(Math.min(v, max)))}
                    rx={Math.min(3, slotW * 0.25)}
                    fill={model.colorAt(v)}
                    opacity={scrubIdx == null || scrubIdx === i ? 1 : 0.55}
                  />
                ),
              )}
            {model.kind === 'area' &&
              primaryRuns.map((r, k) =>
                r.length ? (
                  <path
                    key={`a${k}`}
                    d={`${smoothPath(r)} L${r[r.length - 1][0]} ${baseY} L${r[0][0]} ${baseY} Z`}
                    fill={`url(#${gradId}-fill)`}
                  />
                ) : null,
              )}
            {(model.kind === 'line' || model.kind === 'area') &&
              primaryRuns.map((r, k) => (
                <path
                  key={`l${k}`}
                  d={smoothPath(r)}
                  fill="none"
                  stroke={model.kind === 'line' && metric !== 'pressure' ? `url(#${gradId})` : model.stroke}
                  strokeWidth={3}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}

            {/* Secondary series (gusts / chance / actual temp) */}
            {secondaryRuns.map((r, k) => (
              <path
                key={`s${k}`}
                d={smoothPath(r)}
                fill="none"
                stroke="rgba(255,255,255,0.62)"
                strokeWidth={1.75}
                strokeDasharray={model.secondaryKind === 'dashed' ? '4 4' : undefined}
                strokeLinecap="round"
              />
            ))}

            {/* Now marker (today only) */}
            {nowSlot != null && scrubIdx == null && model.primary[nowSlot] != null && (
              <g>
                <line x1={x(nowSlot)} x2={x(nowSlot)} y1={PAD_T} y2={baseY} stroke="rgba(255,255,255,0.45)" strokeDasharray="3 3" />
                {model.kind !== 'bars' && (
                  <circle
                    cx={x(nowSlot)}
                    cy={y(model.primary[nowSlot] as number)}
                    r={5}
                    fill="#FFFFFF"
                    stroke="rgba(0,0,0,0.35)"
                    strokeWidth={1.5}
                  />
                )}
              </g>
            )}

            {/* Crosshair */}
            {scrubIdx != null && (
              <g>
                <line x1={x(scrubIdx)} x2={x(scrubIdx)} y1={PAD_T - 4} y2={baseY} stroke="#FFFFFF" strokeWidth={1.5} />
                {scrubVal != null && model.kind !== 'bars' && (
                  <circle cx={x(scrubIdx)} cy={y(scrubVal)} r={6} fill="#FFFFFF" stroke="rgba(0,0,0,0.35)" strokeWidth={1.5} />
                )}
              </g>
            )}

            {/* Wind direction arrows */}
            {arrowHours.map((hh) => {
              const p = slots[hh];
              if (!p || p.windDirDeg == null) return null;
              return (
                <g key={`arr${hh}`} transform={`translate(${x(hh)} ${baseY - 10}) rotate(${(p.windDirDeg + 180) % 360})`} opacity={0.85}>
                  <path d="M0 -6 L4 3 L0 1 L-4 3 Z" fill="#FFFFFF" />
                </g>
              );
            })}
          </svg>
        )}

        {/* Floating readout pill */}
        {scrubIdx != null && readout && scrubPoint && (
          <div
            className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-full bg-white px-3 py-1 text-[13px] font-semibold whitespace-nowrap text-[#1C2430] shadow-lg tabular-nums"
            style={{ left: pillX }}
          >
            {readout}
          </div>
        )}

        {!hasData && (
          <div className="absolute inset-0 flex items-center justify-center text-center text-[14px] text-white/60">
            No hourly {METRICS.find((m) => m.id === metric)?.label.toLowerCase()} data for this day
          </div>
        )}
      </div>
      {model.legend && hasData && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-white/65" aria-hidden="true">
          {model.legend.map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1.5">
              <svg width="18" height="6">
                <line x1="1" x2="17" y1="3" y2="3" stroke={l.color} strokeWidth={l.dashed ? 1.75 : 3} strokeDasharray={l.dashed ? '4 3' : undefined} strokeLinecap="round" />
              </svg>
              {l.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function readoutFor(metric: MetricId, p: HourlyPoint, u: UnitPreferences): string {
  const time = formatLocalIsoTime(p.time, u.timeFormat);
  const t = (c: number) => `${toDisplayTemp(c, u.temperature)}°`;
  switch (metric) {
    case 'conditions':
      return `${time} · ${t(p.tempC)}`;
    case 'feelsLike':
      return `${time} · ${p.feelsLikeC == null ? '—' : t(p.feelsLikeC)}`;
    case 'precipitation':
      return `${time} · ${formatPrecipTotal(p.precipMm, u.precipitation)}${p.precipProbPct != null ? ` · ${roundTo5(p.precipProbPct)}%` : ''}`;
    case 'wind':
      return `${time} · ${toDisplayWind(p.windSpeedKmh, u.wind)}–${toDisplayWind(p.windGustKmh, u.wind)} ${windUnitLabel(u.wind)}`;
    case 'uv':
      return `${time} · UV ${p.uvIndex == null ? '—' : Math.round(p.uvIndex)}`;
    case 'humidity':
      return `${time} · ${p.humidityPct == null ? '—' : `${Math.round(p.humidityPct)}%`}`;
    case 'visibility':
      return `${time} · ${p.visibilityKm == null ? '—' : `${toDisplayDistance(p.visibilityKm, u.distance)} ${distanceUnitLabel(u.distance)}`}`;
    case 'pressure':
      return `${time} · ${p.pressureHpa == null ? '—' : `${toDisplayPressure(p.pressureHpa, u.pressure)} ${pressureUnitLabel(u.pressure)}`}`;
  }
}

// ---------------------------------------------------------------------------
// Sheet
// ---------------------------------------------------------------------------

function SummaryTile({ label, value, sub, icon }: { label: string; value: string; sub?: string; icon?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[14px] bg-white/[0.07] px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[12px] font-semibold tracking-[0.03em] text-white/60 uppercase">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 text-[18px] leading-snug font-medium text-white tabular-nums break-words">{value}</div>
      {sub && <div className="mt-0.5 text-[13px] leading-snug text-white/62 tabular-nums">{sub}</div>}
    </div>
  );
}

/**
 * Moon disc lit by phase (0 new → 0.5 full → 1 new). Terminator is an ellipse with
 * rx = r·|cos 2πp|; mirrored in the southern hemisphere where the lit side flips.
 */
export function MoonGlyph({ phase, size = 16, southern = false }: { phase: number; size?: number; southern?: boolean }) {
  const r = 7;
  const p = ((phase % 1) + 1) % 1;
  const k = (1 - Math.cos(2 * Math.PI * p)) / 2; // illuminated fraction
  const rx = Math.max(0.01, r * Math.abs(Math.cos(2 * Math.PI * p)));
  const waxing = p < 0.5;
  const top = `8 ${8 - r}`;
  const bottom = `8 ${8 + r}`;
  const d = waxing
    ? `M${top} A${r} ${r} 0 0 1 ${bottom} A${rx} ${r} 0 0 ${k < 0.5 ? 0 : 1} ${top} Z`
    : `M${top} A${r} ${r} 0 0 0 ${bottom} A${rx} ${r} 0 0 ${k < 0.5 ? 1 : 0} ${top} Z`;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" style={southern ? { transform: 'scaleX(-1)' } : undefined}>
      <circle cx="8" cy="8" r={r} fill="rgba(255,255,255,0.18)" />
      {k > 0.01 && (k > 0.99 ? <circle cx="8" cy="8" r={r} fill="#F2F2F7" /> : <path d={d} fill="#F2F2F7" />)}
    </svg>
  );
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDate(dateIso: string): string {
  return `${Number(dateIso.slice(8, 10))} ${MONTHS_SHORT[Number(dateIso.slice(5, 7)) - 1] ?? ''}`;
}

function moonTimes(m: MoonInfo, tf: UnitPreferences['timeFormat']): { value: string; sub: string } {
  if (m.alwaysUp) return { value: 'Up all day', sub: 'No moonrise or moonset' };
  if (m.alwaysDown) return { value: 'Below horizon', sub: 'No moonrise or moonset' };
  const rise = m.moonrise ? formatLocalIsoTime(m.moonrise, tf) : '—';
  const set = m.moonset ? formatLocalIsoTime(m.moonset, tf) : '—';
  return { value: rise, sub: `Moonset ${set}` };
}

/** Day Detail sheet (SPEC §5.4.1). */
export function DayDetailSheet() {
  const { sheet, closeSheet, forecasts, locations, settings, nowMs, ensureForecast } = useApp();
  const open = sheet?.kind === 'dayDetail';
  const params = sheet?.kind === 'dayDetail' ? sheet : null;
  const locationId = params?.locationId ?? '';
  const entry = forecasts[locationId];
  const forecast = entry?.forecast ?? null;
  const location = locations.find((l) => l.id === locationId);
  const u = settings.units;

  const [dayIndex, setDayIndex] = useState(params?.dayIndex ?? 0);
  const [metric, setMetric] = useState<MetricId>(MODE_TO_METRIC[params?.mode ?? 'conditions']);
  const [scrubIdx, setScrubIdx] = useState<number | null>(null);

  // Re-sync when the sheet is re-opened with new params.
  useEffect(() => {
    if (!params) return;
    setDayIndex(params.dayIndex);
    setMetric(MODE_TO_METRIC[params.mode]);
    setScrubIdx(null);
  }, [params?.locationId, params?.dayIndex, params?.mode]);

  // The 24h chart needs the full hourly payload.
  useEffect(() => {
    if (open && locationId) ensureForecast(locationId, 'full');
  }, [open, locationId, ensureForecast]);

  const daily = forecast?.daily ?? [];
  const safeIndex = Math.max(0, Math.min(dayIndex, daily.length - 1));
  const rawDay = daily[safeIndex] ?? null;
  const tz = forecast?.timezone ?? location?.timezone ?? 'UTC';
  const todayDate = localDateIso(nowMs, tz);
  const isToday = rawDay?.date === todayDate;
  // Spec §5.1.4: Today's H/L is expanded by the current temperature so we never show H:5° while it's 6° now.
  const day = useMemo<DailyPoint | null>(() => {
    if (!rawDay || !forecast || !isToday) return rawDay;
    const r = todayRange(forecast);
    return { ...rawDay, tempMinC: r.minC, tempMaxC: r.maxC };
  }, [rawDay, forecast, isToday]);

  const slots = useMemo(() => (forecast && day ? slotsForDay(forecast.hourly, day.date) : []), [forecast, day]);
  const model = useMemo(() => (slots.length ? buildModel(metric, slots, u) : null), [metric, slots, u]);
  const nowSlot = isToday ? Number(localNowIso(nowMs, tz).slice(11, 13)) : null;
  const scrubPoint = scrubIdx != null ? (slots[scrubIdx] ?? null) : null;

  const onScrub = useCallback((idx: number | null) => setScrubIdx((prev) => (prev === idx ? prev : idx)), []);

  const selectDay = (i: number) => {
    setDayIndex(i);
    setScrubIdx(null);
  };

  const title = day ? formatLongDate(day.date) : 'Forecast';
  const headline = forecast && day ? headlineFor(metric, day, slots, scrubPoint, u, forecast, isToday) : null;
  const readout = scrubPoint ? readoutFor(metric, scrubPoint, u) : null;

  // Daily summary
  const summary = useMemo(() => {
    if (!day) return null;
    const t = (c: number) => `${toDisplayTemp(c, u.temperature)}°`;
    const wu = windUnitLabel(u.wind);
    const hours = slots.filter((h): h is HourlyPoint => h != null);
    const hum = avg(finite(hours.map((h) => h.humidityPct)));
    const parts: string[] = [];
    parts.push(`${isToday ? 'Today' : formatLongDate(day.date).split(',')[0]}: ${day.conditionLabel.toLowerCase()}, high ${t(day.tempMaxC)}, low ${t(day.tempMinC)}.`);
    if (day.precipSumMm >= 0.2) {
      const kind = day.precipType === 'snow' ? 'snow' : day.precipType === 'mixed' ? 'mixed precipitation' : 'rain';
      parts.push(
        `Expect ${formatPrecipTotal(day.precipSumMm, u.precipitation)} of ${kind}${day.precipProbMaxPct != null ? ` (${roundTo5(day.precipProbMaxPct)}% chance)` : ''}.`,
      );
    } else if (day.precipProbMaxPct != null && day.precipProbMaxPct >= 20) {
      parts.push(`${roundTo5(day.precipProbMaxPct)}% chance of precipitation.`);
    } else {
      parts.push('No significant precipitation expected.');
    }
    parts.push(
      `Wind ${toDisplayWind(day.windSpeedMinKmh, u.wind)}–${toDisplayWind(day.windSpeedMaxKmh, u.wind)} ${wu}, gusts to ${toDisplayWind(day.windGustMaxKmh, u.wind)} ${wu}${day.windDirDominantDeg != null ? ` from the ${compassLabel(day.windDirDominantDeg)}` : ''}.`,
    );
    return { text: parts.join(' '), hum };
  }, [day, slots, u, isToday]);

  // Engine's one-sentence summary (uses today's current-temp-expanded H/L so it matches the tiles).
  const sentence = useMemo(() => {
    if (!forecast || !day) return '';
    try {
      const f = isToday ? { ...forecast, daily: forecast.daily.map((d, i) => (i === safeIndex ? day : d)) } : forecast;
      return daySummary(f, safeIndex, u);
    } catch {
      return '';
    }
  }, [forecast, day, safeIndex, isToday, u]);

  // Rolling 24 h totals + outlook only make sense for today.
  const nowBucket = Math.floor(nowMs / 600_000) * 600_000; // 10-min buckets: avoid recomputing every 30 s tick
  const totals = useMemo(() => (forecast && isToday ? precipTotals(forecast, nowMs) : null), [forecast, isToday, nowBucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const outlook = useMemo(
    () => (forecast && isToday ? precipOutlook(forecast, nowMs, u.timeFormat) : null),
    [forecast, isToday, nowBucket, u.timeFormat], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const lat = location?.lat ?? null;
  const lon = location?.lon ?? null;
  const moon = useMemo(() => {
    if (!day || lat == null || lon == null) return null;
    try {
      const at = isToday ? nowBucket : zonedIsoToEpoch(`${day.date}T12:00`, tz, forecast?.utcOffsetSeconds ?? 0);
      return moonInfo(at, lat, lon, tz);
    } catch {
      return null;
    }
  }, [day?.date, isToday, nowBucket, lat, lon, tz, forecast?.utcOffsetSeconds]); // eslint-disable-line react-hooks/exhaustive-deps
  const moonRiseSet = moon ? moonTimes(moon, u.timeFormat) : null;

  const metricLabel = METRICS.find((m) => m.id === metric)?.label ?? '';

  return (
    <Sheet open={open} onClose={closeSheet} title={title} subtitle={location?.name}>
      {!forecast || !day ? (
        <div className="py-12 text-center text-[15px] text-white/70" role="status">
          {entry?.status === 'error' ? (entry.error ?? 'Could not load the forecast.') : 'Loading forecast…'}
        </div>
      ) : (
        <>
          {/* 10-day mini selector */}
          {/* Scrolls horizontally when a BYOK source returns more than ~10 days (narrow phones). */}
          <div
            className="-mx-1 mt-1 flex justify-between gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            role="tablist"
            aria-label="Select day"
          >
            {daily.map((d, i) => {
              const active = i === safeIndex;
              const today = d.date === todayDate;
              return (
                <button
                  key={d.date}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => selectDay(i)}
                  className="flex min-w-[29px] flex-1 flex-col items-center gap-1 py-1"
                >
                  <span className="sr-only">{today ? `Today, ${formatLongDate(d.date)}` : formatLongDate(d.date)}</span>
                  <span aria-hidden="true" className={`text-[12px] font-semibold ${today ? 'text-[#00C0E8]' : 'text-white/65'}`}>
                    {weekdayShort(d.date).charAt(0)}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`flex h-7 w-7 min-[390px]:h-8 min-[390px]:w-8 items-center justify-center rounded-full text-[14px] min-[390px]:text-[15px] font-semibold tabular-nums transition-colors ${
                      active
                        ? today
                          ? 'bg-[#00C0E8] text-[#05202E]'
                          : 'bg-white text-[#1C2430]'
                        : today
                          ? 'text-[#00C0E8]'
                          : 'text-white hover:bg-white/10'
                    }`}
                  >
                    {Number(d.date.slice(8, 10))}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Headline + metric dropdown */}
          <div className="mt-4" aria-live="polite">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {headline?.iconId && <WeatherIcon id={headline.iconId} size={30} />}
                <span className="truncate text-[28px] min-[390px]:text-[34px] leading-none font-medium tracking-[-0.02em] text-white tabular-nums">
                  {headline?.primary}
                </span>
              </div>
              <div className="relative shrink-0">
                <select
                  aria-label="Metric"
                  value={metric}
                  onChange={(e) => {
                    setMetric(e.target.value as MetricId);
                    setScrubIdx(null);
                  }}
                  // 16px so iOS Safari never auto-zooms when opening the picker.
                  className="h-9 cursor-pointer appearance-none rounded-full bg-white/14 pr-8 pl-3.5 text-[16px] font-semibold text-white outline-none hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/50"
                >
                  {METRICS.map((m) => (
                    <option key={m.id} value={m.id} className="bg-[#2C323C] text-white">
                      {m.label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-white/80" aria-hidden="true" />
              </div>
            </div>
            <p className="mt-1.5 text-[14px] leading-snug text-white/75 tabular-nums">{headline?.secondary}</p>
          </div>

          {model && (
            <DayChart
              model={model}
              slots={slots}
              metric={metric}
              nowSlot={nowSlot}
              scrubIdx={scrubIdx}
              onScrub={onScrub}
              readout={readout}
              timeFormat={u.timeFormat}
              ariaLabel={`${metricLabel} chart for ${formatLongDate(day.date)}`}
            />
          )}
          {forecast.detailLevel === 'summary' && (
            <p className="mt-2 text-[13px] text-white/60" role="status">
              Loading hourly detail…
            </p>
          )}

          {/* Daily summary */}
          {summary && (
            <section className="mt-5" aria-label="Daily summary">
              <h3 className="mb-2 px-1 text-[13px] font-semibold tracking-[0.03em] text-white/62 uppercase">Daily Summary</h3>
              <p className="rounded-[14px] bg-white/[0.07] px-3.5 py-3 text-[15px] leading-relaxed text-white/90">
                {sentence || summary.text}
                {outlook && outlook.text && outlook.kind !== 'unknown' ? (
                  <span className="mt-1.5 block text-white/75">{outlook.text}</span>
                ) : null}
              </p>
              <div className="mt-2.5 grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-3">
                <SummaryTile
                  label="High / Low"
                  value={`${toDisplayTemp(day.tempMaxC, u.temperature)}° / ${toDisplayTemp(day.tempMinC, u.temperature)}°`}
                  sub={day.conditionLabel}
                />
                <SummaryTile
                  label="Precipitation"
                  value={formatPrecipTotal(day.precipSumMm, u.precipitation)}
                  sub={day.precipProbMaxPct != null ? `${roundTo5(day.precipProbMaxPct)}% chance` : undefined}
                />
                <SummaryTile
                  label="Wind"
                  value={`${toDisplayWind(day.windSpeedMaxKmh, u.wind)} ${windUnitLabel(u.wind)}`}
                  sub={`Gusts ${toDisplayWind(day.windGustMaxKmh, u.wind)}${day.windDirDominantDeg != null ? ` · ${compassLabel(day.windDirDominantDeg)}` : ''}`}
                  icon={
                    day.windDirDominantDeg != null ? (
                      <ArrowUp size={12} aria-hidden="true" style={{ transform: `rotate(${(day.windDirDominantDeg + 180) % 360}deg)` }} />
                    ) : undefined
                  }
                />
                <SummaryTile
                  label="UV Index"
                  value={day.uvIndexMax != null ? `${Math.round(day.uvIndexMax)}` : '—'}
                  sub={day.uvIndexMax != null ? uvLevel(day.uvIndexMax) : undefined}
                />
                {day.polar === 'day' ? (
                  <SummaryTile label="Daylight" value="Midnight sun" sub="Sun stays above horizon" icon={<SunriseIcon size={16} />} />
                ) : day.polar === 'night' ? (
                  <SummaryTile label="Daylight" value="Polar night" sub="Sun stays below horizon" icon={<SunsetIcon size={16} />} />
                ) : (
                  <>
                    <SummaryTile
                      label="Sunrise"
                      value={day.sunrise ? formatLocalIsoTime(day.sunrise, u.timeFormat) : '—'}
                      icon={<SunriseIcon size={16} />}
                    />
                    <SummaryTile
                      label="Sunset"
                      value={day.sunset ? formatLocalIsoTime(day.sunset, u.timeFormat) : '—'}
                      icon={<SunsetIcon size={16} />}
                    />
                  </>
                )}
                {summary.hum != null && <SummaryTile label="Humidity" value={`${Math.round(summary.hum)}%`} sub="Average" />}
                {totals && totals.last24hMm != null && (
                  <SummaryTile
                    label="Last 24 h"
                    value={formatPrecipTotal(totals.last24hMm, u.precipitation)}
                    sub={totals.next24hMm != null ? `Next 24 h: ${formatPrecipTotal(totals.next24hMm, u.precipitation)}` : undefined}
                  />
                )}
                {totals && totals.last24hMm == null && totals.next24hMm != null && (
                  <SummaryTile label="Next 24 h" value={formatPrecipTotal(totals.next24hMm, u.precipitation)} sub="Expected precipitation" />
                )}
                {moon && (
                  <SummaryTile
                    label="Moon"
                    icon={<MoonGlyph phase={moon.phase} size={14} southern={(lat ?? 0) < 0} />}
                    value={moon.phaseName}
                    sub={`${moon.illuminationPct}% lit${
                      moon.phaseName !== 'Full Moon' ? ` · Full ${shortDate(moon.nextFullMoonDate)}` : ` · New ${shortDate(moon.nextNewMoonDate)}`
                    }`}
                  />
                )}
                {moonRiseSet && <SummaryTile label="Moonrise" value={moonRiseSet.value} sub={moonRiseSet.sub} />}
              </div>
              <p className="mt-3 px-1 text-[12px] text-white/62">
                {forecast.providerLabel}
                {forecast.fallbackNote ? ` · ${forecast.fallbackNote}` : ''}
              </p>
            </section>
          )}
        </>
      )}
    </Sheet>
  );
}
