// Forecast orchestration hook (SPEC §7.4): synchronous cache hydrate, SWR revalidation,
// summary batch for non-active cities, full detail for active ± 1, 30 s visible-only clock tick.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppLocation, ForecastEntry, NormalizedForecast, ProviderSecrets, UserSettings, WeatherProviderId } from '../types';
import { fetchAlertsFor } from '../services/alerts';
import {
  bestCached,
  cacheKey,
  clearForecastCache,
  dedupe,
  isFresh,
  isInFlight,
  mergeSummaryIntoFull,
  readCache,
  writeCache,
} from '../services/cache';
import { fetchForecast, isRateLimitedProvider } from '../services/weather';
import { fetchOpenMeteoBatch, isOpenMeteoProvider } from '../services/weather/openMeteo';

export interface UseForecastsArgs {
  locations: AppLocation[];
  settings: UserSettings;
  secrets: ProviderSecrets;
  activeLocationId: string;
}

export interface UseForecastsResult {
  forecasts: Record<string, ForecastEntry>;
  ensureForecast: (locationId: string, detail: 'summary' | 'full') => void;
  refresh: (locationId?: string) => Promise<void>;
  nowMs: number;
  clearCache: () => void;
}

const TICK_MS = 30_000;

export function providerForLocation(loc: Pick<AppLocation, 'providerOverride'>, settings: Pick<UserSettings, 'defaultProvider'>): WeatherProviderId {
  return loc.providerOverride ?? settings.defaultProvider ?? 'openmeteo:ecmwf_ifs';
}

function hydrateEntry(loc: AppLocation, pid: WeatherProviderId): ForecastEntry {
  const hit = bestCached(pid, loc.lat, loc.lon);
  return hit
    ? { forecast: hit.forecast, status: 'ready', error: null, offline: false }
    : { forecast: null, status: 'idle', error: null, offline: false };
}

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export function useForecasts({ locations, settings, secrets, activeLocationId }: UseForecastsArgs): UseForecastsResult {
  const keyOf = useCallback(
    (loc: AppLocation) => cacheKey(providerForLocation(loc, settings), loc.lat, loc.lon),
    [settings],
  );

  // Synchronous hydrate before first render (zero-spinner cold start).
  const entryKeys = useRef(new Map<string, string>());
  const [forecasts, setForecasts] = useState<Record<string, ForecastEntry>>(() => {
    const out: Record<string, ForecastEntry> = {};
    for (const loc of locations) {
      const pid = providerForLocation(loc, settings);
      out[loc.id] = hydrateEntry(loc, pid);
      entryKeys.current.set(loc.id, cacheKey(pid, loc.lat, loc.lon));
    }
    return out;
  });
  const [nowMs, setNowMs] = useState(() => Date.now());

  const locsRef = useRef(locations);
  locsRef.current = locations;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const secretsRef = useRef(secrets);
  secretsRef.current = secrets;
  const activeRef = useRef(activeLocationId);
  activeRef.current = activeLocationId;

  // Re-hydrate entries whose cache key changed (new city, provider switch, moved My Location).
  useEffect(() => {
    const patch: Record<string, ForecastEntry> = {};
    let changed = false;
    for (const loc of locations) {
      const pid = providerForLocation(loc, settings);
      const key = cacheKey(pid, loc.lat, loc.lon);
      if (entryKeys.current.get(loc.id) === key) continue;
      entryKeys.current.set(loc.id, key);
      const hydrated = hydrateEntry(loc, pid);
      patch[loc.id] = hydrated;
      changed = true;
    }
    if (!changed) return;
    setForecasts((prev) => {
      const next = { ...prev };
      for (const [id, e] of Object.entries(patch)) {
        const old = prev[id];
        // keep showing the previous data while the new provider loads (never blank the screen)
        next[id] = e.forecast ? e : { ...e, forecast: old?.forecast ?? null, status: old?.forecast ? 'loading' : 'idle' };
      }
      return next;
    });
  }, [locations, settings]);

  const applyResult = useCallback((loc: AppLocation, key: string, f: NormalizedForecast) => {
    if (entryKeys.current.get(loc.id) !== key) return; // provider/location changed meanwhile
    setForecasts((prev) => {
      const old = prev[loc.id]?.forecast;
      let forecast = f;
      if (f.detailLevel === 'summary' && old && old.detailLevel === 'full' && old.providerId === f.providerId) {
        forecast = mergeSummaryIntoFull(old, f);
      }
      return { ...prev, [loc.id]: { forecast, status: 'ready', error: null, offline: false } };
    });
  }, []);

  const applyError = useCallback((loc: AppLocation, key: string, e: unknown) => {
    if (isAbort(e) || entryKeys.current.get(loc.id) !== key) return;
    setForecasts((prev) => {
      const old = prev[loc.id];
      return {
        ...prev,
        [loc.id]: old?.forecast
          ? { ...old, status: 'ready', error: errorMessage(e), offline: true }
          : { forecast: null, status: 'error', error: errorMessage(e), offline: typeof navigator !== 'undefined' && navigator.onLine === false },
      };
    });
  }, []);

  const markLoading = useCallback((id: string) => {
    setForecasts((prev) => {
      const old = prev[id];
      if (old?.status === 'loading' || old?.forecast) return prev;
      return { ...prev, [id]: { forecast: null, status: 'loading', error: null, offline: false } };
    });
  }, []);

  // ---- summary batching (one HTTP call per Open-Meteo provider per tick)
  const pendingSummary = useRef(new Set<string>());
  const summaryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushSummaries = useCallback(() => {
    summaryTimer.current = null;
    const ids = [...pendingSummary.current];
    pendingSummary.current.clear();
    const groups = new Map<WeatherProviderId, AppLocation[]>();
    for (const id of ids) {
      const loc = locsRef.current.find((l) => l.id === id);
      if (!loc) continue;
      const pid = providerForLocation(loc, settingsRef.current);
      const arr = groups.get(pid) ?? [];
      arr.push(loc);
      groups.set(pid, arr);
    }
    for (const [pid, allLocs] of groups) {
      // skip locations whose summary is already in flight (no duplicate upstream request)
      const locs = allLocs.filter((l) => !isInFlight(`${cacheKey(pid, l.lat, l.lon)}|summary`));
      if (!locs.length) continue;
      const batch = fetchOpenMeteoBatch(locs, pid, { detail: 'summary' });
      batch.catch(() => {});
      locs.forEach((loc, i) => {
        const key = cacheKey(pid, loc.lat, loc.lon);
        dedupe(`${key}|summary`, async () => {
          const [all, alerts] = await Promise.all([batch, fetchAlertsFor(loc).catch(() => null)]);
          // alert fetch failed → keep last known alerts rather than silently dropping them
          const kept = alerts ?? bestCached(pid, loc.lat, loc.lon)?.forecast.alerts ?? [];
          return { ...all[i], alerts: kept };
        })
          .then((f) => {
            writeCache(pid, loc.lat, loc.lon, f);
            applyResult(loc, key, f);
          })
          .catch((e) => applyError(loc, key, e));
      });
    }
  }, [applyError, applyResult]);

  const runFetch = useCallback(
    (loc: AppLocation, detail: 'summary' | 'full', force: boolean): Promise<void> => {
      const pid = providerForLocation(loc, settingsRef.current);
      const key = cacheKey(pid, loc.lat, loc.lon);
      if (!force) {
        const { full, summary } = readCache(pid, loc.lat, loc.lon);
        if (full && isFresh(full.savedAt)) return Promise.resolve();
        if (detail === 'summary' && summary && isFresh(summary.savedAt)) return Promise.resolve();
        // Rate-limited BYOK providers: never poll non-active cities while any usable cache exists.
        if (isRateLimitedProvider(pid) && loc.id !== activeRef.current && (full || summary)) return Promise.resolve();
      }
      markLoading(loc.id);
      if (detail === 'summary' && isOpenMeteoProvider(pid)) {
        pendingSummary.current.add(loc.id);
        if (!summaryTimer.current) summaryTimer.current = setTimeout(flushSummaries, 0);
        return Promise.resolve();
      }
      return dedupe(`${key}|full`, () =>
        fetchForecast(loc, pid, { detail: 'full', secrets: secretsRef.current }),
      )
        .then((f) => {
          writeCache(pid, loc.lat, loc.lon, f);
          applyResult(loc, key, f);
        })
        .catch((e) => applyError(loc, key, e));
    },
    [applyError, applyResult, flushSummaries, markLoading],
  );

  const ensureForecast = useCallback(
    (locationId: string, detail: 'summary' | 'full') => {
      const loc = locsRef.current.find((l) => l.id === locationId);
      if (loc) void runFetch(loc, detail, false);
    },
    [runFetch],
  );

  /** Detail level each location needs right now (active ± 1 → full). */
  const plan = useCallback((): Array<[AppLocation, 'summary' | 'full']> => {
    const locs = locsRef.current;
    const ai = Math.max(0, locs.findIndex((l) => l.id === activeRef.current));
    const out: Array<[AppLocation, 'summary' | 'full']> = [];
    locs.forEach((loc, i) => {
      const near = Math.abs(i - ai) <= 1;
      const pid = providerForLocation(loc, settingsRef.current);
      // Rate-limited BYOK providers (e.g. Tomorrow.io 25/h): never batch-poll the whole list;
      // only the active city and its direct neighbours (neighbours only when nothing is cached).
      if (isRateLimitedProvider(pid) && !near) return;
      out.push([loc, near ? 'full' : 'summary']);
    });
    return out;
  }, []);

  const revalidateAll = useCallback(() => {
    for (const [loc, detail] of plan()) void runFetch(loc, detail, false);
  }, [plan, runFetch]);

  const refresh = useCallback(
    async (locationId?: string) => {
      if (locationId) {
        const loc = locsRef.current.find((l) => l.id === locationId);
        if (loc) await runFetch(loc, 'full', true);
        return;
      }
      await Promise.all(
        plan().map(([loc, detail]) => {
          const pid = providerForLocation(loc, settingsRef.current);
          // honour BYOK quotas even on a manual refresh-all: only the active city
          if (isRateLimitedProvider(pid) && loc.id !== activeRef.current) return Promise.resolve();
          return runFetch(loc, detail, true);
        }),
      );
    },
    [plan, runFetch],
  );

  const clearCache = useCallback(() => {
    clearForecastCache();
    void refresh();
  }, [refresh]);

  // Drive fetches whenever the set of locations, providers or the active city changes.
  const locSignature = useMemo(
    () => locations.map((l) => `${l.id}@${keyOf(l)}`).join('|'),
    [locations, keyOf],
  );
  useEffect(() => {
    revalidateAll();
  }, [locSignature, activeLocationId, revalidateAll]);

  // 30 s clock tick, only while visible; revalidate (cheap freshness check) on tick & resume.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      timer = setInterval(() => {
        setNowMs(Date.now());
        revalidateAll();
      }, TICK_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        revalidateAll();
        start();
      } else {
        stop();
      }
    };
    const onOnline = () => revalidateAll();
    if (typeof document !== 'undefined') {
      if (document.visibilityState === 'visible') start();
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('online', onOnline);
    }
    return () => {
      stop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('online', onOnline);
      }
    };
  }, [revalidateAll]);

  // Drop entries for removed locations.
  useEffect(() => {
    const ids = new Set(locations.map((l) => l.id));
    setForecasts((prev) => {
      const stale = Object.keys(prev).filter((id) => !ids.has(id));
      if (!stale.length) return prev;
      const next = { ...prev };
      for (const id of stale) {
        delete next[id];
        entryKeys.current.delete(id);
      }
      return next;
    });
  }, [locations]);

  return { forecasts, ensureForecast, refresh, nowMs, clearCache };
}
