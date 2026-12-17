// Edge cases for the Open-Meteo normalizer against LIVE-captured payloads and DST fixtures that
// mirror Open-Meteo's real behaviour (verified with curl on 2026-12-17):
//  * polar night  → sunrise === sunset === 'D T00:00'
//  * midnight sun → sunrise 'D T00:00', sunset 'D+1 T00:00'
//  * every timestamp in a response uses ONE fixed offset (utc_offset_seconds at request time),
//    even across a DST change (NYC 2026-11-01 came back as GMT-5 for the whole series).
import { describe, expect, it } from 'vitest';
import { LIVE_APIA, LIVE_TROMSO } from './openMeteoFixtures';
import { OPEN_METEO_PLANS, fixedOffsetEpoch, mergeItem, normalizeSunEvents, toNormalized } from './openMeteo';
import type { NormalizedForecast } from '../../types';
import { buildHourlyTimeline, currentHourIndex, getTimeOfDay, sunEventsForDay } from '../../utils/sunMoon';
import { precipBuckets, windSparkline } from '../../utils/forecastCharts';
import { getSkyTheme } from '../../utils/skyTheme';
import { localNowIso } from '../../utils/time';

const PLAN = OPEN_METEO_PLANS['openmeteo:ecmwf_ifs'];

function normalize(item: Record<string, unknown>, fetchedAt = Date.UTC(2026, 11, 17, 19, 30)): NormalizedForecast {
  const { data } = mergeItem(item, PLAN, 'full');
  return toNormalized(data, { providerId: 'openmeteo:ecmwf_ifs', providerLabel: 'x', fallbackNote: null, detail: 'full', fetchedAt });
}

const pad = (n: number) => String(n).padStart(2, '0');
function addDaysStr(date: string, n: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + n, 12));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Synthetic Open-Meteo item written the way the API writes it: fixed-offset local labels. */
function omItem(o: {
  tz: string;
  offset: number;
  start: string;
  days: number;
  current: string;
  sunrise: (date: string) => string | null;
  sunset: (date: string) => string | null;
  isDay?: (label: string) => number;
  temp?: (i: number) => number | null;
}): Record<string, unknown> {
  const time: string[] = [];
  const dates: string[] = [];
  for (let d = 0; d < o.days; d++) {
    const date = addDaysStr(o.start, d);
    dates.push(date);
    for (let h = 0; h < 24; h++) time.push(`${date}T${pad(h)}:00`);
  }
  return {
    latitude: 40.71,
    longitude: -74.01,
    timezone: o.tz,
    utc_offset_seconds: o.offset,
    current: { time: o.current, temperature_2m: 10, is_day: 1, weather_code: 1, wind_speed_10m: 10, wind_gusts_10m: 20 },
    hourly: {
      time,
      temperature_2m: time.map((_, i) => (o.temp ? o.temp(i) : i)),
      is_day: time.map((t) => (o.isDay ? o.isDay(t) : +(Number(t.slice(11, 13)) >= 7 && Number(t.slice(11, 13)) < 17))),
      precipitation: time.map(() => 0),
      wind_speed_10m: time.map(() => 12),
      wind_gusts_10m: time.map(() => 25),
    },
    daily: {
      time: dates,
      temperature_2m_max: dates.map(() => 12),
      temperature_2m_min: dates.map(() => 2),
      weather_code: dates.map(() => 3),
      sunrise: dates.map(o.sunrise),
      sunset: dates.map(o.sunset),
    },
  };
}

describe('normalizeSunEvents (Open-Meteo polar sentinels)', () => {
  it('polar night: sunrise === sunset at midnight → nulls + polar night', () => {
    expect(normalizeSunEvents('2026-12-17', '2026-12-17T00:00', '2026-12-17T00:00')).toEqual({ sunrise: null, sunset: null, polar: 'night' });
  });
  it('midnight sun: 00:00 → next-day 00:00 → nulls + polar day', () => {
    expect(normalizeSunEvents('2026-06-21', '2026-06-21T00:00', '2026-06-22T00:00')).toEqual({ sunrise: null, sunset: null, polar: 'day' });
  });
  it('real events (incl. a sunrise just after midnight) are kept and relabelled', () => {
    expect(normalizeSunEvents('2026-05-17', '2026-05-17T00:17', '2026-05-17T23:29')).toEqual({ sunrise: '2026-05-17T00:17', sunset: '2026-05-17T23:29', polar: null });
    expect(normalizeSunEvents('2026-10-31', '2026-10-31T06:25', null, (s) => s.replace('06', '07'))).toEqual({ sunrise: '2026-10-31T07:25', sunset: null, polar: null });
  });
});

describe('LIVE Tromsø (polar night, 2026-12-17)', () => {
  const f = normalize(LIVE_TROMSO);
  const now = Date.UTC(2026, 11, 16, 23, 20); // 00:20 local on Dec 17 (old code said "dawn" here)

  it('flags polar night and drops the 00:00 sentinels', () => {
    expect(f.timezone).toBe('Europe/Oslo');
    expect(f.daily[0].date).toBe('2026-12-17');
    for (const d of f.daily) {
      expect(d.polar).toBe('night');
      expect(d.sunrise).toBeNull();
      expect(d.sunset).toBeNull();
    }
  });
  it('time of day is night all day, sky theme never crashes', () => {
    for (const ms of [now, Date.UTC(2026, 11, 17, 11, 0), Date.UTC(2026, 11, 17, 19, 30)]) {
      expect(getTimeOfDay(ms, f)).toBe('night');
      expect(getSkyTheme(f, ms).timeOfDay).toBe('night');
    }
  });
  it('hourly strip never splices a fake "Sunrise 00:00"', () => {
    const items = buildHourlyTimeline(f, now, { spliceSunEvents: true, hours: 40 });
    expect(items.filter((i) => i.kind !== 'hour')).toHaveLength(0);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });
  it('sparkline band and precip daylight shading are empty (no daylight)', () => {
    expect(sunEventsForDay(f, 0)).toEqual({ sunriseMin: 0, sunsetMin: 0 });
    expect(precipBuckets(f, 0, now).every((b) => !b.isDay)).toBe(true);
    const w = windSparkline(f, 0, now, { width: 100, height: 30, scaleMax: 60 });
    expect(w.sunriseFrac).toBe(w.sunsetFrac);
    expect(w.speedPath).not.toContain('NaN');
  });
  it('null UV from ecmwf_ifs stays null (no NaN), temps around 0 °C parse', () => {
    expect(f.hourly.every((h) => h.uvIndex === null || Number.isFinite(h.uvIndex))).toBe(true);
    expect(Number.isFinite(f.current.tempC)).toBe(true);
  });
});

describe('midnight sun (Longyearbyen-style payload)', () => {
  const item = omItem({
    tz: 'Arctic/Longyearbyen',
    offset: 7200,
    start: '2026-06-20',
    days: 4,
    current: '2026-06-21T01:00',
    sunrise: (d) => `${d}T00:00`,
    sunset: (d) => `${addDaysStr(d, 1)}T00:00`,
    isDay: () => 1,
  });
  const f = normalize(item, Date.UTC(2026, 5, 20, 23));
  const oneAm = Date.UTC(2026, 5, 20, 23, 0); // 01:00 CEST

  it('flags polar day; it is "day" at 01:00 and the whole day is daylight', () => {
    expect(f.daily[0].polar).toBe('day');
    expect(getTimeOfDay(oneAm, f)).toBe('day');
    expect(sunEventsForDay(f, 0)).toEqual({ sunriseMin: 0, sunsetMin: 1440 });
    expect(precipBuckets(f, 0, oneAm).every((b) => b.isDay)).toBe(true);
    expect(buildHourlyTimeline(f, oneAm, { spliceSunEvents: true }).some((i) => i.kind !== 'hour')).toBe(false);
  });
});

describe('DST: Open-Meteo fixed-offset labels are converted to the real wall clock', () => {
  it('fall back (NYC 2026-11-01, request made in winter at GMT-5)', () => {
    const item = omItem({
      tz: 'America/New_York',
      offset: -18000,
      start: '2026-10-31',
      days: 3,
      current: '2026-10-31T12:00',
      sunrise: (d) => ({ '2026-10-31': '2026-10-31T06:25', '2026-11-01': '2026-11-01T06:26', '2026-11-02': '2026-11-02T06:27' })[d] ?? null,
      sunset: (d) => ({ '2026-10-31': '2026-10-31T16:53', '2026-11-01': '2026-11-01T16:52', '2026-11-02': '2026-11-02T16:51' })[d] ?? null,
    });
    const f = normalize(item, Date.UTC(2026, 9, 31, 17));
    // instants are strictly hourly
    for (let i = 1; i < f.hourly.length; i++) expect(f.hourly[i].epochMs - f.hourly[i - 1].epochMs).toBe(3_600_000);
    // first raw label 00:00 GMT-5 is 01:00 EDT
    expect(f.hourly[0].time).toBe('2026-10-31T01:00');
    expect(f.current.observedAt).toBe('2026-10-31T13:00');
    // real sunrise: 07:25 EDT on Oct 31, 06:26 EST on Nov 1
    expect(f.daily[0].sunrise).toBe('2026-10-31T07:25');
    expect(f.daily[0].sunset).toBe('2026-10-31T17:53');
    expect(f.daily[1].sunrise).toBe('2026-11-01T06:26');
    // Nov 1 has 25 wall-clock hours with 01:00 repeated
    const nov1 = f.hourly.filter((h) => h.time.startsWith('2026-11-01'));
    expect(nov1).toHaveLength(25);
    expect(nov1.filter((h) => h.time === '2026-11-01T01:00')).toHaveLength(2);
    // in the second 01:xx (EST) hour, "now" is the second 01:00 point
    const secondOne = Date.UTC(2026, 10, 1, 6, 30);
    const i = currentHourIndex(f, secondOne);
    expect(f.hourly[i].epochMs).toBe(Date.UTC(2026, 10, 1, 6));
    const items = buildHourlyTimeline(f, Date.UTC(2026, 10, 1, 5, 30), { spliceSunEvents: true, hours: 30 });
    expect(new Set(items.map((x) => x.key)).size).toBe(items.length);
    expect(items[0].isNow).toBe(true);
    const ep = items.map((x) => x.point.epochMs);
    for (let k = 2; k < ep.length; k++) expect(ep[k]).toBeGreaterThanOrEqual(ep[k - 1]);
    expect(items.map((x) => x.label).slice(0, 3)).toEqual(['Now', '01', '02']);
  });

  it('spring forward (NYC 2026-03-08): 02:00 never exists, the day has 23 hours, sunrise 07:18 EDT', () => {
    const item = omItem({
      tz: 'America/New_York',
      offset: -18000,
      start: '2026-03-07',
      days: 3,
      current: '2026-03-07T12:00',
      sunrise: (d) => ({ '2026-03-07': '2026-03-07T06:20', '2026-03-08': '2026-03-08T06:18', '2026-03-09': '2026-03-09T06:17' })[d] ?? null,
      sunset: (d) => ({ '2026-03-07': '2026-03-07T17:54', '2026-03-08': '2026-03-08T17:55', '2026-03-09': '2026-03-09T17:56' })[d] ?? null,
    });
    const f = normalize(item, Date.UTC(2026, 2, 7, 17));
    expect(f.hourly.some((h) => h.time === '2026-03-08T02:00')).toBe(false);
    expect(f.hourly.filter((h) => h.time.startsWith('2026-03-08'))).toHaveLength(23);
    expect(f.daily[1].sunrise).toBe('2026-03-08T07:18');
    expect(f.daily[1].sunset).toBe('2026-03-08T18:55');
    expect(f.daily[0].sunrise).toBe('2026-03-07T06:20');
    // timeline across the gap is continuous in true time
    const items = buildHourlyTimeline(f, Date.UTC(2026, 2, 8, 5, 10), { spliceSunEvents: true, hours: 6 });
    expect(items.map((x) => x.label)).toEqual(['Now', '01', '03', '04', '05', '06', '07']);
  });

  it('request made in summer (GMT-4) for a window crossing fall back', () => {
    const item = omItem({
      tz: 'America/New_York',
      offset: -14400,
      start: '2026-10-31',
      days: 3,
      current: '2026-10-31T12:00',
      sunrise: (d) => `${d}T07:25`,
      sunset: (d) => `${d}T17:53`,
    });
    const f = normalize(item, Date.UTC(2026, 9, 31, 16));
    expect(f.hourly[0].time).toBe('2026-10-31T00:00');
    expect(f.daily[0].sunrise).toBe('2026-10-31T07:25');
    expect(f.daily[2].sunrise).toBe('2026-11-02T06:25'); // labelled 07:25 at GMT-4 = 06:25 EST
  });

  it('fixedOffsetEpoch is host-timezone independent', () => {
    expect(fixedOffsetEpoch('2026-11-01T01:00', -18000)).toBe(Date.UTC(2026, 10, 1, 6));
    expect(fixedOffsetEpoch('2026-12-18T08:30', 46800)).toBe(Date.UTC(2026, 11, 17, 19, 30));
  });
});

describe('LIVE Apia (UTC+13, date line) — today is already tomorrow', () => {
  const f = normalize(LIVE_APIA);
  const now = Date.UTC(2026, 11, 17, 19, 30);
  it('daily[0] is the city-local date, Now is the city-local hour', () => {
    expect(f.timezone).toBe('Pacific/Apia');
    expect(localNowIso(now, f.timezone)).toBe('2026-12-18T08:30');
    expect(f.daily[0].date).toBe('2026-12-18');
    expect(f.hourly[currentHourIndex(f, now)].time).toBe('2026-12-18T08:00');
    const items = buildHourlyTimeline(f, now, { spliceSunEvents: true });
    expect(items[0].isNow).toBe(true);
    expect(items.some((i) => i.kind === 'sunset' && i.label === '18:51')).toBe(true);
    expect(getTimeOfDay(now, f)).toBe('day');
  });
});

describe('missing / null fields never produce NaN', () => {
  it('all optional series null', () => {
    const item = omItem({
      tz: 'Europe/Istanbul',
      offset: 10800,
      start: '2026-12-16',
      days: 3,
      current: '2026-12-17T12:00',
      sunrise: () => null,
      sunset: () => null,
      temp: (i) => (i % 7 === 0 ? null : -0.4 - i / 10),
    });
    (item.hourly as Record<string, unknown>).wind_speed_10m = null;
    (item.hourly as Record<string, unknown>).wind_gusts_10m = undefined;
    (item.current as Record<string, unknown>).wind_speed_10m = null;
    const f = normalize(item);
    expect(f.hourly.length).toBeGreaterThan(0);
    for (const h of f.hourly) {
      expect(Number.isFinite(h.tempC)).toBe(true);
      expect(h.windSpeedKmh).toBe(0);
      expect(h.windGustKmh).toBeGreaterThanOrEqual(h.windSpeedKmh);
      expect(Number.isFinite(h.epochMs)).toBe(true);
    }
    expect(f.daily[0].sunrise).toBeNull();
    expect(f.daily[0].polar).toBeUndefined();
    const now = Date.UTC(2026, 11, 17, 9);
    expect(sunEventsForDay(f, 0)).toEqual(expect.objectContaining({ sunriseMin: expect.any(Number) }));
    expect(() => buildHourlyTimeline(f, now, { spliceSunEvents: true })).not.toThrow();
    expect(() => getSkyTheme(f, now)).not.toThrow();
  });
});
