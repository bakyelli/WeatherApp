import { beforeEach, describe, expect, it, vi } from 'vitest';

// Force local-preview mode (no Firebase config) regardless of the developer's .env.local.
vi.mock('../lib/firebase', () => ({
  loadFirestore: () => null,
  auth: null,
  app: null,
  googleProvider: null,
  isFirebaseConfigured: false,
  allowedEmails: [],
  ADMIN_EMAILS: ['bakyelli@gmail.com'],
}));

import {
  DEFAULT_SETTINGS,
  LOCAL_LOCATIONS_KEY,
  LOCAL_SECRETS_KEY,
  LOCAL_SETTINGS_KEY,
  buildLocationFromGeo,
  deleteLocation,
  firestoreRetryDelayMs,
  locationIdFor,
  mergeSecrets,
  readLocalLocations,
  readLocalSecrets,
  reorderLocations,
  sanitizeLocation,
  sanitizeSecrets,
  sanitizeSettings,
  saveLocation,
  saveSecrets,
  saveSettings,
  subscribeLocations,
  subscribeSettings,
} from './storage';
import type { GeoResult, SavedLocation, UserSettings } from '../types';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

const memory = new MemoryStorage();
const windowListeners = new Map<string, Set<(e: unknown) => void>>();
vi.stubGlobal('window', {
  localStorage: memory,
  addEventListener(type: string, fn: (e: unknown) => void) {
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type)!.add(fn);
  },
  removeEventListener(type: string, fn: (e: unknown) => void) {
    windowListeners.get(type)?.delete(fn);
  },
});
const dispatchWindow = (type: string, e: unknown) => windowListeners.get(type)?.forEach((fn) => fn(e));

const izmir: GeoResult = {
  id: 311046,
  name: 'Izmir',
  admin1: 'İzmir',
  country: 'Türkiye',
  countryCode: 'TR',
  lat: 38.41273,
  lon: 27.13838,
  timezone: 'Europe/Istanbul',
  featureCode: 'PPLA',
};

const LOCATION_KEYS = [
  'id', 'name', 'admin1', 'country', 'countryCode', 'lat', 'lon', 'timezone', 'featureCode',
  'order', 'providerOverride', 'notifyAlerts', 'notifyRain', 'createdAt', 'updatedAt',
].sort();
const SETTINGS_KEYS = [
  'units', 'defaultProvider', 'useMyLocation', 'defaultForecastMode', 'lastActiveLocationId',
  'notificationsEnabled', 'dailySummaryTime', 'updatedAt',
].sort();
const UNIT_KEYS = ['temperature', 'wind', 'precipitation', 'pressure', 'distance', 'timeFormat'].sort();

beforeEach(() => memory.clear());

describe('sanitizeLocation (firestore.rules alignment)', () => {
  it('produces exactly the 15 allowed keys with bounded values', () => {
    const loc = sanitizeLocation({
      id: 'x'.repeat(120),
      name: '  ' + 'N'.repeat(200),
      admin1: 'A'.repeat(200),
      country: 'C'.repeat(200),
      countryCode: 'tur-long',
      lat: 123,
      lon: -500,
      timezone: '',
      featureCode: 'F'.repeat(40),
      order: 999,
      providerOverride: 'not-a-provider' as never,
      createdAt: -1,
      updatedAt: Number.NaN,
      // @ts-expect-error extra keys must be dropped
      evil: true,
    });
    expect(Object.keys(loc).sort()).toEqual(LOCATION_KEYS);
    expect(loc.id).toHaveLength(80);
    expect(loc.name).toHaveLength(120);
    expect(loc.admin1).toHaveLength(120);
    expect(loc.countryCode).toHaveLength(4);
    expect(loc.lat).toBe(90);
    expect(loc.lon).toBe(-180);
    expect(loc.timezone).toBe('UTC');
    expect(loc.featureCode).toHaveLength(20);
    expect(loc.order).toBe(100);
    expect(loc.providerOverride).toBeNull();
    expect(loc.createdAt).toBeGreaterThan(0);
    expect(loc.updatedAt).toBeGreaterThan(0);
  });

  it('keeps valid provider overrides and createdAt', () => {
    const loc = sanitizeLocation({ id: 'a', name: 'B', providerOverride: 'openmeteo:meteoswiss', createdAt: 5 });
    expect(loc.providerOverride).toBe('openmeteo:meteoswiss');
    expect(loc.createdAt).toBe(5);
  });

  it('builds deterministic IDs from coordinates', () => {
    expect(locationIdFor(38.41273, 27.13838)).toBe('loc_38.41_27.14');
    const loc = buildLocationFromGeo(izmir, 3);
    expect(loc.id).toBe('loc_38.41_27.14');
    expect(loc.order).toBe(3);
    expect(loc.notifyAlerts).toBe(true);
    expect(loc.notifyRain).toBe(false);
    expect(Object.keys(loc).sort()).toEqual(LOCATION_KEYS);
  });
});

describe('sanitizeSettings', () => {
  it('returns defaults for empty input with exactly 8 keys + 6 unit keys', () => {
    const s = sanitizeSettings(null);
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(Object.keys(s).sort()).toEqual(SETTINGS_KEYS);
    expect(Object.keys(s.units).sort()).toEqual(UNIT_KEYS);
    expect(s.defaultProvider).toBe('openmeteo:ecmwf_ifs');
    expect(s.units.timeFormat).toBe('24h');
  });

  it('rejects invalid enum values and bad time strings', () => {
    const s = sanitizeSettings({
      units: { temperature: 'K', wind: 'bft', precipitation: 'in', pressure: 'psi', distance: 'mi', timeFormat: '12h' } as never,
      defaultProvider: 'bogus' as never,
      defaultForecastMode: 'wind',
      dailySummaryTime: '24:61',
      lastActiveLocationId: 'z'.repeat(150),
      // @ts-expect-error extra keys must be dropped
      extra: 1,
    });
    expect(s.units).toEqual({ temperature: 'C', wind: 'bft', precipitation: 'in', pressure: 'hPa', distance: 'mi', timeFormat: '12h' });
    expect(s.defaultProvider).toBe('openmeteo:ecmwf_ifs');
    expect(s.defaultForecastMode).toBe('wind');
    expect(s.dailySummaryTime).toBe('07:30');
    expect(s.lastActiveLocationId).toHaveLength(100);
    expect(Object.keys(s).sort()).toEqual(SETTINGS_KEYS);
  });
});

describe('secrets helpers', () => {
  it('keeps only allowlisted non-empty strings ≤ 250 chars', () => {
    const s = sanitizeSecrets({ openWeatherApiKey: ' abc ', weatherApiKey: '', evilKey: 'x', tomorrowApiKey: 'k'.repeat(300), updatedAt: 5 });
    expect(s).toEqual({ openWeatherApiKey: 'abc', tomorrowApiKey: 'k'.repeat(250) });
  });

  it('personal keys win over shared per key', () => {
    expect(mergeSecrets({ openWeatherApiKey: 'shared', weatherApiKey: 'w' }, { openWeatherApiKey: 'mine' })).toEqual({
      openWeatherApiKey: 'mine',
      weatherApiKey: 'w',
    });
  });
});

describe('local preview persistence', () => {
  it('saves, reorders and deletes locations under weather_locations_v1', async () => {
    const seen: SavedLocation[][] = [];
    const unsub = subscribeLocations('local-preview', (list) => seen.push(list));
    const a = buildLocationFromGeo(izmir, 0);
    const b = buildLocationFromGeo({ ...izmir, id: 2, name: 'Istanbul', lat: 41.01, lon: 28.95 }, 1);
    await saveLocation('local-preview', a);
    await saveLocation('local-preview', b);
    expect(readLocalLocations().map((l) => l.name)).toEqual(['Izmir', 'Istanbul']);
    expect(memory.getItem(LOCAL_LOCATIONS_KEY)).toContain('Istanbul');

    await reorderLocations('local-preview', [b, a]);
    expect(readLocalLocations().map((l) => [l.name, l.order])).toEqual([
      ['Istanbul', 0],
      ['Izmir', 1],
    ]);

    await deleteLocation('local-preview', a.id);
    expect(readLocalLocations().map((l) => l.name)).toEqual(['Istanbul']);
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen[seen.length - 1].map((l) => l.name)).toEqual(['Istanbul']);
    unsub();
  });

  it('persists settings under weather_settings_v1 and notifies subscribers', async () => {
    const seen: Array<[UserSettings, boolean]> = [];
    const unsub = subscribeSettings('local-preview', (s, exists) => seen.push([s, exists]));
    expect(seen[0][1]).toBe(false);
    await saveSettings('local-preview', { ...DEFAULT_SETTINGS, units: { ...DEFAULT_SETTINGS.units, temperature: 'F' } });
    expect(JSON.parse(memory.getItem(LOCAL_SETTINGS_KEY) as string).units.temperature).toBe('F');
    expect(seen[seen.length - 1][0].units.temperature).toBe('F');
    expect(seen[seen.length - 1][1]).toBe(true);
    unsub();
  });

  it('saves and removes secrets under weather_secrets_v1', async () => {
    await saveSecrets('local-preview', false, { openWeatherApiKey: 'abc', weatherApiKey: 'def' });
    expect(readLocalSecrets()).toEqual({ openWeatherApiKey: 'abc', weatherApiKey: 'def' });
    await saveSecrets('local-preview', false, { openWeatherApiKey: '' });
    expect(readLocalSecrets()).toEqual({ weatherApiKey: 'def' });
    expect(memory.getItem(LOCAL_SECRETS_KEY)).not.toContain('abc');
  });

  it('syncs other tabs via the storage event (locations, settings, clear)', () => {
    const lists: string[][] = [];
    const units: string[] = [];
    const unsubL = subscribeLocations('local-preview', (l) => lists.push(l.map((x) => x.name)));
    const unsubS = subscribeSettings('local-preview', (s) => units.push(s.units.temperature));
    expect(lists).toEqual([[]]);

    // Another tab writes straight to localStorage; this tab only sees the storage event.
    memory.setItem(LOCAL_LOCATIONS_KEY, JSON.stringify([buildLocationFromGeo(izmir, 0)]));
    dispatchWindow('storage', { key: LOCAL_LOCATIONS_KEY, storageArea: memory });
    expect(lists[lists.length - 1]).toEqual(['Izmir']);
    const settingsCalls = units.length;

    memory.setItem(LOCAL_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, units: { ...DEFAULT_SETTINGS.units, temperature: 'F' } }));
    dispatchWindow('storage', { key: LOCAL_SETTINGS_KEY, storageArea: memory });
    expect(units[units.length - 1]).toBe('F');
    expect(lists.length).toBe(2); // unrelated key doesn't re-emit locations

    // Unrelated keys (forecast cache) are ignored; clear() (key null) re-emits everything.
    dispatchWindow('storage', { key: 'weather_forecast_cache', storageArea: memory });
    expect(units.length).toBe(settingsCalls + 1);
    memory.clear();
    dispatchWindow('storage', { key: null, storageArea: memory });
    expect(lists[lists.length - 1]).toEqual([]);
    expect(units[units.length - 1]).toBe('C');

    unsubL();
    unsubS();
    dispatchWindow('storage', { key: null, storageArea: memory });
    expect(lists.length).toBe(3);
  });
});

describe('firestoreRetryDelayMs', () => {
  it('backs off 2 s → 5 s → 15 s and caps at 30 s', () => {
    expect([0, 1, 2, 3, 10].map(firestoreRetryDelayMs)).toEqual([2000, 5000, 15000, 30000, 30000]);
  });
});
