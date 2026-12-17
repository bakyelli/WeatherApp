import { describe, expect, it } from 'vitest';
import {
  dotPct,
  globalTempRange,
  hourlyWindChart,
  precipBucketHeightPx,
  precipBuckets,
  precipHourlyFillPct,
  tempBarSlice,
  tempGradientCss,
  tempToColor,
  todayRange,
  windGradientStops,
  windScaleMax10d,
  windSparkline,
  windToColor,
} from './forecastCharts';
import { buildHourlyTimeline } from './sunMoon';
import { at, makeForecast } from './testFixtures';

describe('absolute color ramps', () => {
  it('hits stops exactly and clamps', () => {
    expect(tempToColor(5)).toBe('#61CEE3');
    expect(tempToColor(-20)).toBe('#5E5CE6');
    expect(tempToColor(-35)).toBe('#5E5CE6');
    expect(tempToColor(45)).toBe('#E03A3A');
    expect(windToColor(0)).toBe('#22BAD1');
    expect(windToColor(150)).toBe('#E03B6A');
    expect(windToColor(50)).toBe('#F5B727');
  });
  it('interpolates between stops', () => {
    // halfway between #52B2E8 (0°) and #61CEE3 (5°)
    expect(tempToColor(2.5)).toBe('#5AC0E6');
  });
  it('builds a 2 °C-sampled gradient', () => {
    const g = tempGradientCss(2, 7);
    expect(g.startsWith('linear-gradient(90deg, #')).toBe(true);
    expect(g.match(/#/g)?.length).toBe(4); // 2, 4, 6, 7 °C
    expect(tempGradientCss(3, 3)).toContain('0%');
  });
  it('wind gradient stops end at 1', () => {
    const s = windGradientStops(40);
    expect(s[0]).toEqual({ offset: 0, color: '#22BAD1' });
    expect(s[s.length - 1].offset).toBe(1);
  });
});

describe('temperature range bar', () => {
  it('positions capsules on the global absolute scale', () => {
    expect(tempBarSlice(2, 7, 0, 10)).toEqual({ leftPct: 20, widthPct: 50 });
    expect(tempBarSlice(0, 10, 0, 10)).toEqual({ leftPct: 0, widthPct: 100 });
  });
  it('handles min === max with a minimum width and no overflow', () => {
    const s = tempBarSlice(5, 5, 5, 5);
    expect(s.widthPct).toBe(6);
    expect(s.leftPct).toBe(0);
    const t = tempBarSlice(10, 10, 0, 10);
    expect(t.leftPct + t.widthPct).toBeLessThanOrEqual(100);
  });
  it('expands Today by the current temperature', () => {
    const hot = makeForecast({ currentTempC: 9 });
    expect(todayRange(hot)).toEqual({ minC: 2, maxC: 9 });
    const cold = makeForecast({ currentTempC: -1 });
    expect(todayRange(cold)).toEqual({ minC: -1, maxC: 7 });
    expect(globalTempRange(hot)).toEqual({ globalMin: 2, globalMax: 9 });
  });
  it('clamps the Today dot', () => {
    expect(dotPct(5, 0, 10)).toBe(50);
    expect(dotPct(12, 0, 10)).toBe(100);
    expect(dotPct(-3, 0, 10)).toBe(0);
    expect(dotPct(5, 5, 5)).toBe(0);
  });
});

describe('precipitation', () => {
  it('hourly fill is piecewise non-linear', () => {
    expect(precipHourlyFillPct(0)).toBe(0);
    expect(precipHourlyFillPct(1.25)).toBeCloseTo(20.5);
    expect(precipHourlyFillPct(2.5)).toBeCloseTo(33);
    expect(precipHourlyFillPct(5.05)).toBeCloseTo(49.5);
    expect(precipHourlyFillPct(7.6)).toBeCloseTo(66);
    expect(precipHourlyFillPct(25)).toBeCloseTo(100);
    expect(precipHourlyFillPct(80)).toBe(100);
  });
  it('bucket heights are piecewise non-linear', () => {
    expect(precipBucketHeightPx(0)).toBe(0);
    expect(precipBucketHeightPx(0.1)).toBe(2);
    expect(precipBucketHeightPx(0.2)).toBe(2);
    expect(precipBucketHeightPx(1.1)).toBeCloseTo(5.5);
    expect(precipBucketHeightPx(2)).toBeCloseTo(8);
    expect(precipBucketHeightPx(8)).toBeCloseTo(18);
    expect(precipBucketHeightPx(14)).toBeCloseTo(23);
    expect(precipBucketHeightPx(50)).toBe(28);
  });
  it('sums 12 two-hour buckets incl. elapsed hours today, in the city timezone', () => {
    const tz = 'America/Los_Angeles';
    const f = makeForecast({
      timezone: tz,
      utcOffsetSeconds: -28800,
      sunrise: '07:20',
      sunset: '16:55',
      hour: (t) => {
        if (t === '2026-12-17T00:00' || t === '2026-12-17T01:00') return { precipMm: 1 };
        if (t === '2026-12-17T14:00') return { precipMm: 0.15 };
        if (t === '2026-12-16T23:00') return { precipMm: 9 }; // yesterday — must not leak in
        return {};
      },
    });
    // 21:30Z = 13:30 in LA (but 22:30 in Zurich / 00:30 next day in Istanbul)
    const now = Date.UTC(2026, 11, 17, 21, 30);
    const b = precipBuckets(f, 0, now);
    expect(b).toHaveLength(12);
    expect(b[0].sumMm).toBe(2);
    expect(b[0].heightPx).toBeCloseTo(8);
    expect(b[7].sumMm).toBe(0.15);
    expect(b[7].heightPx).toBe(2);
    expect(b.filter((x) => x.isCurrent).length).toBe(1);
    expect(b[6].isCurrent).toBe(true);
    // daylight: bucket starts 8,10,12,14,16 (>= 7.33 && < 16.92)
    expect(b.map((x) => x.isDay)).toEqual([false, false, false, false, true, true, true, true, true, false, false, false]);
    // other days have no current bucket
    expect(precipBuckets(f, 1, now).some((x) => x.isCurrent)).toBe(false);
  });
});

describe('wind', () => {
  const f = makeForecast({
    hour: (t) => {
      if (t.startsWith('2026-12-20')) return { windSpeedKmh: 28, windGustKmh: 50 };
      if (t === '2026-12-17T10:00') return { windSpeedKmh: 20, windGustKmh: 12 }; // gust < speed
      return {};
    },
    day: (d) => (d === '2026-12-20' ? { windGustMaxKmh: 50, windSpeedMaxKmh: 28 } : {}),
  });
  it('shares one 10-day scale', () => {
    expect(windScaleMax10d(f)).toBeCloseTo(55);
    expect(windScaleMax10d(makeForecast({ hour: () => ({ windSpeedKmh: 2, windGustKmh: 4 }), day: () => ({ windGustMaxKmh: 4, windSpeedMaxKmh: 2 }) }))).toBe(30);
  });
  it('splits Today at nowX and keeps other days solid', () => {
    const now = at('2026-12-17T12:00');
    const today = windSparkline(f, 0, now, { width: 108, height: 28, scaleMax: 55 });
    expect(today.nowX).toBeCloseTo(54);
    expect(today.pastPath).not.toBe('');
    expect(today.futurePath).not.toBe('');
    expect(today.sunriseFrac).toBeCloseTo(500 / 1440);
    expect(today.hasHourly).toBe(true);
    const other = windSparkline(f, 3, now, { width: 108, height: 28, scaleMax: 55 });
    expect(other.nowX).toBeNull();
    expect(other.maxKmh).toBe(28);
    expect(other.minKmh).toBe(28);
  });
  it('clamps gust >= speed in the hourly chart and uses 1.15 headroom', () => {
    const now = at('2026-12-17T09:30');
    const items = buildHourlyTimeline(f, now, { spliceSunEvents: false, hours: 4 });
    const chart = hourlyWindChart(items, null, { pitch: 73, height: 70 });
    expect(chart.scaleMax).toBeCloseTo(22 * 1.15); // max(18, 22 × 1.15)
    expect(hourlyWindChart(items, null, { pitch: 73, height: 70, minScale: 30 }).scaleMax).toBe(30);
    // calm wind stays above the bottom pad (clear of the 20px corner radius)
    expect(Math.max(...chart.itemY)).toBeLessThanOrEqual(70 - 8);
    expect(chart.gradientY1).toBe(62);
    expect(chart.nowX).toBe(36.5);
    expect(chart.width).toBe(5 * 73);
    // speed 20 at the 10:00 column; with gust clamped the band never dips below the line
    const big = makeForecast({ hour: () => ({ windSpeedKmh: 40, windGustKmh: 10 }) });
    const it2 = buildHourlyTimeline(big, now, { spliceSunEvents: false, hours: 3 });
    big.current.windGustKmh = 10;
    const c2 = hourlyWindChart(it2, null, { pitch: 73, height: 70 });
    expect(c2.scaleMax).toBeCloseTo(40 * 1.15);
  });
});
