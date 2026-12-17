import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKOFF_MAX_MS, HttpError, backoffDelayMs, isAbortError, isRetryable, parseRetryAfter } from './http';
import { getJson } from './weather/openMeteo';
import { __resetCacheMemory, dedupe, isInFlight } from './cache';
import { mayAttempt, nextFailureState } from '../hooks/useForecasts';
import type { NormalizedForecast } from '../types';

describe('parseRetryAfter', () => {
  const now = Date.UTC(2026, 11, 17, 12);
  it('delta seconds, HTTP-date, invalid, cap', () => {
    expect(parseRetryAfter('120', now)).toBe(120_000);
    expect(parseRetryAfter(' 1.5 ', now)).toBe(1500);
    expect(parseRetryAfter(new Date(now + 90_000).toUTCString(), now)).toBe(90_000);
    expect(parseRetryAfter(new Date(now - 5_000).toUTCString(), now)).toBe(0);
    expect(parseRetryAfter('soon', now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(parseRetryAfter('', now)).toBeNull();
    expect(parseRetryAfter('999999', now)).toBe(3_600_000);
  });
});

describe('backoffDelayMs', () => {
  it('exponential for network/5xx, capped at 15 min', () => {
    const e = new HttpError(503, 'x');
    expect(backoffDelayMs(e, 1)).toBe(30_000);
    expect(backoffDelayMs(e, 2)).toBe(60_000);
    expect(backoffDelayMs(e, 3)).toBe(120_000);
    expect(backoffDelayMs(e, 20)).toBe(BACKOFF_MAX_MS);
    expect(backoffDelayMs(new TypeError('Failed to fetch'), 1)).toBe(30_000);
  });
  it('429 waits ≥ 60 s; Retry-After wins when longer', () => {
    expect(backoffDelayMs(new HttpError(429, 'x'), 1)).toBe(60_000);
    expect(backoffDelayMs(new HttpError(429, 'x', 300_000), 1)).toBe(300_000);
    expect(backoffDelayMs(new HttpError(503, 'x', 5_000), 3)).toBe(120_000);
  });
  it('client errors (bad key / 400) are not retried quickly', () => {
    expect(isRetryable(new HttpError(401, 'x'))).toBe(false);
    expect(backoffDelayMs(new HttpError(400, 'x'), 1)).toBe(BACKOFF_MAX_MS);
  });
  it('abort detection', () => {
    expect(isAbortError(new DOMException('a', 'AbortError'))).toBe(true);
    expect(isAbortError(Object.assign(new Error('a'), { name: 'AbortError' }))).toBe(true);
    expect(isAbortError(new Error('x'))).toBe(false);
  });
});

describe('failure state (useForecasts)', () => {
  const t0 = 1_000_000;
  it('skips automatic retries until the window ends; success clears it', () => {
    const s1 = nextFailureState(undefined, new HttpError(503, 'x'), t0);
    expect(s1.failures).toBe(1);
    expect(mayAttempt(s1, false, t0 + 29_000)).toBe(false);
    expect(mayAttempt(s1, false, t0 + 30_000)).toBe(true);
    const s2 = nextFailureState(s1, new HttpError(503, 'x'), t0 + 30_000);
    expect(s2.until).toBe(t0 + 30_000 + 60_000);
    expect(mayAttempt(undefined, false, t0)).toBe(true);
  });
  it('pull-to-refresh bypasses exponential backoff but not a 429 / Retry-After window', () => {
    const net = nextFailureState(undefined, new TypeError('Failed to fetch'), t0);
    expect(mayAttempt(net, true, t0 + 1)).toBe(true);
    const rl = nextFailureState(undefined, new HttpError(429, 'x', 120_000), t0);
    expect(mayAttempt(rl, true, t0 + 1)).toBe(false);
    expect(mayAttempt(rl, true, t0 + 120_000)).toBe(true);
  });
});

describe('getJson (Open-Meteo)', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('throws HttpError with status, reason and Retry-After', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: true, reason: 'Too many requests' }), { status: 429, headers: { 'Retry-After': '42' } })),
    );
    const err = await getJson('https://x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(429);
    expect((err as HttpError).retryAfterMs).toBe(42_000);
    expect((err as HttpError).message).toContain('Too many requests');
  });
  it('503 without a JSON body still yields a readable error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 503 })));
    const err = (await getJson('https://x').catch((e: unknown) => e)) as HttpError;
    expect(err.status).toBe(503);
    expect(err.message).toBe('Open-Meteo 503: service unavailable');
  });
});

describe('dedupe', () => {
  const fake = {} as NormalizedForecast;
  it('shares one in-flight request per key', async () => {
    __resetCacheMemory();
    const fn = vi.fn(() => new Promise<NormalizedForecast>((r) => setTimeout(() => r(fake), 5)));
    const a = dedupe('k', fn);
    const b = dedupe('k', fn);
    expect(a).toBe(b);
    expect(isInFlight('k')).toBe(true);
    await a;
    expect(fn).toHaveBeenCalledTimes(1);
    expect(isInFlight('k')).toBe(false);
  });
  it('never reuses a request whose signal was aborted (StrictMode remount)', async () => {
    __resetCacheMemory();
    const c1 = new AbortController();
    const fn = vi.fn(
      (signal: AbortSignal) =>
        new Promise<NormalizedForecast>((resolve, reject) => {
          const t = setTimeout(() => resolve(fake), 5);
          signal.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );
    const first = dedupe('k2', () => fn(c1.signal), c1.signal);
    c1.abort();
    expect(isInFlight('k2')).toBe(false);
    const c2 = new AbortController();
    const second = dedupe('k2', () => fn(c2.signal), c2.signal);
    expect(second).not.toBe(first);
    await expect(first).rejects.toThrow('aborted');
    await expect(second).resolves.toBe(fake);
    // the aborted request finishing must not evict the live one early
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('compact cache storage (perf #103)', () => {
  it('packs hourly + daily as a lossless v2 table, shrinks realistic 10-day forecasts to ~18-20 KB', async () => {
    const { packForecast, unpackForecast } = await import('./cache');
    const { makeForecast } = await import('../utils/testFixtures');
    const icons = ['sun-fill', 'cloud-sun-fill', 'cloud-fill', 'cloud-rain-fill', 'cloud-moon-fill'] as const;
    const ptypes = ['none', 'rain', 'snow', 'mixed'] as const;
    const f = makeForecast({
      hour: (time, i) => ({
        tempC: Math.round((10 + Math.sin(i / 4) * 8) * 10) / 10,
        feelsLikeC: Math.round((8 + Math.sin(i / 4) * 8) * 10) / 10,
        weatherCode: [0, 2, 3, 61, 1][i % 5],
        iconId: icons[i % icons.length],
        isDay: Number(time.slice(11, 13)) >= 7 && Number(time.slice(11, 13)) < 18,
        precipMm: i % 4 === 0 ? 1.2 : 0,
        precipProbPct: (i * 10) % 100,
        precipType: ptypes[i % 4],
        windSpeedKmh: Math.round((12 + (i % 15) * 1.1) * 10) / 10,
        windGustKmh: Math.round((22 + (i % 20) * 1.3) * 10) / 10,
        windDirDeg: (i * 17) % 360,
        humidityPct: 55 + (i % 40),
        dewPointC: Math.round((4 + (i % 7) * 0.6) * 10) / 10,
        pressureHpa: Math.round((1010 + Math.cos(i / 10) * 8) * 10) / 10,
        visibilityKm: Math.round((10 + (i % 14) * 0.8) * 10) / 10,
        uvIndex: Number(time.slice(11, 13)) >= 9 && Number(time.slice(11, 13)) <= 16 ? Math.round((i % 7) * 10) / 10 : 0,
        cloudCoverPct: (i * 13) % 100,
      }),
      // polar only on a later row (must not drop key or leak `polar: null` onto earlier rows)
      day: (_d, i) => (i === 2 ? { polar: 'night' } : {}),
    });
    const packed = packForecast(f);
    expect(packed.hourly).toEqual([]);
    expect(packed.daily).toEqual([]);
    expect(packed.h?.v).toBe(2);
    expect(packed.h?.t0).toBe(f.hourly[0].epochMs);
    expect(unpackForecast(JSON.parse(JSON.stringify(packed)))).toEqual(f);
    expect('polar' in unpackForecast(JSON.parse(JSON.stringify(packed))).daily[0]).toBe(false);
    expect(JSON.stringify(packed).length).toBeLessThan(24_000);
    // legacy row-object and v1 packed records still load
    expect(unpackForecast(f)).toBe(f);
    const v1Keys = Object.keys(f.hourly[0]);
    const v1 = { ...f, hourly: [], h: { k: v1Keys, r: f.hourly.map((p) => v1Keys.map((k) => (p as unknown as Record<string, unknown>)[k] ?? null)) } };
    expect(unpackForecast(v1)).toEqual(f);
  });
  it('preserves DST repeated/skipped hours and non-uniform epochMs', async () => {
    const { packForecast, unpackForecast } = await import('./cache');
    const { makeForecast } = await import('../utils/testFixtures');
    const f = makeForecast({ days: 1 });
    f.hourly = f.hourly.slice(0, 5);
    f.hourly[0] = { ...f.hourly[0], time: '2026-11-01T00:00', epochMs: Date.UTC(2026, 10, 1, 4) };
    f.hourly[1] = { ...f.hourly[1], time: '2026-11-01T01:00', epochMs: Date.UTC(2026, 10, 1, 5) };
    f.hourly[2] = { ...f.hourly[2], time: '2026-11-01T01:00', epochMs: Date.UTC(2026, 10, 1, 6) };
    f.hourly[3] = { ...f.hourly[3], time: '2026-11-01T03:00', epochMs: Date.UTC(2026, 10, 1, 8) }; // 2 h gap
    f.hourly[4] = { ...f.hourly[4], time: '2026-11-01T04:30', epochMs: Date.UTC(2026, 10, 1, 9, 30) };
    const packed = packForecast(f);
    expect(packed.h?.t0).toBeUndefined();
    expect(unpackForecast(JSON.parse(JSON.stringify(packed)))).toEqual(f);
  });
  it('persists through localStorage, reloads, and flushes LRU usedAt lazily', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: vi.fn((k: string, v: string) => void store.set(k, v)),
      removeItem: (k: string) => void store.delete(k),
    });
    const cache = await import('./cache');
    const { makeForecast } = await import('../utils/testFixtures');
    cache.__resetCacheMemory();
    const f = makeForecast();
    cache.writeCache('openmeteo:ecmwf_ifs', 47.29, 8.61, f, 1000);
    cache.flushCache();
    const raw = store.get(cache.CACHE_KEY_FULL)!;
    expect(raw).toContain('"h":{"v":2,');
    cache.__resetCacheMemory();
    expect(cache.readCache('openmeteo:ecmwf_ifs', 47.29, 8.61, 2000).full?.forecast).toEqual(f);
    expect(localStorage.setItem).toHaveBeenCalledTimes(1); // read did NOT write immediately
    cache.flushCache();
    expect(localStorage.setItem).toHaveBeenCalledTimes(2); // flushed on pagehide/flush
    cache.__resetCacheMemory();
    expect(cache.readCache('openmeteo:ecmwf_ifs', 47.29, 8.61, 2000).full?.usedAt).toBe(2000);
    vi.unstubAllGlobals();
  });
});

describe('buildForecastUrl', () => {
  it('omits uv vars when UV comes from the parallel best_match call', async () => {
    const { buildForecastUrl } = await import('./weather/openMeteo');
    const u = new URL(buildForecastUrl([{ lat: 1, lon: 2 }], ['ecmwf_ifs'], 'full', { omitUv: true }));
    expect(u.searchParams.get('hourly')).not.toContain('uv_index');
    expect(u.searchParams.get('daily')).not.toContain('uv_index_max');
    expect(new URL(buildForecastUrl([{ lat: 1, lon: 2 }], ['best_match'], 'full')).searchParams.get('hourly')).toContain('uv_index');
  });
});
