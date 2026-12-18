import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useForecasts } from '../hooks/useForecasts';
import { useUserLocation } from '../hooks/useUserLocation';
import { useIsTablet, useIsWide } from '../hooks/useMediaQuery';
import { usePwaUpdate, type VersionStatus } from '../hooks/usePwaUpdate';
import { useBackHandler } from '../utils/backNavigation';
import { isFirebaseConfigured } from '../lib/firebase';
import * as storage from '../services/storage';
import {
  MY_LOCATION_ID,
  type AppLocation,
  type ForecastEntry,
  type ForecastMode,
  type GeoResult,
  type ProviderSecrets,
  type SavedLocation,
  type SheetState,
  type UserSettings,
  type WeatherProviderId,
} from '../types';

export type MapLayer = 'precipitation' | 'wind';
export type GeoStatus = 'idle' | 'prompt' | 'granted' | 'denied' | 'unavailable';

export interface ToastState {
  id: number;
  message: string;
  action?: { label: string; onClick: () => void };
}

export interface PwaControls {
  updateAvailable: boolean;
  updating: boolean;
  appVersion: string;
  buildId: string;
  buildLabel: string;
  versionLabel: string;
  versionStatus: VersionStatus;
  latestVersionLabel: string | null;
  checkForUpdate(): Promise<void>;
  applyUpdate(): void;
  forceRefresh(): void;
  reload(): void;
  /** Extra: true while a manual check is in flight. */
  checking: boolean;
  /** Extra: human-readable result of the last manual check. */
  checkStatus: string | null;
}

export interface AppContextValue {
  // auth
  isCloudMode: boolean;
  userEmail: string | null;
  userPhotoUrl: string | null;
  isAdmin: boolean;
  signOut(): Promise<void>;
  // data
  locations: AppLocation[];
  savedLocations: SavedLocation[];
  settings: UserSettings;
  updateSettings(patch: Partial<UserSettings>): void;
  secrets: ProviderSecrets;
  saveSecrets(patch: Partial<ProviderSecrets>): Promise<void>;
  forecasts: Record<string, ForecastEntry>;
  ensureForecast(locationId: string, detail: 'summary' | 'full'): void;
  refresh(locationId?: string): Promise<void>;
  clearWeatherCache(): void;
  nowMs: number;
  geo: { status: GeoStatus; request(): void };
  // navigation / UI
  view: 'detail' | 'list';
  setView(v: 'detail' | 'list'): void;
  activeLocationId: string;
  setActiveLocationId(id: string): void;
  forecastMode: ForecastMode;
  setForecastMode(m: ForecastMode): void;
  editMode: boolean;
  setEditMode(b: boolean): void;
  sheet: SheetState;
  openSheet(s: Exclude<SheetState, null>): void;
  closeSheet(): void;
  map: { layer: MapLayer; locationId: string } | null;
  openMap(layer: MapLayer, locationId?: string): void;
  closeMap(): void;
  // mutations
  addLocation(geo: GeoResult): Promise<SavedLocation>;
  removeLocation(id: string): void;
  reorderLocations(orderedSavedIds: string[]): void;
  setProviderOverride(locationId: string, provider: WeatherProviderId | null): void;
  showToast(message: string, action?: { label: string; onClick: () => void }): void;
  // layout
  isTablet: boolean;
  isWide: boolean;
  sidebarOpen: boolean;
  setSidebarOpen(b: boolean): void;
  // pwa
  pwa: PwaControls;
  // extras (foundation-internal, used by Toast.tsx)
  toast: ToastState | null;
  dismissToast(): void;
}

const AppContext = createContext<AppContextValue | null>(null);

const SETTINGS_SAVE_DEBOUNCE_MS = 700;
const TOAST_MS = 5000;
/** Device-local provider override for the GPS location (it has no Firestore doc). */
const MY_LOCATION_PROVIDER_KEY = 'weather_mylocation_provider_v1';

function readMyLocationProvider(): WeatherProviderId | null {
  try {
    const v = window.localStorage.getItem(MY_LOCATION_PROVIDER_KEY);
    return storage.isValidProviderId(v) ? v : null;
  } catch {
    return null;
  }
}

function toAppLocation(l: SavedLocation): AppLocation {
  return {
    id: l.id,
    name: l.name,
    admin1: l.admin1,
    country: l.country,
    countryCode: l.countryCode,
    lat: l.lat,
    lon: l.lon,
    timezone: l.timezone,
    isMyLocation: false,
    providerOverride: l.providerOverride,
  };
}

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"]'));
}

/** Provides all app state. Render only once auth has resolved to a usable uid. */
export function AppProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const uid = auth.uid ?? 'local-preview';
  const isCloudMode = auth.isCloudMode;
  const isTablet = useIsTablet();
  const isWide = useIsWide();
  const pwaState = usePwaUpdate();

  // ---------------------------------------------------------------- persisted data
  // Cloud mode hydrates synchronously from the per-uid localStorage mirror so the first paint
  // never waits for the lazily-loaded Firestore SDK; local preview reads weather_*_v1 directly.
  const [initial] = useState(() => {
    if (!isFirebaseConfigured) {
      return { locations: storage.readLocalLocations(), settings: storage.readLocalSettings(), cached: true };
    }
    const m = storage.readCloudMirror(uid);
    return {
      locations: m.locations ?? [],
      settings: m.settings ?? storage.DEFAULT_SETTINGS,
      cached: m.locations !== null && m.settings !== null,
    };
  });
  const [savedLocations, setSavedLocations] = useState<SavedLocation[]>(initial.locations);
  const [locationsLoaded, setLocationsLoaded] = useState(initial.cached);
  const [settings, setSettings] = useState<UserSettings>(initial.settings);
  const [settingsLoaded, setSettingsLoaded] = useState(initial.cached);
  const [secrets, setSecrets] = useState<ProviderSecrets>(() =>
    isFirebaseConfigured ? {} : storage.readLocalSecrets(),
  );
  const [myLocationProvider, setMyLocationProvider] = useState<WeatherProviderId | null>(
    readMyLocationProvider,
  );

  const savedRef = useRef(savedLocations);
  savedRef.current = savedLocations;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const pendingSettingsTimer = useRef<number | null>(null);

  useEffect(() => {
    const unsub = storage.subscribeLocations(
      uid,
      (list) => {
        setSavedLocations(list);
        setLocationsLoaded(true);
      },
      () => setLocationsLoaded(true),
    );
    return unsub;
  }, [uid]);

  useEffect(() => {
    const unsub = storage.subscribeSettings(
      uid,
      (next) => {
        // Ignore echoes while an optimistic local edit is waiting to be written.
        if (pendingSettingsTimer.current === null) setSettings(next);
        setSettingsLoaded(true);
      },
      () => setSettingsLoaded(true),
    );
    return unsub;
  }, [uid]);

  useEffect(() => storage.subscribeSecrets(uid, setSecrets), [uid]);

  const flushSettings = useCallback(() => {
    if (pendingSettingsTimer.current !== null) {
      window.clearTimeout(pendingSettingsTimer.current);
      pendingSettingsTimer.current = null;
    }
    storage.saveSettings(uid, settingsRef.current).catch(() => {
      /* offline writes are queued by Firestore; ignore */
    });
  }, [uid]);

  const updateSettings = useCallback(
    (patch: Partial<UserSettings>) => {
      const next = storage.sanitizeSettings({ ...settingsRef.current, ...patch });
      settingsRef.current = next;
      setSettings(next);
      if (pendingSettingsTimer.current !== null) window.clearTimeout(pendingSettingsTimer.current);
      pendingSettingsTimer.current = window.setTimeout(() => {
        pendingSettingsTimer.current = null;
        storage.saveSettings(uid, settingsRef.current).catch(() => {});
      }, SETTINGS_SAVE_DEBOUNCE_MS);
    },
    [uid],
  );

  // Flush pending settings when the page is hidden (app switch / close). `pagehide` covers iOS
  // standalone apps that are swiped away without a final visibilitychange.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && pendingSettingsTimer.current !== null) {
        flushSettings();
      }
    };
    const onPageHide = () => {
      if (pendingSettingsTimer.current !== null) flushSettings();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushSettings]);

  // Unmount (account switch / signed out elsewhere): drop the timer so it never writes for a
  // user that is no longer signed in (explicit sign-out flushes first, see signOut below).
  useEffect(
    () => () => {
      if (pendingSettingsTimer.current !== null) window.clearTimeout(pendingSettingsTimer.current);
      pendingSettingsTimer.current = null;
    },
    [],
  );

  // ---------------------------------------------------------------- geolocation
  const userLoc = useUserLocation(settings.useMyLocation);

  const locations = useMemo<AppLocation[]>(() => {
    const list: AppLocation[] = [];
    if (settings.useMyLocation && userLoc.place) {
      list.push({
        ...userLoc.place,
        id: MY_LOCATION_ID,
        isMyLocation: true,
        providerOverride: myLocationProvider,
      });
    }
    for (const l of savedLocations) list.push(toAppLocation(l));
    return list;
  }, [settings.useMyLocation, userLoc.place, savedLocations, myLocationProvider]);

  // ---------------------------------------------------------------- navigation state
  const [rawActiveId, setRawActiveId] = useState<string>('');
  const activeLocationId = useMemo(() => {
    const wanted = rawActiveId || settings.lastActiveLocationId;
    if (locations.some((l) => l.id === wanted)) return wanted;
    return locations[0]?.id ?? '';
  }, [rawActiveId, settings.lastActiveLocationId, locations]);

  const setActiveLocationId = useCallback(
    (id: string) => {
      setRawActiveId(id);
      if (settingsRef.current.lastActiveLocationId !== id) {
        updateSettings({ lastActiveLocationId: id });
      }
    },
    [updateSettings],
  );

  const [forecastMode, setForecastModeState] = useState<ForecastMode>(settings.defaultForecastMode);
  const modeInitRef = useRef(false);
  useEffect(() => {
    if (settingsLoaded && !modeInitRef.current) {
      modeInitRef.current = true;
      setForecastModeState(settingsRef.current.defaultForecastMode);
    }
  }, [settingsLoaded]);
  const setForecastMode = useCallback(
    (m: ForecastMode) => {
      setForecastModeState(m);
      if (settingsRef.current.defaultForecastMode !== m) updateSettings({ defaultForecastMode: m });
    },
    [updateSettings],
  );

  const [view, setView] = useState<'detail' | 'list'>('detail');
  const [editMode, setEditMode] = useState(false);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [map, setMap] = useState<{ layer: MapLayer; locationId: string } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const ready = locationsLoaded && settingsLoaded;

  // Initial routing (SPEC §5.0): open Detail when there is anything to show, else List.
  // First launch with geolocation already granted: wait (≤5 s) for the first fix instead of
  // routing to the empty List while the position is still resolving.
  const routedRef = useRef(false);
  const [routeTimedOut, setRouteTimedOut] = useState(false);
  useEffect(() => {
    if (!ready || routedRef.current) return;
    const t = window.setTimeout(() => setRouteTimedOut(true), 5000);
    return () => window.clearTimeout(t);
  }, [ready]);
  useEffect(() => {
    if (!ready || routedRef.current) return;
    const hasSaved = savedRef.current.length > 0;
    const wantsMyLoc = settingsRef.current.useMyLocation;
    const waitingForFix =
      !hasSaved && wantsMyLoc && !userLoc.place && (userLoc.status === 'idle' || userLoc.status === 'granted');
    if (waitingForFix && !routeTimedOut) return;
    routedRef.current = true;
    const myLocPossible = wantsMyLoc && userLoc.status !== 'denied' && userLoc.status !== 'unavailable';
    setView(hasSaved || (myLocPossible && userLoc.place) ? 'detail' : 'list');
  }, [ready, userLoc.status, userLoc.place, routeTimedOut]);

  // A first fix that arrives after routing to an empty List (slow GPS, permission granted from
  // the List) opens My Location's detail once — only on the null → place transition.
  const prevPlaceRef = useRef(userLoc.place);
  useEffect(() => {
    const prev = prevPlaceRef.current;
    prevPlaceRef.current = userLoc.place;
    if (!routedRef.current || prev || !userLoc.place) return;
    if (savedRef.current.length === 0 && settingsRef.current.useMyLocation) setView('detail');
  }, [userLoc.place]);

  // If everything gets removed, fall back to the List view.
  useEffect(() => {
    if (ready && routedRef.current && locations.length === 0 && view === 'detail') setView('list');
  }, [ready, locations.length, view]);

  // Leaving the list ends edit mode.
  useEffect(() => {
    if (view !== 'list' && !isWide) setEditMode(false);
  }, [view, isWide]);

  const openSheet = useCallback((s: Exclude<SheetState, null>) => setSheet(s), []);
  const closeSheet = useCallback(() => setSheet(null), []);
  const openMap = useCallback(
    (layer: MapLayer, locationId?: string) =>
      setMap({ layer, locationId: locationId || activeLocationId }),
    [activeLocationId],
  );
  const closeMap = useCallback(() => setMap(null), []);

  // Android back: list view (10), sheets (30), fullscreen map (40). Sheets & map are registered
  // eagerly here (not inside their lazy chunks) so Back while a chunk is still downloading closes
  // the pending overlay instead of popping the view underneath.
  useBackHandler(!isWide && view === 'list' && locations.length > 0, () => setView('detail'), 10);
  useBackHandler(sheet !== null, closeSheet, 30);
  useBackHandler(map !== null, closeMap, 40);

  // ---------------------------------------------------------------- toast
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);
  const dismissToast = useCallback(() => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
    setToast(null);
  }, []);
  const showToast = useCallback(
    (message: string, action?: { label: string; onClick: () => void }) => {
      const id = Date.now() + Math.random();
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      setToast({ id, message, action });
      toastTimer.current = window.setTimeout(() => {
        toastTimer.current = null;
        setToast((cur) => (cur?.id === id ? null : cur));
      }, TOAST_MS);
    },
    [],
  );

  // ---------------------------------------------------------------- forecasts
  const fc = useForecasts({ locations, settings, secrets, activeLocationId });

  // ---------------------------------------------------------------- mutations
  const addLocation = useCallback(
    async (geo: GeoResult): Promise<SavedLocation> => {
      const current = savedRef.current;
      const id = storage.locationIdFor(geo.lat, geo.lon);
      const existing = current.find((l) => l.id === id);
      if (existing) return existing;
      const order = current.reduce((m, l) => Math.max(m, l.order + 1), 0);
      const loc = storage.buildLocationFromGeo(geo, Math.min(order, storage.MAX_LOCATIONS));
      // Optimistic so rapid sequential adds (starter cities) get distinct orders.
      const next = storage.sortLocations([...current, loc]);
      savedRef.current = next;
      setSavedLocations(next);
      try {
        await storage.saveLocation(uid, loc);
      } catch (err) {
        showToast(`Couldn't save ${loc.name}`);
        throw err;
      }
      return loc;
    },
    [uid, showToast],
  );

  const removeLocation = useCallback(
    (id: string) => {
      if (id === MY_LOCATION_ID) {
        updateSettings({ useMyLocation: false });
        showToast('My Location hidden', {
          label: 'Undo',
          onClick: () => updateSettings({ useMyLocation: true }),
        });
        return;
      }
      const loc = savedRef.current.find((l) => l.id === id);
      if (!loc) return;
      const next = savedRef.current.filter((l) => l.id !== id);
      savedRef.current = next;
      setSavedLocations(next);
      storage.deleteLocation(uid, id).catch(() => showToast(`Couldn't remove ${loc.name}`));
      showToast(`Removed ${loc.name}`, {
        label: 'Undo',
        onClick: () => {
          // Optimistic restore (the snapshot / local listener confirms it).
          if (!savedRef.current.some((l) => l.id === loc.id)) {
            const restored = storage.sortLocations([...savedRef.current, loc]);
            savedRef.current = restored;
            setSavedLocations(restored);
          }
          storage.saveLocation(uid, loc).catch(() => showToast(`Couldn't restore ${loc.name}`));
        },
      });
    },
    [uid, showToast, updateSettings],
  );

  const reorderLocations = useCallback(
    (orderedSavedIds: string[]) => {
      const byId = new Map(savedRef.current.map((l) => [l.id, l]));
      const ordered: SavedLocation[] = [];
      for (const id of orderedSavedIds) {
        const l = byId.get(id);
        if (l) {
          ordered.push(l);
          byId.delete(id);
        }
      }
      // Append anything not mentioned (keeps data safe if a caller passes a partial list).
      for (const l of storage.sortLocations([...byId.values()])) ordered.push(l);
      const normalized = ordered.map((l, idx) => ({ ...l, order: idx }));
      savedRef.current = normalized;
      setSavedLocations(normalized);
      storage.reorderLocations(uid, normalized).catch(() => showToast("Couldn't save new order"));
    },
    [uid, showToast],
  );

  const setProviderOverride = useCallback(
    (locationId: string, provider: WeatherProviderId | null) => {
      if (locationId === MY_LOCATION_ID) {
        setMyLocationProvider(provider);
        try {
          if (provider) window.localStorage.setItem(MY_LOCATION_PROVIDER_KEY, provider);
          else window.localStorage.removeItem(MY_LOCATION_PROVIDER_KEY);
        } catch {
          /* ignore */
        }
        return;
      }
      const loc = savedRef.current.find((l) => l.id === locationId);
      if (!loc) return;
      const updated = { ...loc, providerOverride: provider };
      const next = savedRef.current.map((l) => (l.id === locationId ? updated : l));
      savedRef.current = next;
      setSavedLocations(next);
      storage.saveLocation(uid, updated).catch(() => showToast("Couldn't save data source"));
    },
    [uid, showToast],
  );

  const signOutUser = auth.signOutUser;
  const signOut = useCallback(async () => {
    // Persist a just-made settings change before the session (and Firestore) is torn down;
    // don't hang sign-out on an offline write.
    if (pendingSettingsTimer.current !== null) {
      window.clearTimeout(pendingSettingsTimer.current);
      pendingSettingsTimer.current = null;
      await Promise.race([
        storage.saveSettings(uid, settingsRef.current).catch(() => {}),
        new Promise<void>((r) => window.setTimeout(r, 1500)),
      ]);
    }
    // AuthProvider wipes the cloud mirror, forecast cache and Firestore cache after signOut.
    await signOutUser();
  }, [signOutUser, uid]);

  const saveSecrets = useCallback(
    (patch: Partial<ProviderSecrets>) => storage.saveSecrets(uid, auth.isAdmin, patch),
    [uid, auth.isAdmin],
  );

  // ---------------------------------------------------------------- keyboard city switching
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet || map || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (!isWide && view !== 'detail') return;
      const prev = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
      const next = e.key === 'ArrowDown' || e.key === 'ArrowRight';
      if (!prev && !next) return;
      // Horizontal keys scroll the hourly strip when it has focus.
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && (e.target as HTMLElement)?.closest?.('[data-no-pager="true"]')) return;
      const idx = locations.findIndex((l) => l.id === activeLocationId);
      if (idx < 0 || locations.length < 2) return;
      const target = locations[Math.max(0, Math.min(locations.length - 1, idx + (next ? 1 : -1)))];
      if (target && target.id !== activeLocationId) {
        e.preventDefault();
        setActiveLocationId(target.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet, map, isWide, view, locations, activeLocationId, setActiveLocationId]);

  // ---------------------------------------------------------------- value
  const pwa = useMemo<PwaControls>(
    () => ({
      updateAvailable: pwaState.updateAvailable,
      updating: pwaState.updating,
      appVersion: pwaState.appVersion,
      buildId: pwaState.buildId,
      buildLabel: pwaState.buildLabel,
      versionLabel: pwaState.versionLabel,
      versionStatus: pwaState.versionStatus,
      latestVersionLabel: pwaState.latestVersionLabel,
      checkForUpdate: pwaState.checkForUpdate,
      applyUpdate: () => {
        void pwaState.applyUpdate();
      },
      forceRefresh: () => {
        void pwaState.forceRefresh();
      },
      reload: pwaState.reloadApp,
      checking: pwaState.checking,
      checkStatus: pwaState.checkStatus,
    }),
    [pwaState],
  );

  const geo = useMemo(
    () => ({ status: userLoc.status as GeoStatus, request: userLoc.request }),
    [userLoc.status, userLoc.request],
  );

  const value: AppContextValue = {
    isCloudMode,
    userEmail: auth.email,
    userPhotoUrl: auth.photoURL,
    isAdmin: auth.isAdmin,
    signOut,
    locations,
    savedLocations,
    settings,
    updateSettings,
    secrets,
    saveSecrets,
    forecasts: fc.forecasts,
    ensureForecast: fc.ensureForecast,
    refresh: fc.refresh,
    clearWeatherCache: fc.clearCache,
    nowMs: fc.nowMs,
    geo,
    view,
    setView,
    activeLocationId,
    setActiveLocationId,
    forecastMode,
    setForecastMode,
    editMode,
    setEditMode,
    sheet,
    openSheet,
    closeSheet,
    map,
    openMap,
    closeMap,
    addLocation,
    removeLocation,
    reorderLocations,
    setProviderOverride,
    showToast,
    isTablet,
    isWide,
    sidebarOpen,
    setSidebarOpen,
    pwa,
    toast,
    dismissToast,
  };

  if (!ready) {
    // Firestore's persistent cache usually resolves within a frame; keep the sky color meanwhile.
    return <div className="fixed inset-0" aria-busy="true" />;
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
