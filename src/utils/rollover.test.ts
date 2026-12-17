import { describe, expect, it } from 'vitest';
import { rollForecastToNow, todayDailyIndex } from './rollover';
import { at, makeForecast } from './testFixtures';
import { todayRange } from './forecastCharts';

describe('rollForecastToNow (Today across city midnight)', () => {
  it('fetched 23:50, now 00:05 next day → daily[0] is the new day', () => {
    const f = makeForecast({ today: '2026-12-17', day: (_d, i) => ({ tempMaxC: 10 + i, tempMinC: i }) });
    const before = rollForecastToNow(f, at('2026-12-17T23:50'));
    expect(before).toBe(f); // identity when current
    const after = rollForecastToNow(f, at('2026-12-18T00:05'));
    expect(after).not.toBe(f);
    expect(after.daily[0].date).toBe('2026-12-18');
    expect(after.daily).toHaveLength(9);
    expect(todayRange(after).maxC).toBe(11);
    expect(f.daily[0].date).toBe('2026-12-17'); // input untouched
  });
  it('uses the CITY timezone, not the host (Izmir 01:57 Fri while LA is Thu)', () => {
    const f = makeForecast({ timezone: 'Europe/Istanbul', utcOffsetSeconds: 10800, today: '2026-12-17' });
    const now = at('2026-12-18T01:57', 'Europe/Istanbul');
    expect(rollForecastToNow(f, now).daily[0].date).toBe('2026-12-18');
    expect(todayDailyIndex(f, now)).toBe(1);
  });
  it('summary forecasts (1 row) roll to an empty list instead of a stale Today; empty stays empty', () => {
    const f = makeForecast({ days: 1 });
    expect(rollForecastToNow(f, at('2026-12-18T00:30')).daily).toEqual([]);
    const empty = { ...f, daily: [] };
    expect(rollForecastToNow(empty, at('2026-12-18T00:30'))).toBe(empty);
    expect(todayRange(rollForecastToNow(f, at('2026-12-18T00:30')))).toEqual({ minC: 5, maxC: 5 });
  });
  it('drops alerts once expiresAt has passed (identity kept otherwise)', () => {
    const f = makeForecast();
    const alert = (id: string, expiresAt: string | null) => ({
      id, severity: 'yellow' as const, event: 'Wind', headline: 'Wind Advisory', description: '', instruction: null,
      sender: 'NWS', effectiveAt: null, expiresAt, url: null,
    });
    f.alerts = [alert('a', '2026-12-17T20:02:00Z'), alert('b', null), alert('c', '2026-12-18T06:00:00-08:00')];
    const t0 = Date.parse('2026-12-17T20:00:00Z');
    expect(rollForecastToNow(f, t0)).toBe(f);
    const later = rollForecastToNow(f, t0 + 3 * 60_000);
    expect(later.alerts.map((a) => a.id)).toEqual(['b', 'c']);
    expect(later.daily).toBe(f.daily);
  });
});
