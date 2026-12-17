import { describe, expect, it } from 'vitest';
import { buildHourlyTimeline, getTimeOfDay, isNewMoon, lunarPhase, pastPoint, sunEventsForDay, timeOfDayFromMinutes } from './sunMoon';
import { at, makeForecast } from './testFixtures';

describe('timeOfDay windows', () => {
  const sr = 8 * 60; // 08:00
  const ss = 17 * 60; // 17:00
  it('classifies window edges', () => {
    expect(timeOfDayFromMinutes(sr - 46, sr, ss)).toBe('night');
    expect(timeOfDayFromMinutes(sr - 45, sr, ss)).toBe('dawn');
    expect(timeOfDayFromMinutes(sr + 40, sr, ss)).toBe('dawn');
    expect(timeOfDayFromMinutes(sr + 41, sr, ss)).toBe('day');
    expect(timeOfDayFromMinutes(ss - 31, sr, ss)).toBe('day');
    expect(timeOfDayFromMinutes(ss - 30, sr, ss)).toBe('dusk');
    expect(timeOfDayFromMinutes(ss + 20, sr, ss)).toBe('dusk');
    expect(timeOfDayFromMinutes(ss + 21, sr, ss)).toBe('night');
    expect(timeOfDayFromMinutes(0, sr, ss)).toBe('night');
  });
  it('uses the city timezone for now', () => {
    const f = makeForecast({ timezone: 'America/Los_Angeles', utcOffsetSeconds: -28800, sunrise: '07:20', sunset: '16:55' });
    expect(getTimeOfDay(at('2026-12-17T12:00', 'America/Los_Angeles'), f)).toBe('day');
    expect(getTimeOfDay(at('2026-12-17T07:00', 'America/Los_Angeles'), f)).toBe('dawn');
    expect(getTimeOfDay(at('2026-12-17T17:10', 'America/Los_Angeles'), f)).toBe('dusk');
    expect(getTimeOfDay(at('2026-12-17T22:00', 'America/Los_Angeles'), f)).toBe('night');
  });
  it('falls back to is_day when sunrise/sunset missing (polar)', () => {
    const f = makeForecast({ day: () => ({ sunrise: null, sunset: null }) });
    expect(getTimeOfDay(at('2026-12-17T12:00'), f)).toBe('day');
    f.current.isDay = false;
    expect(getTimeOfDay(at('2026-12-17T12:00'), f)).toBe('night');
  });
  it('sunEventsForDay', () => {
    const f = makeForecast({ sunrise: '08:20', sunset: '16:36' });
    expect(sunEventsForDay(f, 0)).toEqual({ sunriseMin: 500, sunsetMin: 996 });
  });
});

describe('buildHourlyTimeline', () => {
  const f = makeForecast({ sunrise: '08:20', sunset: '16:36', currentTempC: 6.4 });
  const kinds = (items: ReturnType<typeof buildHourlyTimeline>) => items.filter((i) => i.kind !== 'hour').map((i) => `${i.kind}@${i.label}`);

  it('builds Now + 24 hours without sun events', () => {
    const items = buildHourlyTimeline(f, at('2026-12-17T12:10'), { spliceSunEvents: false });
    expect(items).toHaveLength(25);
    expect(items[0]).toMatchObject({ label: 'Now', isNow: true });
    expect(items[0].point.tempC).toBe(6.4);
    expect(items[1].label).toBe('13');
    expect(items[24].point.time).toBe('2026-12-18T12:00');
  });
  it('splices both across midnight in chronological order', () => {
    const items = buildHourlyTimeline(f, at('2026-12-17T12:10'), { spliceSunEvents: true, timeFormat: '24h' });
    expect(kinds(items)).toEqual(['sunset@16:36', 'sunrise@08:20']);
    const i = items.findIndex((x) => x.kind === 'sunset');
    expect(items[i - 1].label).toBe('16');
    expect(items[i + 1].label).toBe('17');
    expect(items).toHaveLength(27);
  });
  it('sunset only', () => {
    const items = buildHourlyTimeline(f, at('2026-12-17T12:10'), { spliceSunEvents: true, hours: 6 });
    expect(kinds(items)).toEqual(['sunset@16:36']);
  });
  it('sunrise only', () => {
    const items = buildHourlyTimeline(f, at('2026-12-17T03:30'), { spliceSunEvents: true, hours: 6 });
    expect(kinds(items)).toEqual(['sunrise@08:20']);
  });
  it('none', () => {
    const items = buildHourlyTimeline(f, at('2026-12-17T19:30'), { spliceSunEvents: true, hours: 6 });
    expect(kinds(items)).toEqual([]);
  });
  it('excludes a sun event that already happened this hour', () => {
    const items = buildHourlyTimeline(f, at('2026-12-17T16:40'), { spliceSunEvents: true, hours: 3 });
    expect(kinds(items)).toEqual([]);
  });
  it('formats 12h labels and interpolates sun-event points', () => {
    const g = makeForecast({ sunset: '16:30', hour: (t) => ({ windSpeedKmh: t.endsWith('16:00') ? 10 : t.endsWith('17:00') ? 20 : 5 }) });
    const items = buildHourlyTimeline(g, at('2026-12-17T12:10'), { spliceSunEvents: true, hours: 6, timeFormat: '12h' });
    const s = items.find((x) => x.kind === 'sunset')!;
    expect(s.label).toBe('4:30 PM');
    expect(s.point.windSpeedKmh).toBeCloseTo(15);
    expect(items[1].label).toBe('1PM');
  });
  it('pastPoint is one hour before now', () => {
    expect(pastPoint(f, at('2026-12-17T12:10'))?.time).toBe('2026-12-17T11:00');
    expect(pastPoint(f, at('2026-12-17T00:10'))?.time).toBe('2026-12-16T23:00');
  });
});

describe('lunarPhase', () => {
  it('matches known phases', () => {
    const near = (a: number, b: number) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b));
    expect(near(lunarPhase(Date.UTC(2024, 3, 8, 18, 21)), 0)).toBeLessThan(0.03); // new moon
    expect(near(lunarPhase(Date.UTC(2024, 3, 15, 19, 13)), 0.25)).toBeLessThan(0.03); // first quarter
    expect(near(lunarPhase(Date.UTC(2024, 3, 23, 23, 49)), 0.5)).toBeLessThan(0.03); // full moon
    expect(near(lunarPhase(Date.UTC(2024, 4, 1, 11, 27)), 0.75)).toBeLessThan(0.03); // last quarter
    expect(near(lunarPhase(Date.UTC(2026, 11, 24, 1, 28)), 0.5)).toBeLessThan(0.03); // full moon Dec 2026
  });
  it('flags new moon', () => {
    expect(isNewMoon(0.01)).toBe(true);
    expect(isNewMoon(0.97)).toBe(true);
    expect(isNewMoon(0.5)).toBe(false);
  });
});
