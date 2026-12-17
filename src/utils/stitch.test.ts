import { describe, expect, it } from 'vitest';
import {
  NOTE_OUTSIDE_ICON_EU,
  NOTE_SUPPLEMENTED,
  stitchHybrid,
  stitchShorterModel,
  supplementAifs,
  supplementNulls,
  type RawModelData,
  type RawValue,
} from './stitch';
import { addDays } from './time';

const YESTERDAY = '2026-12-16';
const TODAY = '2026-12-17';
const pad2 = (n: number) => String(n).padStart(2, '0');

/** 11 days (yesterday + 10) of hourly & daily raw data; `hourVal(i)` null → missing hour. */
function raw(opts: {
  temp: (i: number) => number | null;
  extraHourly?: Record<string, (i: number) => RawValue>;
  extraDaily?: Record<string, (d: number) => RawValue>;
  dayMax?: (d: number) => number | null;
}): RawModelData {
  const time: string[] = [];
  for (let d = 0; d < 11; d++) for (let h = 0; h < 24; h++) time.push(`${addDays(YESTERDAY, d)}T${pad2(h)}:00`);
  const dates = Array.from({ length: 11 }, (_, d) => addDays(YESTERDAY, d));
  const hourly: Record<string, RawValue[]> = {
    temperature_2m: time.map((_, i) => opts.temp(i)),
    precipitation: time.map(() => 0.5),
    precipitation_probability: time.map(() => 40),
    wind_speed_10m: time.map(() => 10),
    wind_gusts_10m: time.map(() => 20),
  };
  for (const [k, fn] of Object.entries(opts.extraHourly ?? {})) hourly[k] = time.map((_, i) => fn(i));
  const daily: Record<string, RawValue[]> = {
    temperature_2m_max: dates.map((_, d) => (opts.dayMax ? opts.dayMax(d) : 10)),
    temperature_2m_min: dates.map(() => 0),
    precipitation_sum: dates.map(() => 12),
    sunrise: dates.map((dt) => `${dt}T08:00`),
  };
  for (const [k, fn] of Object.entries(opts.extraDaily ?? {})) daily[k] = dates.map((_, d) => fn(d));
  return {
    latitude: 47.29,
    longitude: 8.61,
    timezone: 'Europe/Zurich',
    utcOffsetSeconds: 3600,
    current: { time: `${TODAY}T10:30`, temperature_2m: 3 },
    hourly: { time, values: hourly },
    daily: { time: dates, values: daily },
  };
}

const ecmwf = () => raw({ temp: () => 5 });

describe('stitchShorterModel', () => {
  it('icon_seamless (7.5 d) + ecmwf_ifs (10 d)', () => {
    // yesterday + 7 full days + 12 h of day 8
    const covered = 24 + 7 * 24 + 12;
    const icon = raw({
      temp: (i) => (i < covered ? 1 : null),
      dayMax: (d) => (d <= 8 ? 1 : null), // Open-Meteo still reports a partial-day max on day 8
    });
    const { data, fallbackNote } = stitchShorterModel(icon, ecmwf(), { modelLabel: 'DWD ICON', todayDate: TODAY, totalDays: 10 });
    const t = data.hourly!.values.temperature_2m;
    expect(t[covered - 1]).toBe(1);
    expect(t[covered]).toBe(5);
    expect(t.every((x) => x != null)).toBe(true);
    const max = data.daily!.values.temperature_2m_max;
    expect(max.slice(0, 8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]); // yesterday + days 1..7
    expect(max[8]).toBe(10); // partial day 8 → ECMWF
    expect(max[10]).toBe(10);
    expect(fallbackNote).toBe('Days 8–10 from ECMWF IFS');
  });

  it('meteoswiss (5 d) + ecmwf_ifs (10 d)', () => {
    const covered = 24 + 5 * 24;
    const ch = raw({ temp: (i) => (i < covered ? 2 : null), dayMax: (d) => (d <= 5 ? 2 : null) });
    const { data, fallbackNote } = stitchShorterModel(ch, ecmwf(), { modelLabel: 'MeteoSwiss', todayDate: TODAY, totalDays: 10 });
    expect(fallbackNote).toBe('Days 6–10 from ECMWF IFS');
    expect(data.daily!.values.temperature_2m_max[5]).toBe(2);
    expect(data.daily!.values.temperature_2m_max[6]).toBe(10);
  });

  it('meteoswiss out of domain (all null) falls back entirely', () => {
    const ch = raw({ temp: () => null, dayMax: () => null });
    const e = ecmwf();
    const { data, fallbackNote } = stitchShorterModel(ch, e, { modelLabel: 'MeteoSwiss', todayDate: TODAY, totalDays: 10 });
    expect(fallbackNote).toBe('Outside MeteoSwiss area · Using ECMWF IFS');
    expect(data.hourly!.values.temperature_2m).toEqual(e.hourly!.values.temperature_2m);
    expect(data.daily!.values.temperature_2m_max).toEqual(e.daily!.values.temperature_2m_max);
  });

  it('fills individual null variables in primary rows from the fallback', () => {
    const icon = raw({ temp: () => 1, extraHourly: { precipitation_probability: () => null } });
    const { data, fallbackNote } = stitchShorterModel(icon, ecmwf(), { modelLabel: 'DWD ICON', todayDate: TODAY, totalDays: 10 });
    expect(data.hourly!.values.precipitation_probability[30]).toBe(40);
    expect(data.hourly!.values.temperature_2m[30]).toBe(1);
    expect(fallbackNote).toBeNull();
  });
});

describe('stitchHybrid', () => {
  const nowIso = `${TODAY}T10:30`;
  const nowIdx = 24 + 10; // today 10:00

  it('uses ICON-EU for 0..48 h from now and ECMWF elsewhere', () => {
    const icon = raw({ temp: () => 1 });
    const { data, fallbackNote } = stitchHybrid(icon, ecmwf(), nowIso);
    const t = data.hourly!.values.temperature_2m;
    expect(t[nowIdx - 1]).toBe(5); // past hour → ECMWF
    expect(t[nowIdx]).toBe(1);
    expect(t[nowIdx + 48]).toBe(1);
    expect(t[nowIdx + 49]).toBe(5);
    expect(fallbackNote).toBeNull();
    // today's daily row is re-aggregated from the stitched hours (mix of 5 and 1)
    expect(data.daily!.values.temperature_2m_max[1]).toBe(5);
    expect(data.daily!.values.temperature_2m_min[1]).toBe(1);
    expect(data.daily!.values.precipitation_sum[1]).toBe(12); // 24 × 0.5
  });

  it('skips null ICON-EU hours inside the window', () => {
    const icon = raw({ temp: (i) => (i === nowIdx + 5 ? null : 1) });
    const { data } = stitchHybrid(icon, ecmwf(), nowIso);
    expect(data.hourly!.values.temperature_2m[nowIdx + 5]).toBe(5);
  });

  it('falls back to ECMWF outside ICON-EU coverage', () => {
    const icon = raw({ temp: () => null, dayMax: () => null });
    const { data, fallbackNote } = stitchHybrid(icon, ecmwf(), nowIso);
    expect(fallbackNote).toBe(NOTE_OUTSIDE_ICON_EU);
    expect(data.hourly!.values.temperature_2m.every((x) => x === 5)).toBe(true);
  });
});

describe('supplements', () => {
  it('ecmwf_ifs null UV supplemented from best_match', () => {
    const e = raw({ temp: () => 5, extraHourly: { uv_index: () => null }, extraDaily: { uv_index_max: () => null } });
    const best = raw({ temp: () => 4, extraHourly: { uv_index: (i) => (i % 24) / 4 }, extraDaily: { uv_index_max: () => 2.5 } });
    const { data, filled } = supplementNulls(e, best, ['uv_index'], ['uv_index_max']);
    expect(filled).toBe(true);
    expect(data.hourly!.values.uv_index[12]).toBe(3);
    expect(data.daily!.values.uv_index_max[3]).toBe(2.5);
    // other variables untouched
    expect(data.hourly!.values.temperature_2m[12]).toBe(5);
    // input not mutated
    expect(e.hourly!.values.uv_index[12]).toBeNull();
  });

  it('aligns by time, not index', () => {
    const e = raw({ temp: () => 5, extraHourly: { uv_index: () => null } });
    const best = raw({ temp: () => 4, extraHourly: { uv_index: (i) => i } });
    best.hourly!.time = best.hourly!.time.slice(24);
    for (const k of Object.keys(best.hourly!.values)) best.hourly!.values[k] = best.hourly!.values[k].slice(24);
    const { data } = supplementNulls(e, best, ['uv_index'], []);
    expect(data.hourly!.values.uv_index[0]).toBeNull(); // yesterday not in best
    expect(data.hourly!.values.uv_index[30]).toBe(30);
  });

  it('ecmwf_aifs gaps filled from ecmwf_ifs with a note', () => {
    const aifs = raw({ temp: () => 6, extraHourly: { precipitation_probability: () => null, visibility: () => null } });
    const e = raw({ temp: () => 5, extraHourly: { visibility: () => 24000 } });
    const { data, fallbackNote } = supplementAifs(aifs, e);
    expect(fallbackNote).toBe(NOTE_SUPPLEMENTED);
    expect(data.hourly!.values.precipitation_probability[40]).toBe(40);
    expect(data.hourly!.values.visibility[40]).toBe(24000);
    expect(data.hourly!.values.temperature_2m[40]).toBe(6);
    const complete = raw({ temp: () => 6, extraHourly: { visibility: () => 1000, uv_index: () => 1 }, extraDaily: { precipitation_probability_max: () => 1, wind_gusts_10m_max: () => 1, uv_index_max: () => 1 } });
    expect(supplementAifs(complete, e).fallbackNote).toBeNull();
  });
});
