// Device location + keyless BigDataCloud reverse geocode (SPEC §6.3), cached 24 h.
import { useCallback, useEffect, useRef, useState } from 'react';
import { MY_LOCATION_ID, type AppLocation } from '../types';

export type GeoStatus = 'idle' | 'prompt' | 'granted' | 'denied' | 'unavailable';

export interface UseUserLocationResult {
  status: GeoStatus;
  coords: { lat: number; lon: number } | null;
  place: AppLocation | null;
  request: () => void;
}

const POS_KEY = 'weather_last_position_v1';
const PLACE_KEY = 'weather_place_cache_v1';
const PLACE_TTL = 24 * 60 * 60_000;

interface PlaceInfo {
  name: string;
  admin1: string;
  country: string;
  countryCode: string;
  timezone: string;
  at: number;
}

function deviceTz(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

const placeKey = (lat: number, lon: number) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

export function parseBigDataCloud(d: Record<string, unknown>, lat: number, lon: number): PlaceInfo {
  const info = (d.localityInfo as { informative?: Array<{ name?: string; description?: string }> } | undefined)?.informative ?? [];
  const tz = info.find((x) => (x.description ?? '').toLowerCase() === 'time zone')?.name;
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  return {
    name: s(d.city) || s(d.locality) || s(d.principalSubdivision) || `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
    admin1: s(d.principalSubdivision),
    country: s(d.countryName),
    countryCode: s(d.countryCode).toUpperCase(),
    timezone: tz || deviceTz(),
    at: Date.now(),
  };
}

export async function reverseGeocode(lat: number, lon: number, signal?: AbortSignal): Promise<PlaceInfo> {
  const cache = readJson<Record<string, PlaceInfo>>(PLACE_KEY) ?? {};
  const key = placeKey(lat, lon);
  const hit = cache[key];
  if (hit && Date.now() - hit.at < PLACE_TTL) return hit;
  const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Reverse geocode ${res.status}`);
  const info = parseBigDataCloud((await res.json()) as Record<string, unknown>, lat, lon);
  const now = Date.now();
  for (const k of Object.keys(cache)) if (now - cache[k].at > PLACE_TTL) delete cache[k];
  cache[key] = info;
  writeJson(PLACE_KEY, cache);
  return info;
}

function toAppLocation(lat: number, lon: number, info: PlaceInfo | null): AppLocation {
  return {
    id: MY_LOCATION_ID,
    name: info?.name ?? 'My Location',
    admin1: info?.admin1 ?? '',
    country: info?.country ?? '',
    countryCode: info?.countryCode ?? '',
    lat,
    lon,
    timezone: info?.timezone ?? deviceTz(),
    isMyLocation: true,
    providerOverride: null,
  };
}

/**
 * Watches permission state; when `enabled` and permission is granted, resolves the device
 * position (restoring the last fix synchronously for instant cold start).
 */
export function useUserLocation(enabled: boolean): UseUserLocationResult {
  const supported = typeof navigator !== 'undefined' && 'geolocation' in navigator;
  const [status, setStatus] = useState<GeoStatus>(supported ? 'idle' : 'unavailable');
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(() =>
    enabled ? readJson<{ lat: number; lon: number }>(POS_KEY) : null,
  );
  const [place, setPlace] = useState<AppLocation | null>(() => {
    if (!enabled) return null;
    const pos = readJson<{ lat: number; lon: number }>(POS_KEY);
    if (!pos) return null;
    const cache = readJson<Record<string, PlaceInfo>>(PLACE_KEY) ?? {};
    return toAppLocation(pos.lat, pos.lon, cache[placeKey(pos.lat, pos.lon)] ?? null);
  });
  const requesting = useRef(false);

  const locate = useCallback(() => {
    if (!supported || requesting.current) return;
    requesting.current = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        requesting.current = false;
        // ~1 km precision is plenty and keeps the cache key stable across small GPS jitter
        const lat = Math.round(pos.coords.latitude * 1000) / 1000;
        const lon = Math.round(pos.coords.longitude * 1000) / 1000;
        setStatus('granted');
        setCoords((prev) => (prev && prev.lat === lat && prev.lon === lon ? prev : { lat, lon }));
        writeJson(POS_KEY, { lat, lon });
        setPlace((prev) => (prev && prev.lat === lat && prev.lon === lon ? prev : toAppLocation(lat, lon, null)));
        reverseGeocode(lat, lon)
          .then((info) => setPlace(toAppLocation(lat, lon, info)))
          .catch(() => {
            /* offline: keep coordinate fallback name */
          });
      },
      (err) => {
        requesting.current = false;
        setStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable');
      },
      { enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: 15_000 },
    );
  }, [supported]);

  // Permission state tracking.
  useEffect(() => {
    if (!supported) return;
    let perm: PermissionStatus | null = null;
    let cancelled = false;
    const apply = (state: PermissionState) => {
      if (cancelled) return;
      if (state === 'granted') {
        setStatus('granted');
        if (enabled) locate();
      } else if (state === 'denied') {
        setStatus('denied');
      } else {
        setStatus('prompt');
      }
    };
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((p) => {
          perm = p;
          apply(p.state);
          p.onchange = () => apply(p.state);
        })
        .catch(() => setStatus('prompt'));
    } else {
      setStatus('prompt');
    }
    return () => {
      cancelled = true;
      if (perm) perm.onchange = null;
    };
  }, [enabled, locate, supported]);

  // Refresh position when the app comes back to the foreground.
  useEffect(() => {
    if (!enabled || !supported) return;
    const onVis = () => {
      if (document.visibilityState === 'visible' && status === 'granted') locate();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [enabled, locate, status, supported]);

  const request = useCallback(() => locate(), [locate]);

  return {
    status,
    coords: enabled ? coords : null,
    place: enabled ? place : null,
    request,
  };
}
