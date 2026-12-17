import { describe, expect, it } from 'vitest';
import type { UnitPreferences } from '../types';
import { daySummary, precipOutlook, precipTotals } from './outlook';
import { at, makeForecast } from './testFixtures';

const METRIC: UnitPreferences = { temperature: 'C', wind: 'kmh', precipitation: 'mm', pressure: 'hPa', distance: 'km', timeFormat: '24h' };
const IMPERIAL: UnitPreferences = { temperature: 'F', wind: 'mph', precipitation: 'in', pressure: 'inHg', distance: 'mi', timeFormat: '12h' };
const NOW = at('2026-12-17T12:20');

const wetAt = (hours: Record<string, number>, type: 'rain' | 'snow' = 'rain') =>
  makeForecast({
    hour: (time) => (hours[time] != null ? { precipMm: hours[time], precipType: type } : {}),
  });

describe('precipTotals', () => {
  it('sums the 24 h before and after now by true instant', () => {
    const f = wetAt({ '2026-12-16T13:00': 1, '2026-12-17T12:00': 2, '2026-12-17T13:00': 0.5, '2026-12-18T12:00': 3, '2026-12-18T13:00': 9 });
    // past window (12-16 12:20, 12-17 12:20] → 1 + 2; next (12:20, +24h] → 0.5 + 3
    expect(precipTotals(f, NOW)).toEqual({ last24hMm: 3, next24hMm: 3.5 });
  });
  it('returns null for a side without enough data (summary / short BYOK horizon)', () => {
    const f = makeForecast({ days: 1 });
    f.hourly = f.hourly.filter((h) => h.time >= '2026-12-17T10:00');
    expect(precipTotals(f, NOW)).toEqual({ last24hMm: null, next24hMm: null });
    expect(precipTotals({ ...f, hourly: [] }, NOW)).toEqual({ last24hMm: null, next24hMm: null });
  });
  it('ignores negative / NaN amounts', () => {
    const f = wetAt({ '2026-12-17T14:00': -1, '2026-12-17T15:00': Number.NaN, '2026-12-17T16:00': 0.26 });
    expect(precipTotals(f, NOW).next24hMm).toBe(0.3);
  });
});

describe('precipOutlook', () => {
  it('dry 24 h', () => {
    expect(precipOutlook(makeForecast(), NOW)).toMatchObject({ kind: 'none', text: 'No rain expected in the next 24 h.' });
  });
  it('rain later today, labelled like the hourly strip column', () => {
    const f = wetAt({ '2026-12-17T21:00': 1.2, '2026-12-17T22:00': 2 });
    expect(precipOutlook(f, NOW)).toMatchObject({ kind: 'later', text: 'Rain expected around 21:00.', atIso: '2026-12-17T21:00' });
    expect(precipOutlook(f, NOW, '12h').text).toBe('Rain expected around 9:00 PM.');
  });
  it('tomorrow + snow + ignores trace amounts', () => {
    const f = wetAt({ '2026-12-17T15:00': 0.05, '2026-12-18T03:00': 0.8 }, 'snow');
    expect(precipOutlook(f, NOW).text).toBe('Snow expected tomorrow around 03:00.');
  });
  it('within the hour', () => {
    const f = wetAt({ '2026-12-17T13:00': 0.4 });
    expect(precipOutlook(f, NOW)).toMatchObject({ kind: 'soon', text: 'Rain expected within the hour.' });
  });
  it('raining now → when it stops (a single dry gap is not a stop)', () => {
    const f = wetAt({ '2026-12-17T12:00': 1, '2026-12-17T13:00': 1, '2026-12-17T14:00': 0, '2026-12-17T15:00': 1, '2026-12-17T16:00': 1 });
    f.current = { ...f.current, precipMm: 1, precipType: 'rain', weatherCode: 61 };
    expect(precipOutlook(f, NOW)).toMatchObject({ kind: 'now', text: 'Rain expected to stop around 17:00.' });
  });
  it('raining now all day', () => {
    const hours: Record<string, number> = {};
    for (const h of makeForecast().hourly) hours[h.time] = 1;
    const f = wetAt(hours);
    f.current = { ...f.current, precipMm: 1, precipType: 'rain' };
    expect(precipOutlook(f, NOW).text).toBe('Rain expected to continue for the next 24 h.');
  });
  it('unknown when no forecast hours remain', () => {
    const f = makeForecast({ days: 1 });
    expect(precipOutlook(f, at('2026-12-17T23:30')).kind).toBe('unknown');
  });
  it('host timezone independent (Auckland city)', () => {
    const f = makeForecast({ timezone: 'Pacific/Auckland', utcOffsetSeconds: 46800, hour: (t) => (t === '2026-12-17T18:00' ? { precipMm: 2 } : {}) });
    expect(precipOutlook(f, at('2026-12-17T12:20', 'Pacific/Auckland')).text).toBe('Rain expected around 18:00.');
  });
});

describe('daySummary', () => {
  it('dry day', () => {
    expect(daySummary(makeForecast(), 0, METRIC)).toBe('Cloudy, high 7° and low 2°.');
  });
  it('rain window + total + gusts, metric', () => {
    const f = wetAt({ '2026-12-18T14:00': 1, '2026-12-18T15:00': 2, '2026-12-18T16:00': 3 });
    f.daily[1] = { ...f.daily[1], conditionLabel: 'Rain', windGustMaxKmh: 62, windSpeedMaxKmh: 30 };
    expect(daySummary(f, 1, METRIC)).toBe('Rain from 14:00 to 16:00 (6 mm), high 7° and low 2°, gusts up to 62 km/h.');
  });
  it('imperial / 12 h / partly cloudy with a single shower hour; negative temps never "-0"', () => {
    const f = wetAt({ '2026-12-18T15:00': 0.6 });
    f.daily[1] = { ...f.daily[1], conditionLabel: 'Partly Cloudy', tempMaxC: -17.8, tempMinC: -25 };
    expect(daySummary(f, 1, IMPERIAL)).toBe('Partly Cloudy with rain around 3:00 PM (0.02 in), high 0° and low -13°.');
  });
  it('on-and-off snow, windy, Beaufort', () => {
    const f = wetAt({ '2026-12-19T06:00': 1, '2026-12-19T07:00': 1, '2026-12-19T12:00': 1 }, 'snow');
    f.daily[2] = { ...f.daily[2], conditionLabel: 'Snow', windSpeedMaxKmh: 120, windGustMaxKmh: 160 };
    expect(daySummary(f, 2, { ...METRIC, wind: 'bft' })).toBe('Snow on and off from 06:00 to 12:00 (3 mm), high 7° and low 2°, windy with gusts up to force 12.');
  });
  it('days beyond the hourly horizon fall back to the daily sum; out-of-range → ""', () => {
    const f = makeForecast();
    f.hourly = f.hourly.filter((h) => h.time < '2026-12-20');
    f.daily[5] = { ...f.daily[5], conditionLabel: 'Overcast', precipSumMm: 4.2, precipType: 'rain' };
    expect(daySummary(f, 5, METRIC)).toBe('Overcast with 4 mm of rain, high 7° and low 2°.');
    expect(daySummary(f, 42, METRIC)).toBe('');
  });
});
