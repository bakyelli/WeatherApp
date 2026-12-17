// Forward geocoding via Open-Meteo (cities, districts, IATA airports). SPEC §6.3.
import type { GeoResult } from '../types';

const URL_BASE = 'https://geocoding-api.open-meteo.com/v1/search';

interface RawGeo {
  id?: number;
  name?: string;
  admin1?: string;
  country?: string;
  country_code?: string;
  latitude?: number;
  longitude?: number;
  timezone?: string;
  feature_code?: string;
}

export function parseGeoResults(payload: unknown): GeoResult[] {
  const results = (payload as { results?: RawGeo[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results
    .filter((r) => typeof r.latitude === 'number' && typeof r.longitude === 'number' && r.name)
    .map((r) => ({
      id: r.id ?? Math.round((r.latitude! + 90) * 1e6 + (r.longitude! + 180) * 1e3),
      name: r.name!,
      admin1: r.admin1 ?? '',
      country: r.country ?? '',
      countryCode: (r.country_code ?? '').toUpperCase(),
      lat: r.latitude!,
      lon: r.longitude!,
      timezone: r.timezone ?? 'UTC',
      featureCode: r.feature_code ?? '',
    }));
}

const memo = new Map<string, GeoResult[]>();

/** Searches places; returns [] for queries shorter than 2 characters. */
export async function searchPlaces(q: string, signal?: AbortSignal): Promise<GeoResult[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  const key = query.toLowerCase();
  const hit = memo.get(key);
  if (hit) return hit;
  const url = `${URL_BASE}?name=${encodeURIComponent(query)}&count=10&language=en&format=json`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Geocoding ${res.status}`);
  const results = parseGeoResults(await res.json());
  memo.set(key, results);
  return results;
}

/** True for airports (show the Plane icon). */
export function isAirport(geo: Pick<GeoResult, 'featureCode'>): boolean {
  return geo.featureCode === 'AIRP' || geo.featureCode === 'AIRF' || geo.featureCode === 'AIRH';
}

/** Stable Firestore-friendly id for a saved location (`loc_38.42_27.14`). */
export function locationIdFor(lat: number, lon: number): string {
  return `loc_${lat.toFixed(2)}_${lon.toFixed(2)}`;
}
