import { describe, expect, it } from 'vitest';
import { formatClock, formatLocalIsoTime, hourLabel } from './time';
import { beaufort, formatTemp, toDisplayTemp, toDisplayWind } from './units';
import { hourlyWindChart, windGradientStops, windScaleMax10d, windToColor, WIND_STOPS } from './forecastCharts';
import { buildHourlyTimeline } from './sunMoon';
import { at, makeForecast } from './testFixtures';

describe('12-hour formatting edges', () => {
  it('midnight / noon / leading zeros', () => {
    expect(hourLabel('2026-12-17T00:00', '12h')).toBe('12AM');
    expect(hourLabel('2026-12-17T12:00', '12h')).toBe('12PM');
    expect(hourLabel('2026-12-17T23:00', '12h')).toBe('11PM');
    expect(hourLabel('2026-12-17T00:00', '24h')).toBe('00');
    expect(formatLocalIsoTime('2026-12-17T00:05', '12h')).toBe('12:05 AM');
    expect(formatLocalIsoTime('2026-12-17T12:30', '12h')).toBe('12:30 PM');
    expect(formatLocalIsoTime('2026-12-17T07:04', '24h')).toBe('07:04');
  });
  it('city clock is host-timezone independent', () => {
    const ms = Date.UTC(2026, 11, 17, 23, 30);
    expect(formatClock(ms, 'Pacific/Apia', '24h')).toBe('12:30');
    expect(formatClock(ms, 'America/Los_Angeles', '12h')).toBe('3:30 PM');
    expect(formatClock(ms, 'Asia/Kolkata', '24h')).toBe('05:00');
  });
  it('timeline labels in 12 h incl. spliced sunset', () => {
    const f = makeForecast({ sunset: '16:36' });
    const items = buildHourlyTimeline(f, at('2026-12-17T14:10'), { spliceSunEvents: true, hours: 4, timeFormat: '12h' });
    expect(items.map((i) => i.label)).toEqual(['Now', '3PM', '4PM', '4:36 PM', '5PM', '6PM']);
  });
});

describe('negative temperatures and -0', () => {
  it('never renders -0', () => {
    expect(formatTemp(-0.4, 'C')).toBe('0°');
    expect(formatTemp(-0, 'C')).toBe('0°');
    expect(formatTemp(-0.6, 'C')).toBe('-1°');
    expect(formatTemp(-17.8, 'F')).toBe('0°');
    expect(toDisplayTemp(-40, 'F')).toBe(-40);
    expect(toDisplayTemp(Number.NaN, 'C')).toBe(0);
  });
});

describe('very high winds', () => {
  it('units clamp sensibly', () => {
    expect(beaufort(117)).toBe(11);
    expect(beaufort(118)).toBe(12);
    expect(beaufort(300)).toBe(12);
    expect(toDisplayWind(250, 'kt')).toBe(135);
    expect(toDisplayWind(250, 'ms')).toBe(69);
    expect(windToColor(400)).toBe(WIND_STOPS[WIND_STOPS.length - 1][1].toUpperCase());
  });
  it('charts scale to hurricane gusts without NaN or overflow', () => {
    const f = makeForecast({ hour: (_t, i) => ({ windSpeedKmh: 120 + (i % 5) * 10, windGustKmh: 210 }) });
    expect(windScaleMax10d(f)).toBeCloseTo(231, 0);
    const items = buildHourlyTimeline(f, at('2026-12-17T12:00'), { spliceSunEvents: false, hours: 24 });
    const c = hourlyWindChart(items, null, { pitch: 73, height: 70 });
    expect(c.scaleMax).toBeCloseTo(210 * 1.15, 5);
    expect(c.areaPath).not.toContain('NaN');
    for (const y of c.itemY) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(70);
    }
    const stops = windGradientStops(c.scaleMax);
    expect(stops[stops.length - 1].offset).toBe(1);
    expect(stops.every((s) => s.offset >= 0 && s.offset <= 1)).toBe(true);
  });
});
