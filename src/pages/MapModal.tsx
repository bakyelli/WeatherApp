/**
 * Fullscreen interactive weather map (spec §8.4). Default export (React.lazy).
 *
 * Reads `useApp().map` ({layer, locationId}); Back/Escape/Done → closeMap().
 * Chrome: Done pill + legend (top-left), re-center / cities / layers stack
 * (top-right), Play/Pause + timeline scrubber (bottom): radar past 2h, wind +24h.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers, List, LocateFixed, Loader2, Pause, Play, Check } from 'lucide-react';
import { useApp } from '../state/AppContext';
import { useBackHandler } from '../utils/backNavigation';
import { toDisplayTemp, toDisplayWind, windUnitLabel } from '../utils/units';
import { formatClock } from '../utils/time';
import { windLegendGradient } from '../components/map/WindCanvasLayer';
import type { MapMarker, RadarFrame, WeatherMapApi } from '../components/map/WeatherMap';

const WeatherMap = lazy(() => import('../components/map/WeatherMap'));

type Layer = 'precipitation' | 'wind';
type Popover = 'cities' | 'layers' | null;

const DEFAULT_ZOOM = 6;
const FALLBACK_CENTER = { lat: 47.2896, lon: 8.6134, timezone: 'Europe/Zurich' };
/** Approximation of RainViewer "Universal Blue" (color scheme 2). */
const RADAR_LEGEND =
  'linear-gradient(90deg, #a6e3ff 0%, #4fb8f2 18%, #1572d6 38%, #0b3fa8 52%, #ffe14d 68%, #ff8a1f 82%, #e8164b 100%)';
const RADAR_STEP_MS = 650;
const WIND_STEP_MS = 550;

export default function MapModal() {
  const {
    map,
    closeMap,
    locations,
    forecasts,
    settings,
    secrets,
    ensureForecast,
    showToast,
  } = useApp();
  const open = map != null;
  // Back (priority 40) for the map itself is registered in AppContext.

  const [layer, setLayer] = useState<Layer>(map?.layer ?? 'precipitation');
  useEffect(() => {
    if (map?.layer) setLayer(map.layer);
  }, [map?.layer]);

  const [popover, setPopover] = useState<Popover>(null);
  const closePopover = useCallback(() => setPopover(null), []);
  useBackHandler(popover != null, closePopover, 50);

  const [basemap, setBasemap] = useState<'default' | 'google'>('default');
  const hasGoogle = !!secrets.googleMapsApiKey;

  const focus = useMemo(() => {
    const loc = locations.find((l) => l.id === map?.locationId) ?? locations[0];
    return loc ? { lat: loc.lat, lon: loc.lon, timezone: loc.timezone, id: loc.id } : { ...FALLBACK_CENTER, id: '' };
  }, [locations, map?.locationId]);

  // Make sure every saved city has at least summary data for its pill.
  useEffect(() => {
    if (!open) return;
    for (const l of locations) {
      if (!forecasts[l.id]?.forecast) ensureForecast(l.id, 'summary');
    }
    // run once per open / location set
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, locations.length]);

  const unit = settings.units.temperature;
  const timeFormat = settings.units.timeFormat;
  const markers = useMemo<MapMarker[]>(
    () =>
      locations
        .map((l) => {
          const f = forecasts[l.id]?.forecast;
          return {
            id: l.id,
            lat: l.lat,
            lon: l.lon,
            name: l.name,
            label: f ? `${toDisplayTemp(f.current.tempC, unit)}°` : '--',
            primary: l.id === focus.id,
          };
        })
        .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lon)),
    [locations, forecasts, unit, focus.id],
  );

  const apiRef = useRef<WeatherMapApi | null>(null);
  const flyTo = useCallback((lat: number, lon: number, zoom?: number) => {
    apiRef.current?.flyTo(lat, lon, zoom);
  }, []);

  // --- timeline state ------------------------------------------------------------
  const [frames, setFrames] = useState<RadarFrame[]>([]);
  const [radarIdx, setRadarIdx] = useState<number | null>(null);
  const [windTimes, setWindTimes] = useState<number[]>([]);
  const [windIdx, setWindIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    setPlaying(false);
    setStatus('loading');
  }, [layer]);

  const stepCount = layer === 'precipitation' ? frames.length : windTimes.length;
  const curIdx =
    layer === 'precipitation' ? (radarIdx == null ? Math.max(0, frames.length - 1) : radarIdx) : windIdx;
  const canPlay = stepCount > 1;

  useEffect(() => {
    if (!playing || !canPlay) return;
    const t = window.setInterval(
      () => {
        if (layer === 'precipitation') {
          setRadarIdx((i) => {
            const cur = i == null ? frames.length - 1 : i;
            return (cur + 1) % frames.length;
          });
        } else {
          setWindIdx((i) => (i + 1) % windTimes.length);
        }
      },
      layer === 'precipitation' ? RADAR_STEP_MS : WIND_STEP_MS,
    );
    return () => window.clearInterval(t);
  }, [playing, canPlay, layer, frames.length, windTimes.length]);

  const onScrub = (v: number) => {
    setPlaying(false);
    if (layer === 'precipitation') setRadarIdx(v >= frames.length - 1 ? null : v);
    else setWindIdx(v);
  };

  const togglePlay = () => {
    if (!canPlay) return;
    if (!playing) {
      // Start from the beginning when parked on "Now".
      if (layer === 'precipitation' && (radarIdx == null || radarIdx >= frames.length - 1)) setRadarIdx(0);
      if (layer === 'wind' && windIdx >= windTimes.length - 1) setWindIdx(0);
    }
    setPlaying((p) => !p);
  };

  // --- labels ---------------------------------------------------------------------
  const tz = focus.timezone;
  let timeLabel = '';
  let relLabel = '';
  if (layer === 'precipitation') {
    const f = frames[curIdx];
    if (f) {
      timeLabel = formatClock(f.time * 1000, tz, timeFormat);
      const last = frames[frames.length - 1];
      const mins = Math.round((last.time - f.time) / 60);
      relLabel = mins <= 0 ? 'Now' : mins >= 60 ? `−${Math.floor(mins / 60)}h ${mins % 60 ? `${mins % 60}m` : ''}`.trim() : `−${mins} min`;
    }
  } else {
    const t = windTimes[curIdx];
    if (t != null) {
      timeLabel = formatClock(t, tz, timeFormat);
      relLabel = curIdx === 0 ? 'Now' : `+${curIdx}h`;
    }
  }

  // --- keyboard -------------------------------------------------------------------
  const doneRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    doneRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (popover) setPopover(null);
      else closeMap();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, popover, closeMap]);

  if (!map) return null;

  const windUnit = settings.units.wind;
  const windMaxLabel = `${toDisplayWind(50, windUnit)}+ ${windUnitLabel(windUnit)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={layer === 'wind' ? 'Wind map' : 'Precipitation map'}
      className="fixed inset-0 z-[80] overflow-hidden bg-[#10263b] text-white"
      data-no-pager="true"
      data-no-ptr="true"
      style={{ height: '100dvh' }}
    >
      <div className="absolute inset-0 z-0" style={{ touchAction: 'none', isolation: 'isolate' }}>
        <Suspense
          fallback={
            <div className="flex h-full w-full items-center justify-center">
              <Loader2 className="animate-spin text-white/70" size={28} aria-label="Loading map" />
            </div>
          }
        >
          <WeatherMap
            layer={layer}
            lat={focus.lat}
            lon={focus.lon}
            zoom={DEFAULT_ZOOM}
            variant="fullscreen"
            animate
            markers={markers}
            onMarkerClick={(id) => {
              const m = markers.find((x) => x.id === id);
              if (m) flyTo(m.lat, m.lon, Math.max(apiRef.current?.getZoom() ?? DEFAULT_ZOOM, 8));
            }}
            radarFrameIndex={radarIdx}
            onRadarFrames={setFrames}
            windHourIndex={windIdx}
            onWindTimeline={(t) => {
              setWindTimes(t);
              setWindIdx((i) => Math.min(i, Math.max(0, t.length - 1)));
            }}
            basemap={basemap}
            googleMapsApiKey={secrets.googleMapsApiKey}
            onBasemapError={() => {
              setBasemap('default');
              showToast('Google Maps unavailable — using default map');
            }}
            onStatus={setStatus}
            apiRef={apiRef}
          />
        </Suspense>
      </div>

      {/* Top-left: Done + legend */}
      <div
        className="pointer-events-none absolute left-4 flex flex-col items-start gap-2"
        style={{ top: 'var(--safe-top-pad, 12px)' }}
      >
        <button
          ref={doneRef}
          type="button"
          onClick={closeMap}
          className="liquid-glass-pill pointer-events-auto flex h-11 items-center rounded-full px-5 text-[17px] font-semibold text-white active:scale-95"
        >
          Done
        </button>
        <div className="liquid-glass-pill pointer-events-none w-[172px] rounded-2xl px-3 pb-2 pt-[7px]">
          <div className="mb-[5px] text-[12px] font-semibold leading-tight text-white/80">
            {layer === 'wind' ? 'Live wind' : 'Past 2h radar'}
          </div>
          <div
            className="h-[6px] w-full rounded-full"
            style={{ background: layer === 'wind' ? windLegendGradient(50) : RADAR_LEGEND }}
            aria-hidden="true"
          />
          <div className="mt-1 flex justify-between text-[12px] font-medium leading-tight text-white/75 tabular-nums">
            <span>{layer === 'wind' ? '0' : 'Light'}</span>
            <span>{layer === 'wind' ? windMaxLabel : 'Heavy'}</span>
          </div>
        </div>
      </div>

      {/* Top-right: vertical control stack */}
      <div className="absolute right-4" style={{ top: 'var(--safe-top-pad, 12px)' }}>
        <div className="liquid-glass-pill flex w-11 flex-col items-center overflow-hidden rounded-full">
          <button
            type="button"
            aria-label="Re-center map"
            onClick={() => {
              setPopover(null);
              flyTo(focus.lat, focus.lon, DEFAULT_ZOOM);
            }}
            className="flex h-11 w-11 items-center justify-center active:bg-white/10"
          >
            <LocateFixed size={20} />
          </button>
          <div className="h-px w-6 bg-white/15" />
          <button
            type="button"
            aria-label="Saved cities"
            aria-haspopup="menu"
            aria-expanded={popover === 'cities'}
            onClick={() => setPopover((p) => (p === 'cities' ? null : 'cities'))}
            className="flex h-11 w-11 items-center justify-center active:bg-white/10"
          >
            <List size={20} />
          </button>
          <div className="h-px w-6 bg-white/15" />
          <button
            type="button"
            aria-label="Map layers"
            aria-haspopup="menu"
            aria-expanded={popover === 'layers'}
            onClick={() => setPopover((p) => (p === 'layers' ? null : 'layers'))}
            className="flex h-11 w-11 items-center justify-center active:bg-white/10"
          >
            <Layers size={20} />
          </button>
        </div>
      </div>

      {/* Popovers */}
      {popover && (
        <>
          <div className="absolute inset-0" onClick={closePopover} aria-hidden="true" />
          <div
            role="menu"
            aria-label={popover === 'cities' ? 'Saved cities' : 'Map layers'}
            className="liquid-glass-menu absolute right-[68px] max-h-[60dvh] w-[244px] overflow-y-auto rounded-[22px] py-1"
            style={{ top: 'var(--safe-top-pad, 12px)' }}
          >
            {popover === 'cities' &&
              (locations.length === 0 ? (
                <div className="px-4 py-3 text-[15px] text-white/70">No saved cities</div>
              ) : (
                locations.map((l, i) => {
                  const f = forecasts[l.id]?.forecast;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPopover(null);
                        flyTo(l.lat, l.lon, Math.max(apiRef.current?.getZoom() ?? DEFAULT_ZOOM, 7));
                      }}
                      className={`flex h-12 w-full items-center justify-between gap-3 px-4 text-left active:bg-white/10 ${
                        i > 0 ? 'border-t border-white/10' : ''
                      }`}
                    >
                      <span className="min-w-0 truncate text-[16px]">
                        {l.isMyLocation ? `${l.name} · My Location` : l.name}
                      </span>
                      <span className="shrink-0 text-[16px] font-semibold tabular-nums">
                        {f ? `${toDisplayTemp(f.current.tempC, unit)}°` : '--'}
                      </span>
                    </button>
                  );
                })
              ))}
            {popover === 'layers' && (
              <>
                {(['precipitation', 'wind'] as const).map((l, i) => (
                  <button
                    key={l}
                    type="button"
                    role="menuitemradio"
                    aria-checked={layer === l}
                    onClick={() => {
                      setLayer(l);
                      setPopover(null);
                    }}
                    className={`flex h-12 w-full items-center gap-3 px-4 text-left text-[16px] active:bg-white/10 ${
                      i > 0 ? 'border-t border-white/10' : ''
                    }`}
                  >
                    <span className="w-5">{layer === l && <Check size={18} />}</span>
                    {l === 'precipitation' ? 'Precipitation' : 'Wind'}
                  </button>
                ))}
                {hasGoogle && (
                  <>
                    <div className="mt-1 border-t border-white/15 px-4 pb-1 pt-2 text-[12px] font-semibold uppercase tracking-[0.03em] text-white/55">
                      Basemap
                    </div>
                    {(['default', 'google'] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        role="menuitemradio"
                        aria-checked={basemap === b}
                        onClick={() => {
                          setBasemap(b);
                          setPopover(null);
                        }}
                        className="flex h-12 w-full items-center gap-3 px-4 text-left text-[16px] active:bg-white/10"
                      >
                        <span className="w-5">{basemap === b && <Check size={18} />}</span>
                        {b === 'default' ? 'Default (Esri)' : 'Google Maps'}
                      </button>
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}

      {/* Bottom: Play/Pause + timestamp + scrubber */}
      <div
        className="liquid-glass-pill absolute left-1/2 flex h-14 -translate-x-1/2 items-center gap-3 rounded-full pl-2 pr-5"
        style={{
          bottom: 'calc(var(--safe-bottom-pad, 12px) + 8px)',
          width: 'min(440px, calc(100% - 32px))',
        }}
      >
        <button
          type="button"
          onClick={togglePlay}
          disabled={!canPlay}
          aria-label={playing ? 'Pause' : 'Play'}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 active:scale-95 disabled:opacity-40"
        >
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-[2px]" />}
        </button>
        <div className="flex w-[74px] shrink-0 flex-col leading-tight tabular-nums">
          {status === 'error' && stepCount === 0 ? (
            <span className="text-[13px] font-medium text-white/75">
              {layer === 'wind' ? 'Wind unavailable' : 'Radar unavailable'}
            </span>
          ) : stepCount === 0 ? (
            <span className="text-[13px] font-medium text-white/70">Loading…</span>
          ) : (
            <>
              <span className="text-[15px] font-semibold">{timeLabel}</span>
              <span className="text-[12px] font-medium text-white/70">{relLabel}</span>
            </>
          )}
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(0, stepCount - 1)}
          step={1}
          value={Math.min(curIdx, Math.max(0, stepCount - 1))}
          disabled={!canPlay}
          onChange={(e) => onScrub(Number(e.target.value))}
          aria-label={layer === 'wind' ? 'Wind forecast time' : 'Radar time'}
          aria-valuetext={`${timeLabel} ${relLabel}`.trim()}
          className="h-6 min-w-0 flex-1 cursor-pointer accent-white disabled:opacity-40"
        />
      </div>
    </div>
  );
}
