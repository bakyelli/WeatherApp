import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type RefObject } from 'react';
import { Database, RefreshCw } from 'lucide-react';
import type { AppLocation, ForecastEntry, ForecastMode } from '../types';
import { useApp } from '../state/AppContext';
import { usePullToRefresh, PULL_THRESHOLD_PX } from '../hooks/usePullToRefresh';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { getSkyTheme } from '../utils/skyTheme';
import { todayRange } from '../utils/forecastCharts';
import { formatRelative } from '../utils/time';
import { toDisplayTemp } from '../utils/units';
import { SkyBackground, skyGradient } from '../components/sky/SkyBackground';
import { HourlyCard } from '../components/HourlyCard';
import { DailyCard } from '../components/DailyCard';
import { BottomToolbar } from '../components/BottomToolbar';
import { WarningBanner } from '../components/WarningBanner';
import { MapPreviewCard } from '../components/MapPreviewCard';
import { FitText } from '../components/FitText';
import { resolveTimeFormat } from '../utils/time';
import { clamp01, fadeMaskFor, FADE_SELECTOR, heroVars, stickyExitOpacity } from './detailLayout';

const PREVIEW_TOP_OFFSET = 52;

/**
 * Hero temperature weight: the reference "6°" is SF Pro weight 100 (fidelity F2). Apple
 * platforms get 100; Android/Roboto Flex keeps 200 + wght 220 so it never turns hairline.
 */
const IS_APPLE_FONT = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('font', '-apple-system-body');
const HERO_TEMP_WEIGHT: CSSProperties = IS_APPLE_FONT
  ? { fontWeight: 100, fontVariationSettings: 'normal' }
  : { fontWeight: 200, fontVariationSettings: '"wght" 220' };

/** Below-the-fold bento grid (+ moon ephemeris / outlook helpers) stays out of the initial chunk. */
const BentoGrid = lazy(() => import('../components/BentoGrid').then((m) => ({ default: m.BentoGrid })));

/**
 * Pull-to-refresh indicator. Owns the gesture state so per-touchmove updates re-render only
 * this tiny component; the content offset is applied imperatively to `contentRef`.
 */
function PullToRefreshLayer({
  enabled,
  onRefresh,
  paneRef,
  contentRef,
}: {
  enabled: boolean;
  onRefresh: () => Promise<void>;
  paneRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
}) {
  const ptr = usePullToRefresh({ enabled, onRefresh, scrollRef: paneRef });
  const pull = ptr.pullDistance;
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    el.style.transition = ptr.isPulling ? 'none' : 'transform 260ms cubic-bezier(0.32, 0.72, 0, 1)';
    el.style.transform = pull > 0 ? `translate3d(0, ${pull}px, 0)` : '';
  }, [pull, ptr.isPulling, contentRef]);
  if (!(pull > 0 || ptr.isRefreshing)) return null;
  return (
    <div
      className="pointer-events-none absolute left-1/2 z-40 flex h-9 w-9 items-center justify-center rounded-full liquid-glass-pill"
      style={{
        top: 'calc(var(--safe-top-pad) + 4px)',
        transform: `translate(-50%, ${Math.min(pull, 64) * 0.6}px)`,
        opacity: ptr.isRefreshing ? 1 : Math.min(1, pull / PULL_THRESHOLD_PX),
      }}
      role="status"
      aria-label={ptr.isRefreshing ? 'Refreshing' : 'Pull to refresh'}
    >
      <RefreshCw
        size={17}
        className={ptr.isRefreshing ? 'ptr-spin' : ''}
        style={ptr.isRefreshing ? undefined : { transform: `rotate(${pull * 4}deg)` }}
        aria-hidden="true"
      />
    </div>
  );
}
/**
 * Scroll-pane spacer base offsets below `--safe-top-pad` so the Hourly card rests a balanced
 * ~30px beneath the expanded hero (accounting for whether "MY LOCATION" is shown and scaling
 * with the clamped temperature height so there is no dead void above the first card).
 */
const HERO_SPACER_BASE = 149;
const HERO_MY_LOC_EXTRA = 20;

interface CityDetailProps {
  location: AppLocation;
  entry: ForecastEntry | undefined;
  /** Rendered inside the City Preview sheet (no PTR, no nested sheets, room for Cancel/Add pills). */
  preview?: boolean;
  /** Whether this slide is the settled active page (enables PTR). Defaults to true. */
  active?: boolean;
}

/**
 * A single full city slide: dynamic sky, pinned collapsing hero overlay and its own vertical
 * scroll pane (warning banner, Hourly, 10-Day, map preview, bento grid, footer).
 */
export const CityDetail = memo(function CityDetail({ location, entry, preview = false, active = true }: CityDetailProps) {
  const { settings, nowMs, forecastMode, setForecastMode, openSheet, openMap, refresh, pwa } = useApp();
  const units = settings.units;
  const forecast = entry?.forecast ?? null;
  const theme = useMemo(() => getSkyTheme(forecast, nowMs), [forecast, nowMs]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const hourlyRef = useRef<HTMLElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const spacerSentinelRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const compactHero = useMediaQuery('(max-height: 500px)');
  const topOffset = preview ? PREVIEW_TOP_OFFSET : 0;
  // Collapsed height to clear city + compact subline (+ MY LOCATION when shown).
  const collapsedExtra = (compactHero ? (location.isMyLocation ? 86 : 70) : location.isMyLocation ? 106 : 86) + topOffset;
  const spacerCss = compactHero
    ? `calc(var(--safe-top-pad) + ${(location.isMyLocation ? 178 : 162) + topOffset}px)`
    : `calc(var(--safe-top-pad) + ${HERO_SPACER_BASE + (location.isMyLocation ? HERO_MY_LOC_EXTRA : 0) + topOffset}px + clamp(74px, 22vw, 94px) * 0.92)`;

  // rAF-driven scroll → CSS vars (zero React re-renders while scrolling).
  //
  // Top clipping: content must disappear beneath the pinned collapsed hero. A CSS mask (or
  // clip-path) on the scroll pane would make it a Backdrop Root in Chromium and kill every
  // card's backdrop blur, so instead — once content first reaches the collapsed hero line —
  // the pane's top edge moves down to that line (plain overflow clipping) while the spacer
  // shrinks by the same amount, so content never moves and scrollTop is unchanged
  // (overflow-anchor: none). Above that threshold nothing is visible under the hero anyway,
  // so the pane can span the full slide (vertical drags on the expanded hero still scroll).
  useLayoutEffect(() => {
    const pane = paneRef.current;
    const root = rootRef.current;
    const spacer = spacerRef.current;
    if (!pane || !root || !spacer) return;
    let raf = 0;
    // Geometry comes from two CSS-sized sentinels. They can measure 0 when the effect runs before
    // the stylesheet (and thus --safe-top-pad) has applied — seen in WebKit — so measurements are
    // re-taken by a ResizeObserver and the unclipped state never depends on them: it keeps the
    // CSS calc() values, and the clipped state is only entered with valid numbers.
    let collapsedPx = 0;
    let spacerPx = 0;
    const measure = () => {
      collapsedPx = sentinelRef.current?.offsetHeight ?? 0;
      spacerPx = spacerSentinelRef.current?.offsetHeight ?? 0;
    };
    measure();
    let lastStuck = -1;
    let lastClip = -1;
    let lastSy = -1;
    let lastExitO = -1;
    let clipped: boolean | null = null;
    let fadeActive = false;
    const lastMask = new WeakMap<HTMLElement, string>();
    const apply = () => {
      raf = 0;
      const valid = collapsedPx > 0 && spacerPx > collapsedPx;
      const st = pane.scrollTop;
      const card = hourlyRef.current;
      const rootTop = root.getBoundingClientRect().top;
      let stuck = 0;
      let clip = 0;
      let exitO = 1;
      if (card && valid) {
        const cardRect = card.getBoundingClientRect();
        const top = cardRect.top - rootTop;
        stuck = clamp01((collapsedPx - top) / 24);
        clip = Math.max(0, Math.min(400, Math.round(collapsedPx - top)));
        exitO = stickyExitOpacity(cardRect.bottom - rootTop, collapsedPx);
      }
      const threshold = spacerPx - collapsedPx;
      const nextClipped = !valid ? false : clipped ? st > threshold - 1 : st > threshold + 1;
      if (nextClipped !== clipped) {
        clipped = nextClipped;
        pane.style.top = clipped ? `${collapsedPx}px` : '0px';
        spacer.style.height = clipped ? `${spacerPx - collapsedPx}px` : spacerCss;
        if (clipped) root.style.setProperty('--sticky-top', '0px');
        else root.style.removeProperty('--sticky-top');
      }
      const sy = Math.min(150, Math.max(0, st));
      if (sy !== lastSy) {
        lastSy = sy;
        const vars = heroVars(sy);
        for (const k in vars) root.style.setProperty(k, vars[k]);
      }
      if (stuck !== lastStuck) {
        lastStuck = stuck;
        root.style.setProperty('--hourly-stuck', stuck.toFixed(3));
      }
      if (clip !== lastClip) {
        lastClip = clip;
        root.style.setProperty('--hourly-clip', `${clip}px`);
      }
      if (exitO !== lastExitO) {
        lastExitO = exitO;
        root.style.setProperty('--hourly-exit-o', exitO.toFixed(3));
      }
      // Soft 26px fade under the collapsed hero (SPEC §5.1.1) without a pane mask: each glass
      // element crossing the hero line masks *itself*. A mask on the element that owns the
      // backdrop-filter keeps its blur (only masked *ancestors* become Backdrop Roots).
      if (clipped || fadeActive) {
        fadeActive = !!clipped;
        const els = pane.querySelectorAll<HTMLElement>(FADE_SELECTOR);
        const rects: DOMRect[] = [];
        els.forEach((el) => rects.push(el.getBoundingClientRect()));
        els.forEach((el, i) => {
          const r = rects[i];
          const mask = clipped
            ? fadeMaskFor(r.top - rootTop, r.bottom - rootTop, collapsedPx, el.dataset.glass === 'sticky', stuck >= 1 && el.dataset.glass === 'hourly-body')
            : '';
          if (lastMask.get(el) === mask) return;
          lastMask.set(el, mask);
          el.style.maskImage = mask;
          el.style.setProperty('-webkit-mask-image', mask || null);
        });
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const onResize = () => {
      measure();
      clipped = null; // force geometry re-apply
      onScroll();
    };
    apply();
    pane.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    if (sentinelRef.current) ro?.observe(sentinelRef.current);
    if (spacerSentinelRef.current) ro?.observe(spacerSentinelRef.current);
    // Content height changes (mode switch, late cards) move elements without a scroll event.
    const contentRo = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null;
    if (contentRef.current) contentRo?.observe(contentRef.current);
    return () => {
      pane.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
      contentRo?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [collapsedExtra, spacerCss, !!forecast]); // eslint-disable-line react-hooks/exhaustive-deps

  const onRefresh = useCallback(() => refresh(location.id), [refresh, location.id]);

  const openDay = useCallback(
    (dayIndex: number) => {
      if (preview) return;
      openSheet({ kind: 'dayDetail', locationId: location.id, dayIndex, mode: forecastMode });
    },
    [preview, openSheet, location.id, forecastMode],
  );
  const openToday = useCallback(() => openDay(0), [openDay]);
  const onModeChange = useCallback((m: ForecastMode) => setForecastMode(m), [setForecastMode]);
  const onOpenMap = useCallback(() => {
    openMap(forecastMode === 'wind' ? 'wind' : 'precipitation', location.id);
  }, [openMap, forecastMode, location.id]);

  // Hero values
  const tU = units.temperature;
  const temp = forecast ? toDisplayTemp(forecast.current.tempC, tU) : null;
  const range = forecast ? todayRange(forecast) : null;
  const condition = forecast?.current.conditionLabel ?? (entry?.status === 'error' ? 'Unavailable' : '');

  const rootStyle = {
    '--card-tint': theme.cardTint,
    '--card-tint-solid': theme.cardTintSolid,
    '--collapsed-hero-h': `calc(var(--safe-top-pad) + ${collapsedExtra}px)`,
    background: theme.bottom,
  } as CSSProperties;


  return (
    <div ref={rootRef} className="relative h-full w-full overflow-hidden text-white" style={rootStyle}>
      <SkyBackground theme={theme} nowMs={nowMs} />

      {/* measuring sentinel for --collapsed-hero-h in px */}
      <div ref={sentinelRef} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 w-0" style={{ height: 'var(--collapsed-hero-h)' }} />
      <div ref={spacerSentinelRef} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 w-0" style={{ height: spacerCss }} />

      {/* ---------------- Collapsing hero (sibling overlay, outside the mask) */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 z-30 px-4 text-center"
        style={{ paddingTop: `calc(var(--safe-top-pad) + ${(compactHero ? 12 : 24) + topOffset}px)` }}
      >
        <div
          style={{
            transform: compactHero
              ? 'translate3d(0, calc(var(--hero-y, 0px) * 0.35), 0)'
              : 'translate3d(0, var(--hero-y, 0px), 0)',
            willChange: 'transform',
          }}
        >
          {location.isMyLocation && (
            <div className={`mb-0.5 pl-[0.04em] font-semibold uppercase leading-[1.2] tracking-[0.04em] text-white text-shadow-soft ${compactHero ? 'text-[12px]' : 'text-[15px]'}`}>
              My Location
            </div>
          )}
          <div className={`flex items-center justify-center ${compactHero ? 'h-[30px]' : 'h-[39px]'}`}>
            <FitText
              as="h1"
              text={location.name}
              maxPx={compactHero ? 28 : 36}
              minPx={compactHero ? 17 : 20}
              maxLines={1}
              className="font-normal leading-[1.08] tracking-normal text-white text-shadow-hero"
            />
          </div>
          <div className="relative">
            <div
              className={`origin-top leading-[0.92] text-white text-shadow-temp ${
                compactHero ? 'my-0.5 text-[length:clamp(52px,13vh,64px)]' : 'my-0.5 text-[length:clamp(74px,22vw,94px)]'
              }`}
              style={{ opacity: 'var(--temp-o, 1)', transform: 'scale(var(--temp-s, 1))', ...HERO_TEMP_WEIGHT }}
            >
              {temp != null ? (
                <>
                  {/* Optical centering: keep ° inline with subtle left offset for non-negative temps
                      so the numeral+° center of visual mass aligns cleanly with city/condition/H-L. */}
                  <span
                    className="inline-block"
                    style={temp >= 0 ? { paddingLeft: '0.14em' } : undefined}
                    aria-hidden="true"
                  >
                    {temp < 0 ? <span className="mr-[-0.03em]">-</span> : null}
                    <span className="tracking-[-0.02em]">{Math.abs(temp)}</span>
                    <span className="tracking-normal">°</span>
                  </span>
                  <span className="sr-only">{`${temp} degrees`}</span>
                </>
              ) : entry?.status === 'error' ? (
                <>
                  <span className="inline-block opacity-80" aria-hidden="true">—</span>
                  <span className="sr-only">Unavailable</span>
                </>
              ) : (
                <span className={`inline-block rounded-2xl skeleton align-middle opacity-50 ${compactHero ? 'h-[54px] w-[54px]' : 'h-[78px] w-[78px]'}`} />
              )}
            </div>
            <div
              className={`truncate font-medium leading-[1.2] tracking-[-0.01em] text-white text-shadow-soft ${compactHero ? 'min-h-[21px] text-[17px]' : 'min-h-[25px] text-[21px]'}`}
              style={{ opacity: 'var(--cond-o, 1)' }}
            >
              {condition}
            </div>
            {range && (
              <div
                className={`mt-0.5 flex justify-center gap-[10px] font-medium leading-[1.2] tracking-[-0.01em] text-white tabular-nums text-shadow-soft ${compactHero ? 'text-[17px]' : 'text-[21px]'}`}
                style={{ opacity: 'var(--hl-o, 1)' }}
              >
                <span>H:{toDisplayTemp(range.maxC, tU)}°</span>
                <span>L:{toDisplayTemp(range.minC, tU)}°</span>
              </div>
            )}
            {/* compact subline `6° | Cloudy`, tucked directly below the city name */}
            <div
              className={`absolute inset-x-0 top-0.5 truncate font-medium leading-[1.2] tracking-[-0.01em] text-white/[0.92] tabular-nums text-shadow-soft ${compactHero ? 'text-[17px]' : 'text-[21px]'}`}
              style={{ opacity: 'var(--sub-o, 0)' }}
              aria-hidden="true"
            >
              {temp != null ? `${temp}°` : '—'}
              <span className="mx-1.5 opacity-45">|</span>
              {condition}
            </div>
          </div>
        </div>
      </div>

      {/* ---------------- Pull-to-refresh pill (own component: pulling never re-renders the slide) */}
      {!preview && (
        <PullToRefreshLayer enabled={active} onRefresh={onRefresh} paneRef={paneRef} contentRef={contentRef} />
      )}

      {/* ---------------- Vertical scroll pane (hero is a sibling overlay above it) */}
      <div
        ref={paneRef}
        className="no-scrollbar absolute inset-x-0 bottom-0 top-0 overflow-y-auto"
        style={{
          overflowX: 'clip',
          overscrollBehaviorY: 'contain',
          overflowAnchor: 'none',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <div ref={contentRef}>
          <div ref={spacerRef} aria-hidden="true" style={{ height: spacerCss }} />
          <div className="px-5 max-[389px]:px-3.5 min-[720px]:px-6">
            <div className="mx-auto w-full max-w-[540px] min-[720px]:max-w-[680px] min-[1024px]:max-w-[740px]">
              {forecast ? (
                <>
                  <WarningBanner
                    alerts={forecast.alerts}
                    timeZone={forecast.timezone}
                    hour12={resolveTimeFormat(units.timeFormat) === '12h'}
                    nowMs={nowMs}
                    onOpen={() => {
                      if (!preview) openSheet({ kind: 'warning', locationId: location.id });
                    }}
                  />
                  <HourlyCard
                    cardRef={hourlyRef}
                    forecast={forecast}
                    mode={forecastMode}
                    onModeChange={onModeChange}
                    nowMs={nowMs}
                    units={units}
                    onOpenDay={openToday}
                  />
                  <div className="mt-[10px]">
                    <DailyCard forecast={forecast} mode={forecastMode} nowMs={nowMs} units={units} onOpenDay={openDay} />
                  </div>
                  <div className="mt-[10px]">
                    <MapPreviewCard location={location} forecast={forecast} mode={forecastMode} onOpen={preview ? undefined : onOpenMap} />
                  </div>
                  <div className="mt-[10px]">
                    <Suspense fallback={<div className="min-h-[660px]" aria-hidden="true" />}>
                      <BentoGrid forecast={forecast} units={units} nowMs={nowMs} countryCode={location.countryCode} />
                    </Suspense>
                  </div>
                </>
              ) : entry?.status === 'error' ? (
                <div className="weather-card px-5 py-6 text-center">
                  <p className="text-[17px] font-semibold">Weather unavailable</p>
                  <p className="mt-1 text-[14px] text-white/70">{entry.error ?? 'Could not load the forecast.'}</p>
                  {!preview && (
                    <button
                      type="button"
                      onClick={() => void refresh(location.id)}
                      className="mt-4 rounded-full bg-white/15 px-4 py-2 text-[15px] font-medium active:bg-white/25"
                    >
                      Try again
                    </button>
                  )}
                </div>
              ) : (
                <div aria-busy="true" aria-label="Loading forecast">
                  <div className="h-[220px] rounded-[20px] skeleton" style={{ backgroundColor: 'var(--card-tint)' }} />
                  <div className="mt-[10px] h-[620px] rounded-[20px] skeleton" style={{ backgroundColor: 'var(--card-tint)' }} />
                </div>
              )}
            </div>
          </div>

          {/* ---------------- Footer & attribution */}
          {forecast && (
            <footer
              className="px-4 pt-5 text-center"
              style={{ paddingBottom: preview ? 'calc(var(--safe-bottom-pad) + 24px)' : 'calc(var(--safe-bottom-pad) + 92px)' }}
            >
              <p className="text-[13px] leading-snug text-white/75 tabular-nums [overflow-wrap:anywhere]">
                Weather for {location.name} ·{' '}
                {entry?.offline ? `Offline · ${formatRelative(forecast.fetchedAt, nowMs)}` : `Updated ${formatRelative(forecast.fetchedAt, nowMs).replace(/^Just now$/, 'just now')}`}
              </p>
              {preview ? (
                <p className="mt-2 text-[13px] text-white/70">Source: {forecast.providerLabel}</p>
              ) : (
                <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
                  <button
                    type="button"
                    onClick={() => openSheet({ kind: 'dataSource', locationId: location.id })}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.14] px-3 py-1.5 text-[13px] font-medium text-white active:bg-white/25"
                  >
                    <Database size={13} aria-hidden="true" />
                    Source: {forecast.providerLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => openSheet({ kind: 'compare', locationId: location.id })}
                    className="text-[13px] font-medium text-white/80 underline-offset-2 hover:underline"
                  >
                    Compare
                  </button>
                </div>
              )}
              {forecast.fallbackNote && <p className="mt-1.5 text-[12px] text-white/60">{forecast.fallbackNote}</p>}
              {forecast.attributionText && (
                <p className="mt-2 text-[12px] text-white/55">
                  {forecast.attributionUrl ? (
                    <a href={forecast.attributionUrl} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">
                      {forecast.attributionText}
                    </a>
                  ) : (
                    forecast.attributionText
                  )}
                </p>
              )}
              {!preview && (
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-[12px] text-white/45 tabular-nums">
                  <span>
                    {pwa.versionLabel}
                    {pwa.versionStatus === 'latest' && !pwa.updateAvailable ? ' · Latest' : ''}
                  </span>
                  {pwa.updateAvailable && (
                    <button
                      type="button"
                      disabled={pwa.updating}
                      onClick={pwa.applyUpdate}
                      className="rounded-full bg-emerald-500/30 px-2.5 py-0.5 text-[12px] font-medium text-emerald-100 active:bg-emerald-500/45 disabled:opacity-70"
                    >
                      {pwa.updating ? 'Updating…' : 'Update available'}
                    </button>
                  )}
                </div>
              )}
            </footer>
          )}
        </div>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------
// DetailPage — windowed horizontal scroll-snap pager + floating toolbar.
// ---------------------------------------------------------------------------

export function DetailPage() {
  const {
    locations,
    forecasts,
    activeLocationId,
    setActiveLocationId,
    ensureForecast,
    isWide,
    sidebarOpen,
    setSidebarOpen,
    setView,
    openMap,
    forecastMode,
    nowMs,
  } = useApp();

  const foundIndex = locations.findIndex((l) => l.id === activeLocationId);
  const activeIndex = foundIndex >= 0 ? foundIndex : 0;
  const pagerRef = useRef<HTMLDivElement | null>(null);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const programmaticTarget = useRef<number | null>(null);
  const programmaticTimer = useRef<number | null>(null);
  const settleTimer = useRef<number | null>(null);

  const clearProgrammatic = useCallback(() => {
    programmaticTarget.current = null;
    if (programmaticTimer.current) {
      window.clearTimeout(programmaticTimer.current);
      programmaticTimer.current = null;
    }
  }, []);

  // Make sure active±1 have full forecasts (deduped by the data layer).
  useEffect(() => {
    for (let d = -1; d <= 1; d++) {
      const loc = locations[activeIndex + d];
      if (loc) ensureForecast(loc.id, 'full');
    }
  }, [activeIndex, locations, ensureForecast]);

  // Keep the pager aligned with the active index (initial mount, dots, keyboard, sidebar).
  useLayoutEffect(() => {
    const el = pagerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    if (!w) return;
    const target = activeIndex * w;
    if (Math.abs(el.scrollLeft - target) < 2) return;
    const current = Math.round(el.scrollLeft / w);
    const near = Math.abs(current - activeIndex) === 1;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (near && !reduce) {
      programmaticTarget.current = activeIndex;
      if (programmaticTimer.current) window.clearTimeout(programmaticTimer.current);
      // Fallback in case WebKit drops `scrollend` or interrupts a smooth scroll.
      programmaticTimer.current = window.setTimeout(clearProgrammatic, 800);
      el.scrollTo({ left: target, behavior: 'smooth' });
    } else {
      clearProgrammatic();
      el.scrollTo({ left: target, behavior: 'auto' });
    }
  }, [activeIndex, locations.length, clearProgrammatic]);

  // Resize: snap back to the active slide without animation.
  useEffect(() => {
    const el = pagerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w) {
        clearProgrammatic();
        el.scrollTo({ left: activeIndexRef.current * w, behavior: 'auto' });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [clearProgrammatic]);

  const settle = useCallback(() => {
    const el = pagerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    if (!w) return;
    const idx = Math.max(0, Math.min(locations.length - 1, Math.round(el.scrollLeft / w)));
    if (programmaticTarget.current != null) {
      if (idx !== programmaticTarget.current && Math.abs(el.scrollLeft - programmaticTarget.current * w) > 3) return;
      clearProgrammatic();
    }
    if (Math.abs(el.scrollLeft - idx * w) > 3) return; // not settled yet
    const loc = locations[idx];
    if (loc && idx !== activeIndexRef.current) setActiveLocationId(loc.id);
  }, [locations, setActiveLocationId, clearProgrammatic]);

  useEffect(() => {
    const el = pagerRef.current;
    if (!el) return;
    const supportsScrollEnd = 'onscrollend' in window;
    const onScroll = () => {
      if (settleTimer.current) window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(settle, supportsScrollEnd ? 400 : 120);
    };
    const onEnd = () => {
      if (settleTimer.current) window.clearTimeout(settleTimer.current);
      settle();
    };
    // User gesture immediately cancels any in-flight programmatic smooth-scroll guard.
    el.addEventListener('pointerdown', clearProgrammatic, { passive: true });
    el.addEventListener('touchstart', clearProgrammatic, { passive: true });
    el.addEventListener('wheel', clearProgrammatic, { passive: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    if (supportsScrollEnd) el.addEventListener('scrollend', onEnd);
    return () => {
      el.removeEventListener('pointerdown', clearProgrammatic);
      el.removeEventListener('touchstart', clearProgrammatic);
      el.removeEventListener('wheel', clearProgrammatic);
      el.removeEventListener('scroll', onScroll);
      if (supportsScrollEnd) el.removeEventListener('scrollend', onEnd);
      if (settleTimer.current) window.clearTimeout(settleTimer.current);
      clearProgrammatic();
    };
  }, [settle, clearProgrammatic]);

  const names = useMemo(() => locations.map((l) => l.name), [locations]);
  const hasMyLocation = locations[0]?.isMyLocation ?? false;

  const onSelect = useCallback(
    (i: number) => {
      const loc = locations[i];
      if (loc) setActiveLocationId(loc.id);
    },
    [locations, setActiveLocationId],
  );
  const onMap = useCallback(() => {
    const loc = locations[activeIndex];
    openMap(forecastMode === 'wind' ? 'wind' : 'precipitation', loc?.id);
  }, [locations, activeIndex, openMap, forecastMode]);
  const onList = useCallback(() => {
    if (isWide) setSidebarOpen(true);
    else setView('list');
  }, [isWide, setSidebarOpen, setView]);

  // DetailPage provides the <main> landmark itself (App's split-view wrapper is a plain div).
  const Root = 'main';

  if (locations.length === 0) {
    return (
      <Root className="relative flex h-full w-full items-center justify-center px-8 text-center list-canvas">
        <div>
          <p className="text-[17px] text-white/85">No locations yet.</p>
          <button
            type="button"
            onClick={() => setView('list')}
            className="liquid-glass-pill mt-4 rounded-full px-5 py-2.5 text-[16px] font-medium text-white"
          >
            Open city list
          </button>
        </div>
      </Root>
    );
  }

  return (
    <Root className="relative h-full w-full overflow-hidden bg-[#2B3344]">
      <div
        ref={pagerRef}
        className="no-scrollbar flex h-full w-full overflow-x-auto overflow-y-hidden"
        style={{
          scrollSnapType: 'x mandatory',
          overscrollBehaviorX: 'contain',
          scrollbarWidth: 'none',
          WebkitOverflowScrolling: 'touch',
        }}
        role="region"
        aria-roledescription="carousel"
        aria-label="Locations"
      >
        {locations.map((loc, i) => {
          const mounted = Math.abs(i - activeIndex) <= 1;
          return (
            <div
              key={loc.id}
              className="relative h-full w-full shrink-0 grow-0 basis-full"
              style={{ scrollSnapAlign: 'start', scrollSnapStop: 'always' }}
              aria-hidden={i !== activeIndex}
              inert={i !== activeIndex ? true : undefined}
              role="group"
              aria-roledescription="slide"
              aria-label={`${loc.name}, ${i + 1} of ${locations.length}`}
            >
              {mounted ? (
                <CityDetail location={loc} entry={forecasts[loc.id]} active={i === activeIndex} />
              ) : (
                // Fast multi-page swipes pass slides outside the mounted window: paint their sky
                // gradient (cheap, static) instead of a blank slab.
                <div className="absolute inset-0" style={{ background: skyGradient(getSkyTheme(forecasts[loc.id]?.forecast ?? null, nowMs)) }} />
              )}
            </div>
          );
        })}
      </div>

      <BottomToolbar
        names={names}
        hasMyLocation={hasMyLocation}
        activeIndex={activeIndex}
        onSelect={onSelect}
        onMap={onMap}
        onList={onList}
        showList={!(isWide && sidebarOpen)}
      />
    </Root>
  );
}
