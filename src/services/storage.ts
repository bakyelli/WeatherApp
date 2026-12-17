import { isFirebaseConfigured, loadFirestore, type FirestoreHandle } from '../lib/firebase';
import type {
  ForecastMode,
  GeoResult,
  ProviderSecrets,
  SavedLocation,
  UnitPreferences,
  UserSettings,
  WeatherProviderId,
} from '../types';

/*
 * Firestore layout (SPEC §10.3) — payloads mirror firestore.rules field sets exactly:
 *   /users/{uid}/locations/{locationId}  15 keys (SavedLocation)
 *   /users/{uid}/profile/settings         8 keys (UserSettings)
 *   /users/{uid}/private/secrets          ProviderSecrets keys + updatedAt
 *   /appConfig/secrets                    ProviderSecrets keys + updatedAt (admin write, allowlisted get)
 * Local preview mode (no VITE_FIREBASE_API_KEY) transparently uses localStorage instead.
 */

export const LOCAL_LOCATIONS_KEY = 'weather_locations_v1';
export const LOCAL_SETTINGS_KEY = 'weather_settings_v1';
export const LOCAL_SECRETS_KEY = 'weather_secrets_v1';

export const MAX_LOCATIONS = 100;

export const PROVIDER_IDS: readonly WeatherProviderId[] = [
  'openmeteo:ecmwf_ifs',
  'openmeteo:hybrid_tr_eu',
  'openmeteo:best_match',
  'openmeteo:icon_seamless',
  'openmeteo:meteoswiss',
  'openmeteo:gfs_seamless',
  'openmeteo:ukmo_seamless',
  'openmeteo:ecmwf_aifs',
  'google_weather',
  'owm_onecall',
  'pirate_weather',
  'tomorrow_io',
  'weatherapi',
  'mgm_turkey',
  'met_norway',
  'apple_weatherkit',
];
const PROVIDER_SET = new Set<string>(PROVIDER_IDS);

export const SECRET_KEYS: readonly (keyof ProviderSecrets)[] = [
  'googleMapsApiKey',
  'googleWeatherApiKey',
  'openWeatherApiKey',
  'pirateWeatherApiKey',
  'tomorrowApiKey',
  'weatherApiKey',
  'mapTilerApiKey',
];

export const DEFAULT_UNITS: UnitPreferences = {
  temperature: 'C',
  wind: 'kmh',
  precipitation: 'mm',
  pressure: 'hPa',
  distance: 'km',
  timeFormat: '24h',
};

export const DEFAULT_SETTINGS: UserSettings = {
  units: DEFAULT_UNITS,
  defaultProvider: 'openmeteo:ecmwf_ifs',
  useMyLocation: true,
  defaultForecastMode: 'conditions',
  lastActiveLocationId: 'my-location',
  notificationsEnabled: true,
  dailySummaryTime: '07:30',
  updatedAt: 0,
};

const TEMP = ['C', 'F'] as const;
const WIND = ['kmh', 'mph', 'ms', 'kt', 'bft'] as const;
const PRECIP = ['mm', 'in'] as const;
const PRESSURE = ['hPa', 'mbar', 'inHg', 'mmHg'] as const;
const DISTANCE = ['km', 'mi'] as const;
const TIME_FORMAT = ['24h', '12h', 'auto'] as const;
const MODES = ['conditions', 'precipitation', 'wind'] as const;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function epoch(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function isValidProviderId(value: unknown): value is WeatherProviderId {
  return typeof value === 'string' && PROVIDER_SET.has(value);
}

/** Deterministic location doc ID from coordinates (dedupes repeated adds of the same place). */
export function locationIdFor(lat: number, lon: number): string {
  return `loc_${lat.toFixed(2)}_${lon.toFixed(2)}`;
}

/** Coerces any input into the exact 15-key SavedLocation shape accepted by firestore.rules. */
export function sanitizeLocation(input: Partial<SavedLocation> & { id: string }): SavedLocation {
  const now = Date.now();
  const createdAt = epoch(input.createdAt, now);
  return {
    id: str(input.id, 80) || locationIdFor(num(input.lat, -90, 90, 0), num(input.lon, -180, 180, 0)),
    name: str(input.name, 120) || 'Unknown',
    admin1: str(input.admin1, 120),
    country: str(input.country, 120),
    countryCode: str(input.countryCode, 4).toUpperCase(),
    lat: num(input.lat, -90, 90, 0),
    lon: num(input.lon, -180, 180, 0),
    timezone: str(input.timezone, 80) || 'UTC',
    featureCode: str(input.featureCode, 20),
    order: Math.round(num(input.order, 0, MAX_LOCATIONS, 0)),
    providerOverride: isValidProviderId(input.providerOverride) ? input.providerOverride : null,
    notifyAlerts: input.notifyAlerts === undefined ? true : Boolean(input.notifyAlerts),
    notifyRain: Boolean(input.notifyRain),
    createdAt,
    updatedAt: epoch(input.updatedAt, now),
  };
}

/** Coerces any input into the exact 8-key UserSettings shape (with 6-key units map). */
export function sanitizeSettings(input: Partial<UserSettings> | null | undefined): UserSettings {
  const src = input ?? {};
  const u = (src.units ?? {}) as Partial<UnitPreferences>;
  const time = typeof src.dailySummaryTime === 'string' && TIME_RE.test(src.dailySummaryTime)
    ? src.dailySummaryTime
    : DEFAULT_SETTINGS.dailySummaryTime;
  return {
    units: {
      temperature: pick(u.temperature, TEMP, DEFAULT_UNITS.temperature),
      wind: pick(u.wind, WIND, DEFAULT_UNITS.wind),
      precipitation: pick(u.precipitation, PRECIP, DEFAULT_UNITS.precipitation),
      pressure: pick(u.pressure, PRESSURE, DEFAULT_UNITS.pressure),
      distance: pick(u.distance, DISTANCE, DEFAULT_UNITS.distance),
      timeFormat: pick(u.timeFormat, TIME_FORMAT, DEFAULT_UNITS.timeFormat),
    },
    defaultProvider: isValidProviderId(src.defaultProvider)
      ? src.defaultProvider
      : DEFAULT_SETTINGS.defaultProvider,
    useMyLocation:
      typeof src.useMyLocation === 'boolean' ? src.useMyLocation : DEFAULT_SETTINGS.useMyLocation,
    defaultForecastMode: pick<ForecastMode>(
      src.defaultForecastMode,
      MODES,
      DEFAULT_SETTINGS.defaultForecastMode,
    ),
    lastActiveLocationId:
      typeof src.lastActiveLocationId === 'string'
        ? src.lastActiveLocationId.slice(0, 100)
        : DEFAULT_SETTINGS.lastActiveLocationId,
    notificationsEnabled:
      typeof src.notificationsEnabled === 'boolean'
        ? src.notificationsEnabled
        : DEFAULT_SETTINGS.notificationsEnabled,
    dailySummaryTime: time,
    updatedAt: epoch(src.updatedAt, 0),
  };
}

/** Keeps only allowlisted, non-empty secret strings (max 250 chars). */
export function sanitizeSecrets(input: unknown): ProviderSecrets {
  const out: ProviderSecrets = {};
  if (!input || typeof input !== 'object') return out;
  const src = input as Record<string, unknown>;
  for (const key of SECRET_KEYS) {
    const v = str(src[key], 250);
    if (v) out[key] = v;
  }
  return out;
}

/** Personal keys win over shared /appConfig/secrets keys (per-key). */
export function mergeSecrets(shared: ProviderSecrets, personal: ProviderSecrets): ProviderSecrets {
  const out: ProviderSecrets = {};
  for (const key of SECRET_KEYS) {
    const v = personal[key] || shared[key];
    if (v) out[key] = v;
  }
  return out;
}

export function buildLocationFromGeo(geo: GeoResult, order: number): SavedLocation {
  const now = Date.now();
  return sanitizeLocation({
    id: locationIdFor(geo.lat, geo.lon),
    name: geo.name,
    admin1: geo.admin1,
    country: geo.country,
    countryCode: geo.countryCode,
    lat: geo.lat,
    lon: geo.lon,
    timezone: geo.timezone,
    featureCode: geo.featureCode,
    order,
    providerOverride: null,
    notifyAlerts: true,
    notifyRain: false,
    createdAt: now,
    updatedAt: now,
  });
}

export function sortLocations(list: SavedLocation[]): SavedLocation[] {
  return [...list].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

// ---------------------------------------------------------------------------
// localStorage fallback (local preview mode)
// ---------------------------------------------------------------------------

type Listener = () => void;
const localListeners = {
  locations: new Set<Listener>(),
  settings: new Set<Listener>(),
  secrets: new Set<Listener>(),
};

/*
 * Multi-tab sync for local preview mode: the `storage` event fires in every OTHER tab of this
 * origin when a key changes, so a city added in one tab shows up in the others (cloud mode gets
 * this from Firestore's multi-tab manager). `key === null` means localStorage.clear().
 */
let storageEventsBound = false;
export function handleStorageEvent(key: string | null): void {
  if (key === null || key === LOCAL_LOCATIONS_KEY) localListeners.locations.forEach((fn) => fn());
  if (key === null || key === LOCAL_SETTINGS_KEY) localListeners.settings.forEach((fn) => fn());
  if (key === null || key === LOCAL_SECRETS_KEY) localListeners.secrets.forEach((fn) => fn());
}
function bindStorageEvents(): void {
  if (storageEventsBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  storageEventsBound = true;
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.storageArea && e.storageArea !== window.localStorage) return;
    handleStorageEvent(e.key);
  });
}

function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown, listeners: Set<Listener>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota / privacy-mode errors
  }
  listeners.forEach((fn) => fn());
}

export function readLocalLocations(): SavedLocation[] {
  const parsed = readJson(LOCAL_LOCATIONS_KEY);
  if (!Array.isArray(parsed)) return [];
  return sortLocations(
    parsed
      .filter((x): x is SavedLocation => Boolean(x && typeof x === 'object' && typeof x.id === 'string'))
      .map((x) => sanitizeLocation(x)),
  );
}

function writeLocalLocations(list: SavedLocation[]): void {
  writeJson(LOCAL_LOCATIONS_KEY, sortLocations(list), localListeners.locations);
}

export function readLocalSettings(): UserSettings {
  return sanitizeSettings(readJson(LOCAL_SETTINGS_KEY) as Partial<UserSettings> | null);
}

export function readLocalSecrets(): ProviderSecrets {
  return sanitizeSecrets(readJson(LOCAL_SECRETS_KEY));
}

export type Unsubscribe = () => void;

const isLocal = () => !isFirebaseConfigured;

async function fsHandle(): Promise<FirestoreHandle> {
  const p = loadFirestore();
  if (!p) throw new Error('Firestore is not configured');
  return p;
}

/** Delay before retry n (0-based) of a failed Firestore SDK load: 2 s, 5 s, 15 s, 30 s, 30 s… */
export function firestoreRetryDelayMs(attempt: number): number {
  return [2000, 5000, 15000][attempt] ?? 30000;
}

/**
 * Subscribes once the lazily-loaded Firestore SDK is ready; the returned unsubscribe works
 * synchronously even if called before the SDK has finished loading. If the SDK chunk fails to
 * load (offline first launch, flaky network) `onError` is reported once (so the UI stops waiting)
 * and the load is retried with backoff and immediately when the browser comes back online.
 */
function lazySubscribe(start: (h: FirestoreHandle) => Unsubscribe, onError?: (err: Error) => void): Unsubscribe {
  let cancelled = false;
  let unsub: Unsubscribe | null = null;
  let attempt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let reported = false;

  const onOnline = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    tryStart();
  };
  const stopRetrying = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
  };

  function tryStart(): void {
    if (cancelled) return;
    fsHandle()
      .then((h) => {
        if (cancelled) return;
        stopRetrying();
        unsub = start(h);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (!reported) {
          reported = true;
          onError?.(err instanceof Error ? err : new Error(String(err)));
        }
        if (!isFirebaseConfigured) return;
        if (attempt === 0 && typeof window !== 'undefined') window.addEventListener('online', onOnline);
        retryTimer = setTimeout(tryStart, firestoreRetryDelayMs(attempt++));
      });
  }

  tryStart();
  return () => {
    cancelled = true;
    stopRetrying();
    unsub?.();
  };
}

const locationDoc = ({ fs, db }: FirestoreHandle, uid: string, id: string) =>
  fs.doc(db, 'users', uid, 'locations', id);
const settingsDoc = ({ fs, db }: FirestoreHandle, uid: string) => fs.doc(db, 'users', uid, 'profile', 'settings');
const personalSecretsDoc = ({ fs, db }: FirestoreHandle, uid: string) =>
  fs.doc(db, 'users', uid, 'private', 'secrets');
const sharedSecretsDoc = ({ fs, db }: FirestoreHandle) => fs.doc(db, 'appConfig', 'secrets');

// ---------------------------------------------------------------------------
// Cloud mirror: last-known locations + settings per uid in localStorage so the very first
// paint never waits on the Firestore SDK download / IndexedDB warm-up (SPEC §7.4/§7.5).
// ---------------------------------------------------------------------------

export const CLOUD_MIRROR_KEY = 'weather_cloud_mirror_v1';

interface CloudMirror {
  uid: string;
  locations?: SavedLocation[];
  settings?: UserSettings;
}

export function readCloudMirror(uid: string): { locations: SavedLocation[] | null; settings: UserSettings | null } {
  const m = readJson(CLOUD_MIRROR_KEY) as CloudMirror | null;
  if (!m || m.uid !== uid) return { locations: null, settings: null };
  return {
    locations: Array.isArray(m.locations) ? sortLocations(m.locations.map((l) => sanitizeLocation(l))) : null,
    settings: m.settings ? sanitizeSettings(m.settings) : null,
  };
}

function writeCloudMirror(uid: string, patch: Omit<CloudMirror, 'uid'>): void {
  const prev = readJson(CLOUD_MIRROR_KEY) as CloudMirror | null;
  const base: CloudMirror = prev && prev.uid === uid ? prev : { uid };
  try {
    window.localStorage.setItem(CLOUD_MIRROR_KEY, JSON.stringify({ ...base, ...patch, uid }));
  } catch {
    // ignore quota errors
  }
}

export function clearCloudMirror(): void {
  try {
    window.localStorage.removeItem(CLOUD_MIRROR_KEY);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

export function subscribeLocations(
  uid: string,
  onData: (list: SavedLocation[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  if (isLocal()) {
    const emit = () => onData(readLocalLocations());
    emit();
    bindStorageEvents();
    localListeners.locations.add(emit);
    return () => {
      localListeners.locations.delete(emit);
    };
  }
  return lazySubscribe(
    ({ fs, db }) =>
      fs.onSnapshot(
        fs.collection(db, 'users', uid, 'locations'),
        (snap) => {
          const list = sortLocations(
            snap.docs.map((d) => sanitizeLocation({ ...(d.data() as SavedLocation), id: d.id })),
          );
          writeCloudMirror(uid, { locations: list });
          onData(list);
        },
        (err) => onError?.(err),
      ),
    onError,
  );
}

/** Writes a full location document (create, update, or Undo-restore). */
export async function saveLocation(uid: string, loc: SavedLocation): Promise<void> {
  const payload = sanitizeLocation({ ...loc, updatedAt: Date.now() });
  if (isLocal()) {
    const list = readLocalLocations().filter((l) => l.id !== payload.id);
    writeLocalLocations([...list, payload]);
    return;
  }
  const h = await fsHandle();
  await h.fs.setDoc(locationDoc(h, uid, payload.id), payload);
}

export async function deleteLocation(uid: string, id: string): Promise<void> {
  if (isLocal()) {
    writeLocalLocations(readLocalLocations().filter((l) => l.id !== id));
    return;
  }
  const h = await fsHandle();
  await h.fs.deleteDoc(locationDoc(h, uid, id));
}

/** Persists `order = index` for every location in the given order (batched). */
export async function reorderLocations(uid: string, ordered: SavedLocation[]): Promise<void> {
  const now = Date.now();
  const normalized = ordered.map((l, idx) =>
    sanitizeLocation({ ...l, order: Math.min(idx, MAX_LOCATIONS), updatedAt: now }),
  );
  if (isLocal()) {
    writeLocalLocations(normalized);
    return;
  }
  const h = await fsHandle();
  const batch = h.fs.writeBatch(h.db);
  for (const l of normalized) batch.set(locationDoc(h, uid, l.id), l);
  await batch.commit();
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function subscribeSettings(
  uid: string,
  onData: (settings: UserSettings, exists: boolean) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  if (isLocal()) {
    const emit = () => onData(readLocalSettings(), readJson(LOCAL_SETTINGS_KEY) !== null);
    emit();
    bindStorageEvents();
    localListeners.settings.add(emit);
    return () => {
      localListeners.settings.delete(emit);
    };
  }
  return lazySubscribe(
    (h) =>
      h.fs.onSnapshot(
        settingsDoc(h, uid),
        (snap) => {
          const settings = sanitizeSettings(snap.exists() ? (snap.data() as UserSettings) : null);
          writeCloudMirror(uid, { settings });
          onData(settings, snap.exists());
        },
        (err) => onError?.(err),
      ),
    onError,
  );
}

export async function saveSettings(uid: string, next: UserSettings): Promise<void> {
  const payload = sanitizeSettings({ ...next, updatedAt: Date.now() });
  if (isLocal()) {
    writeJson(LOCAL_SETTINGS_KEY, payload, localListeners.settings);
    return;
  }
  writeCloudMirror(uid, { settings: payload });
  const h = await fsHandle();
  await h.fs.setDoc(settingsDoc(h, uid), payload);
}

// ---------------------------------------------------------------------------
// Secrets (BYOK API keys) — never logged, never bundled, never mirrored to localStorage in cloud mode.
// ---------------------------------------------------------------------------

/**
 * Subscribes to the effective secrets: shared `/appConfig/secrets` merged with personal
 * `/users/{uid}/private/secrets` (personal keys win). Local preview reads localStorage.
 */
export function subscribeSecrets(uid: string, onData: (secrets: ProviderSecrets) => void): Unsubscribe {
  if (isLocal()) {
    const emit = () => onData(readLocalSecrets());
    emit();
    bindStorageEvents();
    localListeners.secrets.add(emit);
    return () => {
      localListeners.secrets.delete(emit);
    };
  }
  let shared: ProviderSecrets = {};
  let personal: ProviderSecrets = {};
  const emit = () => onData(mergeSecrets(shared, personal));
  return lazySubscribe((h) => {
    const unsubShared = h.fs.onSnapshot(
      sharedSecretsDoc(h),
      (snap) => {
        shared = snap.exists() ? sanitizeSecrets(snap.data()) : {};
        emit();
      },
      () => {
        shared = {};
        emit();
      },
    );
    const unsubPersonal = h.fs.onSnapshot(
      personalSecretsDoc(h, uid),
      (snap) => {
        personal = snap.exists() ? sanitizeSecrets(snap.data()) : {};
        emit();
      },
      () => {
        personal = {};
        emit();
      },
    );
    return () => {
      unsubShared();
      unsubPersonal();
    };
  });
}

/**
 * Saves a secrets patch. Empty strings remove the key.
 * Admin → `/appConfig/secrets` (shared); otherwise `/users/{uid}/private/secrets`.
 */
export async function saveSecrets(
  uid: string,
  isAdmin: boolean,
  patch: Partial<ProviderSecrets>,
): Promise<void> {
  if (isLocal()) {
    const current = readLocalSecrets() as Record<string, string>;
    for (const key of SECRET_KEYS) {
      if (!(key in patch)) continue;
      const v = str(patch[key], 250);
      if (v) current[key] = v;
      else delete current[key];
    }
    writeJson(LOCAL_SECRETS_KEY, sanitizeSecrets(current), localListeners.secrets);
    return;
  }
  const h = await fsHandle();
  const payload: Record<string, unknown> = { updatedAt: Date.now() };
  for (const key of SECRET_KEYS) {
    if (!(key in patch)) continue;
    const v = str(patch[key], 250);
    payload[key] = v ? v : h.fs.deleteField();
  }
  await h.fs.setDoc(isAdmin ? sharedSecretsDoc(h) : personalSecretsDoc(h, uid), payload, { merge: true });
}
