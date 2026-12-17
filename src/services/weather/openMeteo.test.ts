import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildForecastUrl,
  extractModel,
  fetchOpenMeteoBatch,
  fetchOpenMeteoForecast,
  normalizeItems,
  readField,
  toNormalized,
} from './openMeteo';

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Minimal full-detail Open-Meteo item (single model, unsuffixed keys unless `suffix`). */
function item(opts: { tz?: string; offset?: number; suffix?: string; nullOptional?: boolean; tempShift?: number; uvNull?: boolean } = {}) {
  const sfx = opts.suffix ? `_${opts.suffix}` : '';
  const time: string[] = [];
  for (const date of ['2026-12-16', '2026-12-17', '2026-12-18']) for (let h = 0; h < 24; h++) time.push(`${date}T${pad2(h)}:00`);
  const shift = opts.tempShift ?? 0;
  const opt = (v: number) => (opts.nullOptional ? null : v);
  return {
    latitude: 47.28,
    longitude: 8.62,
    utc_offset_seconds: opts.offset ?? 3600,
    timezone: opts.tz ?? 'Europe/Zurich',
    current: {
      time: '2026-12-17T10:15',
      temperature_2m: 3.2 + shift,
      apparent_temperature: opt(1.1),
      is_day: 1,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      weather_code: 3,
      cloud_cover: opt(95),
      pressure_msl: opt(1016),
      relative_humidity_2m: opt(88),
      wind_speed_10m: 8,
      wind_direction_10m: opt(200),
      wind_gusts_10m: opt(5), // lower than speed → normalized up
    },
    hourly: {
      time,
      [`temperature_2m${sfx}`]: time.map((_, i) => 2 + (i % 24) / 4 + shift),
      [`apparent_temperature${sfx}`]: time.map(() => opt(0)),
      [`relative_humidity_2m${sfx}`]: time.map(() => opt(80)),
      [`dew_point_2m${sfx}`]: time.map(() => opt(1)),
      [`precipitation_probability${sfx}`]: time.map(() => opt(35)),
      [`precipitation${sfx}`]: time.map((_, i) => (i === 30 ? 1.2 : 0)),
      [`rain${sfx}`]: time.map((_, i) => (i === 30 ? 1.2 : 0)),
      [`showers${sfx}`]: time.map(() => 0),
      [`snowfall${sfx}`]: time.map(() => 0),
      [`weather_code${sfx}`]: time.map(() => 3),
      [`pressure_msl${sfx}`]: time.map((_, i) => opt(1010 + i * 0.5)),
      [`cloud_cover${sfx}`]: time.map(() => opt(90)),
      [`visibility${sfx}`]: time.map(() => opt(24140)),
      [`wind_speed_10m${sfx}`]: time.map(() => 12),
      [`wind_direction_10m${sfx}`]: time.map(() => opt(180)),
      [`wind_gusts_10m${sfx}`]: time.map(() => (opts.nullOptional ? null : 9)),
      [`is_day${sfx}`]: time.map((_, i) => (i % 24 >= 8 && i % 24 < 17 ? 1 : 0)),
      [`uv_index${sfx}`]: time.map(() => (opts.uvNull ? null : 1)),
    },
    daily: {
      time: ['2026-12-16', '2026-12-17', '2026-12-18'],
      [`weather_code${sfx}`]: [3, 61, 3],
      [`temperature_2m_max${sfx}`]: [6, 7.4 + shift, 8],
      [`temperature_2m_min${sfx}`]: [1, 1.6 + shift, 2],
      sunrise: ['2026-12-16T08:13', '2026-12-17T08:14', '2026-12-18T08:14'],
      sunset: ['2026-12-16T16:35', '2026-12-17T16:36', '2026-12-18T16:36'],
      [`precipitation_sum${sfx}`]: [0, 1.2, 0],
      [`rain_sum${sfx}`]: [0, 1.2, 0],
      [`snowfall_sum${sfx}`]: [0, 0, 0],
      [`precipitation_probability_max${sfx}`]: [0, opt(35), 0],
      [`wind_speed_10m_max${sfx}`]: [10, 12, 14],
      [`wind_gusts_10m_max${sfx}`]: [20, opt(25), 30],
      [`wind_direction_10m_dominant${sfx}`]: [180, opt(190), 200],
      [`uv_index_max${sfx}`]: opts.uvNull ? [null, null, null] : [1, 1, 1],
    },
  };
}

function mockFetch(...responses: Array<{ status?: number; body: unknown }>) {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    calls.push(url);
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    return {
      ok: (r.status ?? 200) < 400,
      status: r.status ?? 200,
      json: async () => r.body,
    } as Response;
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('response normalization', () => {
  it('wraps a single object and passes arrays through', () => {
    expect(normalizeItems({ latitude: 1 })).toHaveLength(1);
    expect(normalizeItems([{ latitude: 1 }, { latitude: 2 }])).toHaveLength(2);
  });
  it('throws on API error payloads', () => {
    expect(() => normalizeItems({ error: true, reason: 'Invalid model' })).toThrow(/Invalid model/);
  });
  it('reads suffixed multi-model keys with unsuffixed fallback', () => {
    const obj = { temperature_2m_icon_eu: 1, temperature_2m_ecmwf_ifs: 2, is_day: 1 };
    expect(readField(obj, 'temperature_2m', 'icon_eu', true)).toBe(1);
    expect(readField(obj, 'temperature_2m', 'ecmwf_ifs', true)).toBe(2);
    expect(readField(obj, 'is_day', 'icon_eu', true)).toBe(1);
    expect(readField({ temperature_2m: 3 }, 'temperature_2m', 'ecmwf_ifs', false)).toBe(3);
  });
  it('builds summary vs full URLs', () => {
    const full = buildForecastUrl([{ lat: 38.4237, lon: 27.1428 }, { lat: 47.2896, lon: 8.6134 }], ['ecmwf_ifs'], 'full');
    expect(full).toContain('latitude=38.4237%2C47.2896');
    expect(full).toContain('past_days=1');
    expect(full).toContain('forecast_days=10');
    expect(full).toContain('models=ecmwf_ifs');
    const sum = buildForecastUrl([{ lat: 1, lon: 2 }], ['ecmwf_ifs'], 'summary');
    expect(sum).toContain('forecast_days=1');
    expect(sum).not.toContain('hourly=');
    expect(sum).not.toContain('past_days');
  });
});

describe('toNormalized', () => {
  const vars = {
    current: ['temperature_2m', 'apparent_temperature', 'is_day', 'precipitation', 'rain', 'showers', 'snowfall', 'weather_code', 'cloud_cover', 'pressure_msl', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'],
    hourly: ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'dew_point_2m', 'precipitation_probability', 'precipitation', 'rain', 'showers', 'snowfall', 'weather_code', 'pressure_msl', 'cloud_cover', 'visibility', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'is_day', 'uv_index'],
    daily: ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'sunrise', 'sunset', 'precipitation_sum', 'rain_sum', 'snowfall_sum', 'precipitation_probability_max', 'wind_speed_10m_max', 'wind_gusts_10m_max', 'wind_direction_10m_dominant', 'uv_index_max'],
  };
  const meta = { providerId: 'openmeteo:ecmwf_ifs' as const, providerLabel: 'x', fallbackNote: null, detail: 'full' as const, fetchedAt: 0 };

  it('drops past days from daily, keeps yesterday evening in hourly, computes derived fields', () => {
    const f = toNormalized(extractModel(item(), 'ecmwf_ifs', false, vars), meta);
    expect(f.daily[0].date).toBe('2026-12-17');
    expect(f.daily).toHaveLength(2);
    expect(f.hourly[0].time).toBe('2026-12-16T18:00');
    expect(f.current.observedAt).toBe('2026-12-17T10:15');
    expect(f.current.windGustKmh).toBe(8); // gust (5) < speed (8) → clamped
    expect(f.hourly.every((h) => h.windGustKmh >= h.windSpeedKmh)).toBe(true);
    expect(f.current.pressureTrend).toBe('rising'); // +1.5 hPa over 3 h
    expect(f.current.visibilityKm).toBeCloseTo(24.14);
    expect(f.current.conditionLabel).toBe('Cloudy');
    expect(f.daily[0].conditionLabel).toBe('Light Rain');
    expect(f.daily[0].precipType).toBe('rain');
    expect(f.daily[0].windSpeedMinKmh).toBe(12);
    expect(f.daily[0].windGustMaxKmh).toBe(25);
    const h = f.hourly.find((x) => x.time === '2026-12-17T06:00')!;
    expect(h.precipType).toBe('rain');
    expect(h.epochMs).toBe(Date.UTC(2026, 11, 17, 5, 0));
  });

  it('is null-safe on optional fields', () => {
    const f = toNormalized(extractModel(item({ nullOptional: true, uvNull: true }), 'ecmwf_ifs', false, vars), meta);
    expect(f.current.humidityPct).toBeNull();
    expect(f.current.pressureHpa).toBeNull();
    expect(f.current.pressureTrend).toBeNull();
    expect(f.current.visibilityKm).toBeNull();
    expect(f.current.uvIndex).toBeNull();
    expect(f.current.feelsLikeC).toBe(f.current.tempC);
    expect(f.hourly[0].windGustKmh).toBe(12);
    expect(f.daily[0].precipProbMaxPct).toBeNull();
    expect(f.daily[0].uvIndexMax).toBeNull();
  });

  it('handles a totally empty item without throwing', () => {
    const f = toNormalized(extractModel({ timezone: 'UTC' }, 'ecmwf_ifs', false, vars), { ...meta, fetchedAt: Date.UTC(2026, 11, 17) });
    expect(f.hourly).toEqual([]);
    expect(f.daily).toEqual([]);
    expect(f.current.tempC).toBe(0);
  });
});

describe('fetchOpenMeteoBatch', () => {
  it('single coordinate → object response; ecmwf_ifs merges best_match UV', async () => {
    const calls = mockFetch({ body: item({ uvNull: true }) }, { body: item() });
    const f = await fetchOpenMeteoForecast({ lat: 47.2896, lon: 8.6134 }, 'openmeteo:ecmwf_ifs', { detail: 'full' });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('models=best_match');
    expect(f.hourly[10].uvIndex).toBe(1);
    expect(f.daily[0].uvIndexMax).toBe(1);
    expect(f.providerId).toBe('openmeteo:ecmwf_ifs');
    expect(f.detailLevel).toBe('full');
  });

  it('batched coordinates → array response in input order', async () => {
    const a = item({ tempShift: 0 });
    const b = { ...item({ tempShift: 10, tz: 'America/New_York', offset: -18000 }) };
    mockFetch({ body: [a, b] });
    const [fa, fb] = await fetchOpenMeteoBatch(
      [
        { lat: 47.29, lon: 8.61 },
        { lat: 40.71, lon: -74.0 },
      ],
      'openmeteo:best_match',
      { detail: 'full' },
    );
    expect(fa.current.tempC).toBeCloseTo(3.2);
    expect(fb.current.tempC).toBeCloseTo(13.2);
    expect(fb.timezone).toBe('America/New_York');
  });

  it('multi-model hybrid reads suffixed keys', async () => {
    const icon = item({ suffix: 'icon_eu', tempShift: 100 });
    const ec = item({ suffix: 'ecmwf_ifs' });
    const merged = { ...ec, hourly: { ...ec.hourly, ...icon.hourly }, daily: { ...ec.daily, ...icon.daily } };
    const calls = mockFetch({ body: merged });
    const f = await fetchOpenMeteoForecast({ lat: 47.29, lon: 8.61 }, 'openmeteo:hybrid_tr_eu', { detail: 'full' });
    expect(calls[0]).toContain('models=icon_eu%2Cecmwf_ifs');
    const at11 = f.hourly.find((h) => h.time === '2026-12-17T11:00')!;
    const at09 = f.hourly.find((h) => h.time === '2026-12-17T09:00')!;
    expect(at11.tempC).toBeGreaterThan(100); // ICON-EU window
    expect(at09.tempC).toBeLessThan(100); // past hour → ECMWF
  });

  it('surfaces HTTP error reasons', async () => {
    mockFetch({ status: 400, body: { error: true, reason: 'Cannot initialize MultiDomains' } });
    await expect(fetchOpenMeteoForecast({ lat: 1, lon: 2 }, 'openmeteo:best_match', { detail: 'full' })).rejects.toThrow(/400.*MultiDomains/);
  });

  it('summary detail parses current + today only', async () => {
    const s = {
      latitude: 1,
      longitude: 2,
      utc_offset_seconds: 0,
      timezone: 'UTC',
      current: { time: '2026-12-17T10:00', temperature_2m: 4, is_day: 1, weather_code: 0, precipitation: 0, cloud_cover: null },
      daily: { time: ['2026-12-17'], temperature_2m_max: [6], temperature_2m_min: [1], sunrise: ['2026-12-17T07:00'], sunset: ['2026-12-17T17:00'], weather_code: [1] },
    };
    mockFetch({ body: s });
    const f = await fetchOpenMeteoForecast({ lat: 1, lon: 2 }, 'openmeteo:ecmwf_ifs', { detail: 'summary' });
    expect(f.detailLevel).toBe('summary');
    expect(f.hourly).toEqual([]);
    expect(f.daily).toHaveLength(1);
    expect(f.current.conditionLabel).toBe('Sunny');
    expect(f.current.humidityPct).toBeNull();
  });
});
