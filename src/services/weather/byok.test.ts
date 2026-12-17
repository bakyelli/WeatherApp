import { afterEach, describe, expect, it, vi } from 'vitest';
import { epochFromLocalIso, localIsoFromEpoch, mapSeverity, offsetSecondsAt, parseAmPm } from './byokCommon';
import { fetchOwmOneCall, owmIdToWmo } from './owmOneCall';
import { fetchWeatherApi } from './weatherApi';
import { tomorrowCodeToWmo } from './tomorrowIo';
import { googleTypeToWmo } from './googleWeather';
import { pirateToWmo } from './pirateWeather';

function mockFetch(body: unknown, status = 200) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('byokCommon time helpers', () => {
  it('formats local ISO in the city timezone, not the host timezone', () => {
    const ms = Date.UTC(2026, 11, 17, 15, 36); // 15:36Z
    expect(localIsoFromEpoch(ms, 'Europe/Istanbul')).toBe('2026-12-17T18:36');
    expect(localIsoFromEpoch(ms, 'America/New_York')).toBe('2026-12-17T10:36');
    expect(offsetSecondsAt(ms, 'Europe/Zurich')).toBe(3600);
    expect(epochFromLocalIso('2026-12-17T18:36', 10800)).toBe(ms);
  });
  it('parses WeatherAPI am/pm astro times', () => {
    expect(parseAmPm('2026-12-17', '07:12 AM')).toBe('2026-12-17T07:12');
    expect(parseAmPm('2026-12-17', '04:36 PM')).toBe('2026-12-17T16:36');
    expect(parseAmPm('2026-12-17', '12:05 AM')).toBe('2026-12-17T00:05');
  });
  it('maps severities without inventing levels', () => {
    expect(mapSeverity('Extreme')).toBe('red');
    expect(mapSeverity('Severe')).toBe('orange');
    expect(mapSeverity('Moderate')).toBe('yellow');
    expect(mapSeverity('Minor')).toBe('advisory');
    expect(mapSeverity(null, 'Yellow warning for rain')).toBe('yellow');
    expect(mapSeverity(null, 'Special weather statement')).toBe('advisory');
  });
});

describe('condition code mapping', () => {
  it('maps provider codes to WMO', () => {
    expect(owmIdToWmo(800)).toBe(0);
    expect(owmIdToWmo(502)).toBe(65);
    expect(owmIdToWmo(601)).toBe(73);
    expect(owmIdToWmo(211)).toBe(95);
    expect(tomorrowCodeToWmo(4001)).toBe(63);
    expect(tomorrowCodeToWmo(10000)).toBe(0);
    expect(googleTypeToWmo('HEAVY_RAIN')).toBe(65);
    expect(googleTypeToWmo('PARTLY_CLOUDY')).toBe(2);
    expect(pirateToWmo('rain', 8)).toBe(65);
    expect(pirateToWmo('clear-night')).toBe(0);
  });
});

describe('adapters', () => {
  it('rejects without a key', async () => {
    await expect(fetchOwmOneCall({ lat: 1, lon: 2 }, { detail: 'full', secrets: {} })).rejects.toThrow(/Missing API key/);
  });

  it('normalizes an OWM One Call payload (metric units, alerts, daily wind range)', async () => {
    vi.useFakeTimers();
    const now = Date.UTC(2026, 11, 17, 12, 0);
    vi.setSystemTime(now);
    const base = now / 1000;
    const hourly = Array.from({ length: 48 }, (_, i) => ({
      dt: base + i * 3600,
      temp: 10 + (i % 5),
      feels_like: 8,
      pressure: 1012,
      humidity: 70,
      dew_point: 5,
      uvi: 1,
      clouds: 90,
      visibility: 10000,
      wind_speed: 5 + (i % 3), // m/s
      wind_deg: 200,
      wind_gust: 9,
      pop: 0.85,
      rain: { '1h': 1.2 },
      weather: [{ id: 501, icon: '10d' }],
    }));
    const fetchFn = mockFetch({
      timezone: 'Europe/Istanbul',
      timezone_offset: 10800,
      current: { dt: base, sunrise: base - 4 * 3600, sunset: base + 2 * 3600, temp: 11.4, feels_like: 9, pressure: 1012, humidity: 70, wind_speed: 5, wind_gust: 10, wind_deg: 190, clouds: 90, visibility: 9000, weather: [{ id: 500, icon: '10d' }], rain: { '1h': 0.4 } },
      hourly,
      daily: Array.from({ length: 8 }, (_, i) => ({
        dt: base + i * 86400,
        sunrise: base - 4 * 3600 + i * 86400,
        sunset: base + 2 * 3600 + i * 86400,
        temp: { min: 6, max: 14 },
        wind_speed: 8,
        wind_gust: 14,
        wind_deg: 210,
        pop: 0.9,
        rain: 31.5,
        uvi: 2,
        clouds: 80,
        weather: [{ id: 502 }],
      })),
      alerts: [{ sender_name: 'MGM', event: 'Yellow Warning for Rain', start: base - 3600, end: base + 86400, description: 'Heavy rain', tags: ['Rain'] }],
    });
    const f = await fetchOwmOneCall({ lat: 38.4237, lon: 27.1428 }, { detail: 'full', secrets: { openWeatherApiKey: 'test-key' } });
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(f.providerId).toBe('owm_onecall');
    expect(f.timezone).toBe('Europe/Istanbul');
    expect(f.utcOffsetSeconds).toBe(10800);
    expect(f.current.observedAt).toBe('2026-12-17T15:00');
    expect(f.current.windSpeedKmh).toBeCloseTo(18);
    expect(f.current.visibilityKm).toBe(9);
    expect(f.hourly[0].time).toBe('2026-12-17T15:00');
    expect(f.hourly[0].precipProbPct).toBe(85);
    expect(f.daily.length).toBe(8);
    expect(f.daily[0].date).toBe('2026-12-17');
    expect(f.daily[0].precipSumMm).toBeCloseTo(31.5);
    expect(f.daily[1].windSpeedMinKmh).toBeCloseTo(18);
    expect(f.daily[1].windSpeedMaxKmh).toBeCloseTo(25.2);
    expect(f.alerts).toHaveLength(1);
    expect(f.alerts[0].severity).toBe('yellow');
    expect(f.alerts[0].sender).toBe('MGM');
    // the key is passed to the provider but never leaks into the result
    expect(JSON.stringify(f)).not.toContain('test-key');
  });

  it('normalizes WeatherAPI.com and flags the 3-day free tier', async () => {
    vi.useFakeTimers();
    const now = Date.UTC(2026, 11, 17, 12, 0);
    vi.setSystemTime(now);
    const mkDay = (date: string, dayOffset: number) => ({
      date,
      day: { maxtemp_c: 7, mintemp_c: 2, maxwind_kph: 20, totalprecip_mm: 3.3, daily_chance_of_rain: 70, daily_chance_of_snow: 0, condition: { code: 1189 }, uv: 1 },
      astro: { sunrise: '08:10 AM', sunset: '04:36 PM' },
      hour: Array.from({ length: 24 }, (_, h) => ({
        time_epoch: Date.UTC(2026, 11, 17 + dayOffset, h - 1) / 1000, // Zurich = UTC+1
        temp_c: 4,
        is_day: h >= 8 && h < 17 ? 1 : 0,
        condition: { code: 1183 },
        wind_kph: 10 + h,
        wind_degree: 90,
        pressure_mb: 1015,
        precip_mm: 0.2,
        humidity: 80,
        cloud: 100,
        feelslike_c: 1,
        chance_of_rain: 60,
        chance_of_snow: 0,
        vis_km: 10,
        gust_kph: 30,
        uv: 0,
      })),
    });
    mockFetch({
      location: { tz_id: 'Europe/Zurich' },
      current: { last_updated_epoch: now / 1000, temp_c: 6, is_day: 1, condition: { code: 1006 }, wind_kph: 12, wind_degree: 80, pressure_mb: 1015, precip_mm: 0, humidity: 80, cloud: 100, feelslike_c: 3, vis_km: 10, uv: 1, gust_kph: 25 },
      forecast: { forecastday: [mkDay('2026-12-17', 0), mkDay('2026-12-18', 1), mkDay('2026-12-19', 2)] },
      alerts: {
        alert: [
          { headline: 'Wind warning', severity: 'Moderate', event: 'Wind', effective: '2026-12-17T10:00:00+00:00', expires: '2026-12-18T10:00:00+00:00', desc: 'Gusts' },
          { headline: 'Wind warning', severity: 'Moderate', event: 'Wind', effective: '2026-12-17T10:00:00+00:00', expires: '2026-12-18T10:00:00+00:00', desc: 'Gusts' },
        ],
      },
    });
    const f = await fetchWeatherApi({ lat: 47.2896, lon: 8.6134 }, { detail: 'full', secrets: { weatherApiKey: 'k' } });
    expect(f.fallbackNote).toBe('Free tier: 3-day forecast only');
    expect(f.daily).toHaveLength(3);
    expect(f.daily[0].sunset).toBe('2026-12-17T16:36');
    expect(f.hourly[0].time).toBe('2026-12-17T00:00');
    expect(f.hourly).toHaveLength(72);
    expect(f.daily[0].windSpeedMinKmh).toBe(10);
    expect(f.daily[0].windSpeedMaxKmh).toBe(33);
    expect(f.alerts).toHaveLength(1);
    expect(f.alerts[0].severity).toBe('yellow');
  });

  it('surfaces an unauthorized key as a friendly error', async () => {
    mockFetch({ message: 'Invalid API key' }, 401);
    await expect(fetchOwmOneCall({ lat: 1, lon: 2 }, { detail: 'full', secrets: { openWeatherApiKey: 'bad' } })).rejects.toThrow(
      /unauthorized/,
    );
  });
});
