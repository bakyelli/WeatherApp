/**
 * Fullscreen interactive weather map (spec §8.4). Default export (React.lazy).
 *
 * Reads `useApp().map` ({layer, locationId}); Back/Escape/Done → closeMap().
 * Chrome: Done pill + legend (top-left), re-center / cities / layers stack
 * (top-right), Play/Pause + timeline scrubber (bottom): radar past 2h, wind and
 * temperature +24h. Layers: Precipitation, Wind, Temperature (Open-Meteo grid).
 * Tapping the map pins a glass popover with that point's temperature / wind /
 * precipitation (one Open-Meteo call per tap); tapping a saved-city pill opens
 * that city's detail.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers, List, LocateFixed, Loader2, Pause, Play, Check, Umbrella, Wind, X } from 'lucide-react';
import { useApp } from '../state/AppContext';
import { useBackHandler } from '../utils/backNavigation';
import {
  compassLabel,
  formatPrecipRate,
  toDisplayTemp,
  toDisplayWind,
  windUnitLabel,
} from '../utils/units';
import { formatClock } from '../utils/time';
import { describeWeather } from '../utils/wmo';
import {
  TEMP_LEGEND_MAX_C,
  TEMP_LEGEND_MIN_C,
  tempLegendGradient,
  windLegendGradient,
} from '../components/map/WindCanvasLayer';
import { fetchPointWeather, formatLatLon, type PointWeather } from '../components/map/pointWeather';
import type { MapLayerKind, MapMarker, MapProbe, RadarFrame, WeatherMapApi } from '../components/map/WeatherMap';

const WeatherMap = lazy(() => import('../components/map/WeatherMap'));

type Layer = MapLayerKind;
type Popover = 'cities' | 'layers' | null;

const DEFAULT_ZOOM = 6;
const FALLBACK_CENTER = { lat: 47.2896, lon: 8.6134, timezone: 'Europe/Zurich' };
/** Approximation of RainViewer "Universal Blue" (color scheme 2). */
const RADAR_LEGEND =
  'linear-gradient(90deg, #a6e3ff 0%, #4fb8f2 18%, #1572d6 38%, #0b3fa8 52%, #ffe14d 68%, #ff8a1f 82%, #e8164b 100%)';
const RADAR_STEP_MS = 650;
const GRID_STEP_MS = 550;
const LAYER_LABELS: Record<Layer, string> = {
  precipitation: 'Precipitation',
  wind: 'Wind',
  temperature: 'Temperature',
};

interface ProbeState {
  lat: number;
  lon: number;
  status: 'loading' | 'ready' | 'error';
  data: PointWeather | null;
  /** Show below the point (when it is close to the top chrome). */
  below: boolean;
  /** Horizontal pixel clamp offset so the popover stays inside the viewport edges. */
  dx: number;
}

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
    setActiveLocationId,
    setView,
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
  const windUnit = settings.units.wind;
  const precipUnit = settings.units.precipitation;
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

  /** Saved-city pill → open that city's detail. */
  const openCity = useCallback(
    (id: string) => {
      setActiveLocationId(id);
      setView('detail');
      closeMap();
    },
    [setActiveLocationId, setView, closeMap],
  );

  const formatTemp = useCallback((c: number) => `${toDisplayTemp(c, unit)}°`, [unit]);

  // --- timeline state ------------------------------------------------------------
  const [frames, setFrames] = useState<RadarFrame[]>([]);
  const [radarIdx, setRadarIdx] = useState<number | null>(null);
  const radarShownRef = useRef<number>(-1);
  const [gridTimes, setGridTimes] = useState<number[]>([]);
  const [gridIdx, setGridIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    setPlaying(false);
    setStatus('loading');
  }, [layer]);

  const isRadar = layer === 'precipitation';
  const stepCount = isRadar ? frames.length : gridTimes.length;
  const curIdx = isRadar ? (radarIdx == null ? Math.max(0, frames.length - 1) : radarIdx) : gridIdx;
  const canPlay = stepCount > 1;

  useEffect(() => {
    if (!playing || !canPlay) return;
    const t = window.setInterval(
      () => {
        if (isRadar) {
          setRadarIdx((i) => {
            const cur = i == null ? frames.length - 1 : i;
            // Don't run ahead of the tiles: advance only once this frame is on screen.
            if (radarShownRef.current !== cur) return i;
            return (cur + 1) % frames.length;
          });
        } else {
          setGridIdx((i) => (i + 1) % gridTimes.length);
        }
      },
      isRadar ? RADAR_STEP_MS : GRID_STEP_MS,
    );
    return () => window.clearInterval(t);
  }, [playing, canPlay, isRadar, frames.length, gridTimes.length]);

  const onScrub = (v: number) => {
    setPlaying(false);
    if (isRadar) setRadarIdx(v >= frames.length - 1 ? null : v);
    else setGridIdx(v);
  };

  const togglePlay = () => {
    if (!canPlay) return;
    if (!playing) {
      // Start from the beginning when parked on "Now" / the last step.
      if (isRadar && (radarIdx == null || radarIdx >= frames.length - 1)) setRadarIdx(0);
      if (!isRadar && gridIdx >= gridTimes.length - 1) setGridIdx(0);
    }
    setPlaying((p) => !p);
  };

  // --- tap probe -----------------------------------------------------------------
  const [probe, setProbe] = useState<ProbeState | null>(null);
  const probeAbort = useRef<AbortController | null>(null);
  const closeProbe = useCallback(() => {
    probeAbort.current?.abort();
    setProbe(null);
  }, []);
  useBackHandler(probe != null, closeProbe, 45);
  useEffect(() => () => probeAbort.current?.abort(), []);

  const onMapClick = useCallback(
    (lat: number, lon: number) => {
      setPopover(null);
      probeAbort.current?.abort();
      const ctrl = new AbortController();
      probeAbort.current = ctrl;
      const pt = apiRef.current?.project(lat, lon);
      const sz = apiRef.current?.getSize();
      const vw = sz?.x ?? (typeof window !== 'undefined' ? window.innerWidth : 428);
      const vh = sz?.y ?? (typeof window !== 'undefined' ? window.innerHeight : 926);
      const halfW = 104; // half of 188px popover + 10px margin
      const dx = pt ? Math.max(halfW - pt.x, Math.min(vw - halfW - pt.x, 0)) : 0;
      const topClear = vh < 520 ? 150 : 220;
      const bottomClear = vh - 110;
      const below = !!pt && pt.y < topClear && pt.y + 165 < bottomClear;
      setProbe({ lat, lon, status: 'loading', data: null, below, dx });
      fetchPointWeather(lat, lon, ctrl.signal)
        .then((data) => {
          if (ctrl.signal.aborted) return;
          setProbe((p) => (p && p.lat === lat && p.lon === lon ? { ...p, status: 'ready', data } : p));
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          setProbe((p) => (p && p.lat === lat && p.lon === lon ? { ...p, status: 'error' } : p));
        });
    },
    [],
  );

  const probeProp = useMemo<MapProbe | null>(() => {
    if (!probe) return null;
    const d = probe.data;
    const cond = d && d.weatherCode != null ? describeWeather(d.weatherCode, d.isDay).label : null;
    const windTxt =
      d && d.windKmh != null
        ? `${toDisplayWind(d.windKmh, windUnit)} ${windUnitLabel(windUnit)}${
            d.windDirDeg != null && d.windKmh >= 1 ? ` ${compassLabel(d.windDirDeg)}` : ''
          }`
        : '--';
    const precipTxt = d && d.precipMm != null ? formatPrecipRate(d.precipMm, precipUnit) : '--';
    return {
      lat: probe.lat,
      lon: probe.lon,
      content: (
        <div className="relative">
          <span
            aria-hidden="true"
            className="absolute left-0 top-0 h-[12px] w-[12px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#1478ff] shadow-[0_0_0_4px_rgba(20,120,255,0.25),0_1px_6px_rgba(0,0,0,0.45)]"
          />
          <div
            role="dialog"
            aria-label="Weather at this point"
            aria-live="polite"
            className="liquid-glass-menu absolute left-0 w-[188px] rounded-[18px] px-3.5 pb-2.5 pt-2 text-left text-white"
            style={{
              top: 0,
              transform: probe.below
                ? `translate(calc(-50% + ${probe.dx}px), 16px)`
                : `translate(calc(-50% + ${probe.dx}px), calc(-100% - 16px))`,
            }}
          >
            <button
              type="button"
              onClick={closeProbe}
              aria-label="Close"
              className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full text-white/70 active:bg-white/10"
            >
              <X size={15} />
            </button>
            {probe.status === 'loading' ? (
              <div className="flex h-[78px] items-center justify-center">
                <Loader2 className="animate-spin text-white/70" size={20} aria-label="Loading" />
              </div>
            ) : probe.status === 'error' || !d ? (
              <div className="flex h-[78px] items-center pr-6 text-[14px] text-white/75">Weather unavailable here</div>
            ) : (
              <>
                <div className="flex items-baseline gap-2 pr-6">
                  <span className="text-[28px] font-semibold leading-none tabular-nums">
                    {d.tempC != null ? `${toDisplayTemp(d.tempC, unit)}°` : '--'}
                  </span>
                  {cond && <span className="min-w-0 truncate text-[13px] font-medium text-white/80">{cond}</span>}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[14px] tabular-nums">
                  <Wind size={14} className="shrink-0 text-white/70" aria-hidden="true" />
                  <span className="sr-only">Wind</span>
                  {windTxt}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[14px] tabular-nums">
                  <Umbrella size={14} className="shrink-0 text-white/70" aria-hidden="true" />
                  <span className="sr-only">Precipitation</span>
                  {precipTxt}
                </div>
              </>
            )}
            <div className="mt-1.5 text-[12px] font-medium text-white/55 tabular-nums">
              {formatLatLon(probe.lat, probe.lon)}
            </div>
          </div>
        </div>
      ),
    };
  }, [probe, unit, windUnit, precipUnit, closeProbe]);

  // --- labels ---------------------------------------------------------------------
  const tz = focus.timezone;
  let timeLabel = '';
  let relLabel = '';
  if (isRadar) {
    const f = frames[curIdx];
    if (f && typeof f.time === 'number' && Number.isFinite(f.time)) {
      timeLabel = formatClock(f.time * 1000, tz, timeFormat);
      const last = frames[frames.length - 1];
      const mins = Math.round((last.time - f.time) / 60);
      relLabel =
        mins <= 0
          ? 'Now'
          : mins >= 60
            ? `−${Math.floor(mins / 60)}h ${mins % 60 ? `${mins % 60}m` : ''}`.trim()
            : `−${mins} min`;
    }
  } else {
    const t = gridTimes[curIdx];
    if (typeof t === 'number' && Number.isFinite(t)) {
      timeLabel = formatClock(t, tz, timeFormat);
      relLabel = curIdx === 0 ? 'Now' : `+${curIdx}h`;
    }
  }

  // --- keyboard & focus trap ------------------------------------------------------
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const doneRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    doneRef.current?.focus({ preventScroll: true });
    return () => {
      prev?.focus?.({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (popover) setPopover(null);
        else if (probe) closeProbe();
        else closeMap();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const nodes = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !root.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !root.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, popover, probe, closeProbe, closeMap]);

  if (!map) return null;

  const windMaxLabel = `${toDisplayWind(50, windUnit)}+ ${windUnitLabel(windUnit)}`;
  const legend =
    layer === 'wind'
      ? {
          title: gridIdx === 0 ? 'Live wind' : 'Wind forecast',
          bg: windLegendGradient(50),
          lo: '0',
          mid: null as string | null,
          hi: windMaxLabel,
        }
      : layer === 'temperature'
        ? {
            title: gridIdx === 0 ? 'Temperature' : 'Temperature forecast',
            bg: tempLegendGradient(),
            lo: `${toDisplayTemp(TEMP_LEGEND_MIN_C, unit)}°`,
            mid: `${toDisplayTemp((TEMP_LEGEND_MIN_C + TEMP_LEGEND_MAX_C) / 2, unit)}°`,
            hi: `${toDisplayTemp(TEMP_LEGEND_MAX_C, unit)}°`,
          }
        : { title: 'Past 2h radar', bg: RADAR_LEGEND, lo: 'Light', mid: null, hi: 'Heavy' };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${LAYER_LABELS[layer]} map`}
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
            onMarkerClick={openCity}
            radarFrameIndex={radarIdx}
            onRadarFrames={setFrames}
            onRadarFrameShown={(i) => {
              radarShownRef.current = i;
            }}
            windHourIndex={gridIdx}
            onWindTimeline={(t) => {
              setGridTimes(t);
              setGridIdx((i) => Math.min(i, Math.max(0, t.length - 1)));
            }}
            formatTemp={formatTemp}
            onMapClick={onMapClick}
            probe={probeProp}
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
        className="pointer-events-none absolute flex flex-col items-start gap-2"
        style={{ top: 'var(--safe-top-pad, 12px)', left: 'max(16px, var(--safe-left, 0px))' }}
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
          <div className="mb-[5px] text-[12px] font-semibold leading-tight text-white/80">{legend.title}</div>
          <div className="h-[6px] w-full rounded-full" style={{ background: legend.bg }} aria-hidden="true" />
          <div className="mt-1 flex justify-between text-[12px] font-medium leading-tight text-white/75 tabular-nums">
            <span>{legend.lo}</span>
            {legend.mid && <span>{legend.mid}</span>}
            <span>{legend.hi}</span>
          </div>
        </div>
      </div>

      {/* Top-right: vertical control stack */}
      <div
        className="absolute"
        style={{ top: 'var(--safe-top-pad, 12px)', right: 'max(16px, var(--safe-right, 0px))' }}
      >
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
            className="liquid-glass-menu absolute max-h-[55dvh] w-[244px] max-w-[calc(100vw-32px)] overflow-y-auto rounded-[22px] py-1"
            style={{
              top: 'calc(var(--safe-top-pad, 12px) + 142px)',
              right: 'max(16px, var(--safe-right, 0px))',
            }}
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
                {(['precipitation', 'wind', 'temperature'] as const).map((l, i) => (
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
                    {LAYER_LABELS[l]}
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
        <div className="flex w-[78px] shrink-0 flex-col leading-tight tabular-nums">
          {status === 'error' && stepCount === 0 ? (
            <span className="text-[13px] font-medium text-white/75">
              {isRadar ? 'Radar unavailable' : layer === 'wind' ? 'Wind unavailable' : 'Data unavailable'}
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
          aria-label={isRadar ? 'Radar time' : `${LAYER_LABELS[layer]} forecast time`}
          aria-valuetext={`${timeLabel} ${relLabel}`.trim()}
          className="h-6 min-w-0 flex-1 cursor-pointer accent-white disabled:opacity-40"
        />
      </div>
    </div>
  );
}
