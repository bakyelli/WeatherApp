import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppLocation, ForecastEntry, GeoResult } from '../types';
import { useApp } from '../state/AppContext';
import { fetchForecast } from '../services/weather';
import { getSkyTheme } from '../utils/skyTheme';
import { rollForecastToNow } from '../utils/rollover';
import { CityDetail } from '../pages/DetailPage';
import { CLOSE_SEARCH_EVENT, findSavedMatch } from './searchUtils';

function previewLocation(geo: GeoResult): AppLocation {
  return {
    id: `preview:${geo.id}`,
    name: geo.name,
    admin1: geo.admin1,
    country: geo.country,
    countryCode: geo.countryCode,
    lat: geo.lat,
    lon: geo.lon,
    timezone: geo.timezone,
    isMyLocation: false,
    providerOverride: null,
  };
}

/**
 * Full-screen City Preview (spec §5.2): renders the complete City Detail slide for a search
 * result with `Cancel` (top-left) and `Add` / `Done` (top-right) glass pills.
 * Takes no props — reads `useApp().sheet` (kind `cityPreview`).
 */
export function CityPreviewSheet() {
  const { sheet } = useApp();
  if (!sheet || sheet.kind !== 'cityPreview') return null;
  return <CityPreviewInner key={`${sheet.geo.id}-${sheet.geo.lat}-${sheet.geo.lon}`} geo={sheet.geo} />;
}

function CityPreviewInner({ geo }: { geo: GeoResult }) {
  const {
    closeSheet,
    savedLocations,
    locations,
    forecasts,
    ensureForecast,
    settings,
    secrets,
    nowMs,
    addLocation,
    setActiveLocationId,
    setView,
    isWide,
    showToast,
  } = useApp();

  const saved = useMemo(() => findSavedMatch(geo, savedLocations), [geo, savedLocations]);
  const savedApp = saved ? locations.find((l) => l.id === saved.id) ?? null : null;
  const location = useMemo<AppLocation>(() => savedApp ?? previewLocation(geo), [savedApp, geo]);

  // Saved city → use the shared forecast store. Unsaved → fetch a one-off full forecast.
  const [ownEntry, setOwnEntry] = useState<ForecastEntry>({ forecast: null, status: 'loading', error: null, offline: false });
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const [shown, setShown] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    if (savedApp) {
      ensureForecast(savedApp.id, 'full');
      return;
    }
    const ctrl = new AbortController();
    setOwnEntry({ forecast: null, status: 'loading', error: null, offline: false });
    fetchForecast(
      { lat: geo.lat, lon: geo.lon, timezone: geo.timezone, countryCode: geo.countryCode },
      settings.defaultProvider,
      { detail: 'full', secrets, signal: ctrl.signal },
    )
      .then((forecast) => {
        if (!ctrl.signal.aborted) setOwnEntry({ forecast, status: 'ready', error: null, offline: false });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        setOwnEntry({
          forecast: null,
          status: 'error',
          error: offline
            ? "You're offline. Connect to the internet to preview this city."
            : `Couldn't load the forecast${err instanceof Error && err.message ? ` (${err.message})` : ''}.`,
          offline,
        });
      });
    return () => ctrl.abort();
  }, [savedApp?.id, geo.lat, geo.lon, geo.timezone, settings.defaultProvider, retryKey]);

  // An unsaved preview that failed offline retries by itself once the connection returns.
  const failed = !savedApp && ownEntry.status === 'error';
  useEffect(() => {
    if (!failed) return;
    const onOnline = () => setRetryKey((k) => k + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [failed]);

  const entry: ForecastEntry | undefined = useMemo(() => {
    if (savedApp) return forecasts[savedApp.id];
    // The one-off preview forecast isn't managed by useForecasts: roll it past city-local midnight too.
    if (!ownEntry.forecast) return ownEntry;
    const rolled = rollForecastToNow(ownEntry.forecast, nowMs);
    return rolled === ownEntry.forecast ? ownEntry : { ...ownEntry, forecast: rolled };
  }, [savedApp, forecasts, ownEntry, nowMs]);
  const forecast = entry?.forecast ?? null;
  const theme = useMemo(() => getSkyTheme(forecast, nowMs), [forecast, nowMs]);

  // Back handler (priority 30) is registered eagerly in AppContext for all sheets (avoids lazy-load race).

  const finish = (id: string) => {
    closeSheet();
    window.dispatchEvent(new CustomEvent(CLOSE_SEARCH_EVENT));
    setActiveLocationId(id);
    if (!isWide) setView('list');
  };

  const onAdd = async () => {
    if (saved) {
      // `Done`: already saved → open that city.
      closeSheet();
      window.dispatchEvent(new CustomEvent(CLOSE_SEARCH_EVENT));
      setActiveLocationId(saved.id);
      if (!isWide) setView('detail');
      return;
    }
    if (addingRef.current) return; // double-tap guard (state updates are async)
    addingRef.current = true;
    setAdding(true);
    try {
      const created = await addLocation(geo);
      finish(created.id);
    } catch {
      addingRef.current = false;
      setAdding(false);
      showToast(`Couldn't add ${geo.name}. Please try again.`);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${geo.name} forecast preview`}
      className="fixed inset-0 z-[70] overflow-hidden"
      style={{
        background: theme.top,
        transform: shown ? 'translate3d(0,0,0)' : 'translate3d(0,6%,0)',
        opacity: shown ? 1 : 0,
        transition: 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out',
      }}
    >
      <div className="absolute inset-0">
        <CityDetail location={location} entry={entry} preview />
      </div>

      {/* Top chrome */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between px-4"
        style={{ paddingTop: 'var(--safe-top-pad)' }}
      >
        <button
          type="button"
          onClick={closeSheet}
          className="liquid-glass-pill pointer-events-auto flex h-11 items-center rounded-full px-[18px] text-[17px] font-medium text-white active:scale-95"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onAdd}
          disabled={adding}
          aria-label={saved ? `Done, open ${geo.name}` : `Add ${geo.name}`}
          className="liquid-glass-pill pointer-events-auto flex h-11 items-center rounded-full px-[18px] text-[17px] font-semibold text-white active:scale-95 disabled:opacity-60"
        >
          {saved ? 'Done' : adding ? 'Adding…' : 'Add'}
        </button>
      </div>

      {failed && (
        <div
          className="absolute inset-x-0 z-10 flex justify-center px-4"
          style={{ bottom: 'calc(var(--safe-bottom-pad) + 24px)' }}
        >
          <button
            type="button"
            onClick={() => setRetryKey((k) => k + 1)}
            className="liquid-glass-pill flex h-11 items-center rounded-full px-5 text-[16px] font-semibold text-white active:scale-95"
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
