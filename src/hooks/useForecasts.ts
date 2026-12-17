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
import { HttpError, backoffDelayMs, isAbortError } from '../services/http';
import { rollForecastToNow } from '../utils/rollover';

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

const isAbort = isAbortError;

interface FailureState {
  failures: number;
  until: number; // epoch ms before which automatic retries are skipped
  error: unknown;
}

/** Records one more consecutive failure for a key and returns the new backoff state. */
export function nextFailureState(prev: FailureState | undefined, error: unknown, now = Date.now()): FailureState {
  const failures = (prev?.failures ?? 0) + 1;
  return { failures, until: now + backoffDelayMs(error, failures), error };
}

/** Whether an attempt for a key may run now (`force` = user pull-to-refresh / retry button). */
export function mayAttempt(state: FailureState | undefined, force: boolean, now = Date.now()): boolean {
  if (!state || now >= state.until) return true;
  if (!force) return false;
  // A manual refresh bypasses exponential backoff, but never an explicit rate limit window.
  const e = state.error;
  return !(e instanceof HttpError && (e.status === 429 || e.retryAfterMs != null));
}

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
  // Connectivity: shown immediately (fresh cache + offline reload, mid-session disconnects).
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);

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
    failuresRef.current.delete(key);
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

  // ---- per-key failure backoff (429/503/network): exponential 30 s → 15 min, Retry-After honoured
  const failuresRef = useRef(new Map<string, FailureState>());

  /**
   * Runs once per upstream request (inside `dedupe`, so concurrent callers — DetailPage's
   * ensureForecast + revalidateAll — can't double-count a failure): cache on success, backoff on error.
   */
  const track = useCallback((pid: WeatherProviderId, loc: AppLocation, key: string, p: Promise<NormalizedForecast>) =>
    p.then(
      (f) => {
        writeCache(pid, loc.lat, loc.lon, f);
        failuresRef.current.delete(key);
        return f;
      },
      (e: unknown) => {
        if (!isAbort(e)) failuresRef.current.set(key, nextFailureState(failuresRef.current.get(key), e));
        throw e;
      },
    ), []);

  const applyError = useCallback((loc: AppLocation, key: string, e: unknown) => {
    if (isAbort(e)) return;
    if (entryKeys.current.get(loc.id) !== key) return;
    // "Offline" only for real connectivity failures; an HTTP error with cached data just keeps the
    // cached forecast (its "Updated …" age stays honest).
    const offline = (typeof navigator !== 'undefined' && navigator.onLine === false) || !(e instanceof HttpError);
    setForecasts((prev) => {
      const old = prev[loc.id];
      return {
        ...prev,
        [loc.id]: old?.forecast
          ? { ...old, status: 'ready', error: errorMessage(e), offline }
          : { forecast: null, status: 'error', error: errorMessage(e), offline: typeof navigator !== 'undefined' && navigator.onLine === false },
      };
    });
  }, []);

  // ---- abort everything in flight when the hook unmounts (sign-out, StrictMode remount)
  const ctrlRef = useRef<AbortController | null>(null);
  const getSignal = useCallback((): AbortSignal => {
    if (!ctrlRef.current || ctrlRef.current.signal.aborted) ctrlRef.current = new AbortController();
    return ctrlRef.current.signal;
  }, []);
  useEffect(
    () => () => {
      ctrlRef.current?.abort();
      ctrlRef.current = null;
    },
    [],
  );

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
      // (and those whose full forecast is in flight — it carries everything a summary would)
      const locs = allLocs.filter((l) => {
        const k = cacheKey(pid, l.lat, l.lon);
        return !isInFlight(`${k}|summary`) && !isInFlight(`${k}|full`);
      });
      if (!locs.length) continue;
      const signal = getSignal();
      const batch = fetchOpenMeteoBatch(locs, pid, { detail: 'summary', signal });
      batch.catch(() => {});
      locs.forEach((loc, i) => {
        const key = cacheKey(pid, loc.lat, loc.lon);
        dedupe(
          `${key}|summary`,
          () =>
            track(
              pid,
              loc,
              key,
              (async () => {
                const [all, alerts] = await Promise.all([batch, fetchAlertsFor(loc, signal).catch(() => null)]);
                // alert fetch failed → keep last known alerts rather than silently dropping them
                const kept = alerts ?? bestCached(pid, loc.lat, loc.lon)?.forecast.alerts ?? [];
                return { ...all[i], alerts: kept };
              })(),
            ),
          signal,
        )
          .then((f) => applyResult(loc, key, f))
          .catch((e) => applyError(loc, key, e));
      });
    }
  }, [applyError, applyResult, getSignal, track]);

  const runFetch = useCallback(
    (loc: AppLocation, detail: 'summary' | 'full', force: boolean): Promise<void> => {
      const pid = providerForLocation(loc, settingsRef.current);
      const key = cacheKey(pid, loc.lat, loc.lon);
      const failure = failuresRef.current.get(key);
      if (!mayAttempt(failure, force)) {
        // backing off: keep showing whatever we have (cached fallback) and surface the last error
        if (force && failure) applyError(loc, key, failure.error);
        return Promise.resolve();
      }
      if (!force) {
        const { full, summary } = readCache(pid, loc.lat, loc.lon);
        if (full && isFresh(full.savedAt)) return Promise.resolve();
        if (detail === 'summary' && summary && isFresh(summary.savedAt)) return Promise.resolve();
        // a full forecast already on its way supersedes any summary request
        if (detail === 'summary' && isInFlight(`${key}|full`)) return Promise.resolve();
        // Rate-limited BYOK providers: never poll non-active cities while any usable cache exists.
        if (isRateLimitedProvider(pid) && loc.id !== activeRef.current && (full || summary)) return Promise.resolve();
      }
      markLoading(loc.id);
      if (detail === 'summary' && isOpenMeteoProvider(pid)) {
        pendingSummary.current.add(loc.id);
        if (!summaryTimer.current) summaryTimer.current = setTimeout(flushSummaries, 0);
        return Promise.resolve();
      }
      const signal = getSignal();
      return dedupe(
        `${key}|full`,
        () => track(pid, loc, key, fetchForecast(loc, pid, { detail: 'full', secrets: secretsRef.current, signal })),
        signal,
      )
        .then((f) => applyResult(loc, key, f))
        .catch((e) => applyError(loc, key, e));
    },
    [applyError, applyResult, flushSummaries, getSignal, markLoading, track],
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
    const onOnline = () => {
      setIsOffline(false);
      // connectivity is back: network-failure backoffs no longer apply (HTTP 429/5xx windows stay)
      for (const [k, st] of failuresRef.current) if (!(st.error instanceof HttpError)) failuresRef.current.delete(k);
      revalidateAll();
    };
    const onOffline = () => setIsOffline(true);
    if (typeof document !== 'undefined') {
      if (document.visibilityState === 'visible') start();
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
    }
    return () => {
      stop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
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

  // Day rollover: after the city's local midnight a cached/SWR forecast's first daily row is
  // "yesterday" until revalidation (or all day offline) — expose a rolled view so every consumer's
  // daily[0] is the city-local today. Identity-preserving to keep memoized cards cheap.
  const rolledRef = useRef(new WeakMap<ForecastEntry, { sig: string; entry: ForecastEntry }>());
  const viewForecasts = useMemo(() => {
    let changed = false;
    const out: Record<string, ForecastEntry> = {};
    for (const [id, e] of Object.entries(forecasts)) {
      const f = e.forecast;
      const rolled = f ? rollForecastToNow(f, nowMs) : f;
      const offline = e.offline || (isOffline && !!f);
      if (!f || !rolled || (rolled === f && offline === e.offline)) {
        out[id] = e;
        continue;
      }
      changed = true;
      const sig = `${rolled.daily[0]?.date ?? ''}|${rolled.alerts.length}|${offline}`;
      const hit = rolledRef.current.get(e);
      if (hit && hit.sig === sig) out[id] = hit.entry;
      else {
        const entry = { ...e, forecast: rolled, offline };
        rolledRef.current.set(e, { sig, entry });
        out[id] = entry;
      }
    }
    return changed ? out : forecasts;
  }, [forecasts, nowMs, isOffline]);

  return { forecasts: viewForecasts, ensureForecast, refresh, nowMs, clearCache };
}
