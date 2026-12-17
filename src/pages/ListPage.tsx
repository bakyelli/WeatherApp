import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Ellipsis, Loader2, MapPin, Mic, Search } from 'lucide-react';
import type { AppLocation, GeoResult } from '../types';
import { useApp } from '../state/AppContext';
import { useBackHandler } from '../utils/backNavigation';
import { usePullToRefresh } from '../hooks/usePullToRefresh';
import { CityCard } from '../components/CityCard';
import { findSavedMatch, getSpeechRecognition } from '../components/searchUtils';

// Lazy-loaded: only rendered when the user opens the overflow menu or search (~4.6 KB gz saved on initial load).
const ListMenu = lazy(() => import('../components/ListMenu').then((m) => ({ default: m.ListMenu })));
const SearchOverlay = lazy(() => import('../components/SearchOverlay').then((m) => ({ default: m.SearchOverlay })));

export interface ListPageProps {
  variant: 'page' | 'sidebar';
}

/** 1-tap starter cities (spec §14.2 / IMG_0087). */
const STARTER_CITIES: GeoResult[] = [
  { id: 2660310, name: 'Herrliberg', admin1: 'Zurich', country: 'Switzerland', countryCode: 'CH', lat: 47.29042, lon: 8.61469, timezone: 'Europe/Zurich', featureCode: 'PPL' },
  { id: 311046, name: 'Izmir', admin1: 'İzmir', country: 'Türkiye', countryCode: 'TR', lat: 38.41273, lon: 27.13838, timezone: 'Europe/Istanbul', featureCode: 'PPLA' },
  { id: 745044, name: 'Istanbul', admin1: 'Istanbul', country: 'Türkiye', countryCode: 'TR', lat: 41.01384, lon: 28.94966, timezone: 'Europe/Istanbul', featureCode: 'PPLA' },
  { id: 5128581, name: 'New York', admin1: 'New York', country: 'United States', countryCode: 'US', lat: 40.71427, lon: -74.00597, timezone: 'America/New_York', featureCode: 'PPL' },
  { id: 3128760, name: 'Barcelona', admin1: 'Catalonia', country: 'Spain', countryCode: 'ES', lat: 41.38879, lon: 2.15899, timezone: 'Europe/Madrid', featureCode: 'PPLA' },
  { id: 5375480, name: 'Mountain View', admin1: 'California', country: 'United States', countryCode: 'US', lat: 37.38605, lon: -122.08385, timezone: 'America/Los_Angeles', featureCode: 'PPL' },
  { id: 5391959, name: 'San Francisco', admin1: 'California', country: 'United States', countryCode: 'US', lat: 37.77493, lon: -122.41942, timezone: 'America/Los_Angeles', featureCode: 'PPLA2' },
];

const CANVAS_BG = 'linear-gradient(180deg, #48505B 0%, #464E58 100%)';

interface DragState {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  startLeft: number;
  startTop: number;
  startScrollTop: number;
  lastX: number;
  lastY: number;
  initialOrder: string[];
  handleEl: HTMLElement | null;
}

/**
 * City List (spec §5.2, IMG_0087): slate canvas, live mini-sky cards, edit mode with
 * drag-reorder, swipe-to-delete, floating glass search pill, `...` overflow menu.
 * `variant="sidebar"` renders inside the ≥1024px split view.
 */
export function ListPage({ variant }: ListPageProps) {
  const app = useApp();
  const {
    locations,
    savedLocations,
    forecasts,
    ensureForecast,
    settings,
    updateSettings,
    nowMs,
    geo,
    refresh,
    setView,
    activeLocationId,
    setActiveLocationId,
    editMode,
    setEditMode,
    addLocation,
    removeLocation,
    reorderLocations,
    showToast,
    pwa,
  } = app;

  const isSidebar = variant === 'sidebar';
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState<{ open: boolean; voice: boolean }>({ open: false, voice: false });
  const [swipeOpenId, setSwipeOpenId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const itemEls = useRef(new Map<string, HTMLDivElement>());
  const dragRef = useRef<DragState | null>(null);
  const dragOrderRef = useRef<string[] | null>(null);
  const reorderRef = useRef(reorderLocations);
  reorderRef.current = reorderLocations;
  const hasSpeech = useMemo(() => getSpeechRecognition() != null, []);

  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const closeSearch = useCallback(() => setSearch({ open: false, voice: false }), []);

  // ---- Back navigation (list view priority 10 is registered by AppContext) ----
  // Registered here (not inside the lazy ListMenu/SearchOverlay chunks) so Back while a chunk
  // loads closes the overlay instead of popping the list behind it.
  useBackHandler(editMode, () => setEditMode(false), 20);
  useBackHandler(search.open, closeSearch, 20);
  useBackHandler(menuOpen, closeMenu, 50);

  // ---- Pull-to-refresh on the list scroll pane ----
  const ptr = usePullToRefresh({
    enabled: !editMode && !menuOpen && !search.open && locations.length > 0,
    onRefresh: () => refresh(),
    scrollRef,
  });

  // Leaving edit mode or opening the menu/search closes any revealed swipe action.
  useEffect(() => {
    setSwipeOpenId(null);
  }, [editMode, menuOpen, search.open]);

  // ---- Forecast summaries for every card ----
  const locationIdsKey = locations.map((l) => l.id).join('|');
  useEffect(() => {
    for (const l of locations) ensureForecast(l.id, 'summary');
  }, [locationIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Display order ----
  const myLocation = locations.find((l) => l.isMyLocation) ?? null;
  const savedApp = useMemo(() => locations.filter((l) => !l.isMyLocation), [locations]);
  const orderedSaved = useMemo<AppLocation[]>(() => {
    if (!dragOrder) return savedApp;
    const byId = new Map(savedApp.map((l) => [l.id, l]));
    const out: AppLocation[] = [];
    for (const id of dragOrder) {
      const l = byId.get(id);
      if (l) out.push(l);
    }
    for (const l of savedApp) if (!dragOrder.includes(l.id)) out.push(l);
    return out;
  }, [savedApp, dragOrder]);
  const savedIds = useMemo(() => orderedSaved.map((l) => l.id), [orderedSaved]);

  // A city added from search lands at the bottom of a long list: bring its card into view.
  const prevSavedIdsRef = useRef<string[] | null>(null);
  useEffect(() => {
    const prev = prevSavedIdsRef.current;
    prevSavedIdsRef.current = savedIds;
    if (!prev || seeding || dragOrder) return;
    const added = savedIds.filter((id) => !prev.includes(id));
    if (added.length !== 1) return;
    const raf = requestAnimationFrame(() => {
      const el = itemEls.current.get(added[0]);
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    });
    return () => cancelAnimationFrame(raf);
  }, [savedIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Actions ----
  const openCity = useCallback(
    (id: string) => {
      setActiveLocationId(id);
      if (variant === 'page') setView('detail');
    },
    [setActiveLocationId, setView, variant],
  );

  const moveBy = (id: string, delta: number) => {
    const ids = savedApp.map((l) => l.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorderLocations(ids);
  };

  const addStarterCities = async () => {
    if (seeding) return;
    setSeeding(true);
    let added = 0;
    try {
      for (const city of STARTER_CITIES) {
        if (findSavedMatch(city, savedLocations)) continue;
        // Skip a starter city that is already shown as My Location (e.g. Herrliberg in IMG_0087).
        if (myLocation && Math.abs(myLocation.lat - city.lat) < 0.09 && Math.abs(myLocation.lon - city.lon) < 0.13) continue;
        await addLocation(city);
        added++;
      }
      if (added > 0) showToast(`Added ${added} cities`);
    } catch {
      showToast('Some cities could not be added. Please try again.');
    } finally {
      setSeeding(false);
    }
  };

  // ---- Pointer drag-reorder (edit mode) ----
  const applyDragTransform = useCallback(() => {
    const d = dragRef.current;
    if (!d) return;
    const el = itemEls.current.get(d.id);
    if (!el) return;
    const scrollDelta = (scrollRef.current?.scrollTop ?? 0) - d.startScrollTop;
    const tx = d.lastX - d.startX - (el.offsetLeft - d.startLeft);
    const ty = d.lastY - d.startY + scrollDelta - (el.offsetTop - d.startTop);
    el.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(1.02)`;
  }, []);

  useLayoutEffect(() => {
    applyDragTransform();
  }, [dragOrder, applyDragTransform]);

  // WebKit iOS may ignore preventDefault on pointermove; also block touchmove while dragging.
  const onDragTouchMove = useCallback((e: TouchEvent) => {
    if (dragRef.current && e.cancelable) e.preventDefault();
  }, []);

  const onDragMove = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      if (e.cancelable) e.preventDefault();
      d.lastX = e.clientX;
      d.lastY = e.clientY;

      // Auto-scroll near the edges (before updating transform so the card tracks the finger).
      const sc = scrollRef.current;
      if (sc) {
        const r = sc.getBoundingClientRect();
        if (e.clientY < r.top + 70) sc.scrollTop -= 10;
        else if (e.clientY > r.bottom - 110) sc.scrollTop += 10;
      }
      applyDragTransform();

      // Hit-test the other cards; only commit state when the order actually changes.
      const order = dragOrderRef.current ?? d.initialOrder;
      for (const id of order) {
        if (id === d.id) continue;
        const el = itemEls.current.get(id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
          const next = order.filter((x) => x !== d.id);
          next.splice(order.indexOf(id), 0, d.id);
          dragOrderRef.current = next;
          setDragOrder(next);
          break;
        }
      }
    },
    [applyDragTransform],
  );

  const onDragEndRef = useRef<(e: PointerEvent) => void>(() => {});

  const finishDrag = useCallback(
    (commit: boolean) => {
      const d = dragRef.current;
      if (!d) return;
      window.removeEventListener('pointermove', onDragMove);
      window.removeEventListener('pointerup', onDragEndRef.current);
      window.removeEventListener('pointercancel', onDragEndRef.current);
      window.removeEventListener('touchmove', onDragTouchMove);
      try {
        d.handleEl?.releasePointerCapture?.(d.pointerId);
      } catch {
        /* ignore */
      }
      const el = itemEls.current.get(d.id);
      if (el) {
        el.style.transition = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = '';
        window.setTimeout(() => {
          el.style.transition = '';
        }, 220);
      }
      const final = dragOrderRef.current;
      dragRef.current = null;
      dragOrderRef.current = null;
      setDraggingId(null);
      setDragOrder(null);
      if (commit && final && final.join('|') !== d.initialOrder.join('|')) reorderRef.current(final);
    },
    [onDragMove, onDragTouchMove],
  );

  const onDragEnd = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      finishDrag(e.type !== 'pointercancel');
    },
    [finishDrag],
  );
  onDragEndRef.current = onDragEnd;

  useEffect(() => {
    if (!editMode && dragRef.current) finishDrag(false);
  }, [editMode, finishDrag]);

  useEffect(
    () => () => {
      window.removeEventListener('pointermove', onDragMove);
      window.removeEventListener('pointerup', onDragEnd);
      window.removeEventListener('pointercancel', onDragEnd);
      window.removeEventListener('touchmove', onDragTouchMove);
    },
    [onDragMove, onDragEnd, onDragTouchMove],
  );

  const startDrag = (id: string, e: ReactPointerEvent<HTMLElement>) => {
    if (!editMode || dragRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = itemEls.current.get(id);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const handleEl = e.currentTarget;
    try {
      handleEl.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current = {
      id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: el.offsetLeft,
      startTop: el.offsetTop,
      startScrollTop: scrollRef.current?.scrollTop ?? 0,
      lastX: e.clientX,
      lastY: e.clientY,
      initialOrder: savedApp.map((l) => l.id),
      handleEl,
    };
    el.style.transition = 'none';
    dragOrderRef.current = savedApp.map((l) => l.id);
    setDraggingId(id);
    setDragOrder(dragOrderRef.current);
    window.addEventListener('pointermove', onDragMove, { passive: false });
    window.addEventListener('pointerup', onDragEnd);
    window.addEventListener('pointercancel', onDragEnd);
    window.addEventListener('touchmove', onDragTouchMove, { passive: false });
  };

  // ---- Render helpers ----
  const renderCard = (loc: AppLocation, index: number) => {
    const reorderable = !loc.isMyLocation;
    const isDragging = draggingId === loc.id;
    return (
      <div
        key={loc.id}
        ref={(el) => {
          if (el) itemEls.current.set(loc.id, el);
          else itemEls.current.delete(loc.id);
        }}
        className="relative"
        style={{
          zIndex: isDragging ? 20 : undefined,
          // Keep scrollIntoView targets clear of the floating search pill.
          scrollMarginBottom: 'calc(var(--safe-bottom-pad) + 80px)',
          scrollMarginTop: 'calc(var(--safe-top-pad) + 8px)',
        }}
      >
        <CityCard
          location={loc}
          entry={forecasts[loc.id]}
          nowMs={nowMs}
          units={settings.units}
          active={isSidebar && loc.id === activeLocationId}
          editMode={editMode}
          swipeOpen={swipeOpenId === loc.id}
          onSwipeOpenChange={(open) => setSwipeOpenId(open ? loc.id : null)}
          onOpen={() => {
            setSwipeOpenId(null);
            openCity(loc.id);
          }}
          onDelete={() => {
            setSwipeOpenId(null);
            removeLocation(loc.id);
          }}
          onMoveUp={reorderable && index > 0 ? () => moveBy(loc.id, -1) : undefined}
          onMoveDown={reorderable && index < savedIds.length - 1 ? () => moveBy(loc.id, 1) : undefined}
          onDragHandlePointerDown={reorderable ? (e) => startDrag(loc.id, e) : undefined}
          dragging={isDragging}
          showAlerts={settings.notificationsEnabled}
        />
      </div>
    );
  };

  const showLocationPrompt =
    settings.useMyLocation && !myLocation && (geo.status === 'prompt' || geo.status === 'idle');
  const isEmpty = savedLocations.length === 0;

  const gridClass = isSidebar
    ? 'grid grid-cols-1 gap-3 px-3'
    : 'mx-auto grid max-w-4xl grid-cols-1 gap-3 px-4 max-[389px]:px-3.5 min-[720px]:grid-cols-2 min-[720px]:gap-3.5 min-[720px]:px-6';

  const Root = isSidebar ? 'div' : 'main';

  return (
    <Root
      className={`relative w-full overflow-hidden text-white ${isSidebar ? 'h-full border-r border-white/10' : 'h-[100dvh]'}`}
      style={{ background: isSidebar ? 'linear-gradient(180deg, rgba(64,72,84,0.96) 0%, rgba(58,65,76,0.96) 100%)' : CANVAS_BG }}
      aria-label={isSidebar ? undefined : 'City list'}
      data-list-root
    >
      <div
        ref={scrollRef}
        className="absolute inset-0 overflow-y-auto overscroll-y-contain"
        style={{ overflowX: 'clip', WebkitOverflowScrolling: 'touch' }}
        onScroll={() => {
          if (swipeOpenId) setSwipeOpenId(null);
          if (dragRef.current) applyDragTransform();
        }}
      >
        {/* Pull-to-refresh spacer */}
        <div
          aria-hidden="true"
          style={{
            height: ptr.isRefreshing ? 48 : ptr.pullDistance,
            transition: ptr.isPulling ? 'none' : 'height 200ms ease-out',
          }}
        />
        {/* Header (div, not <header>, so it doesn't emit a nested banner landmark inside <main>/<aside>) */}
        <div
          className={`flex items-center justify-between gap-3 ${isSidebar ? 'px-4' : 'mx-auto max-w-4xl px-5 min-[720px]:px-7'}`}
          style={{ paddingTop: 'calc(var(--safe-top-pad) + 4px)', paddingBottom: 14 }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[36px] font-bold leading-[1.1] tracking-[-0.025em] text-white">Weather</h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {pwa.updateAvailable && !editMode && (
              <button
                type="button"
                onClick={pwa.applyUpdate}
                className="flex h-9 items-center rounded-full border border-white/20 bg-emerald-500/85 px-3.5 text-[15px] font-semibold text-white shadow-[0_6px_18px_rgba(0,0,0,0.25)] active:scale-95"
              >
                Update
              </button>
            )}
            {editMode ? (
              <button
                type="button"
                onClick={() => setEditMode(false)}
                className="liquid-glass-pill flex h-11 items-center rounded-full px-[18px] text-[17px] font-semibold text-white active:scale-95"
              >
                Done
              </button>
            ) : (
              <button
                type="button"
                aria-label="More options"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(true)}
                className="liquid-glass-pill flex h-11 w-11 items-center justify-center rounded-full text-white active:scale-95"
              >
                <Ellipsis size={24} strokeWidth={2.6} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Cards */}
        <div style={{ paddingBottom: 'calc(var(--safe-bottom-pad) + 96px)' }}>
          <div className={gridClass}>
            {myLocation && renderCard(myLocation, -1)}
            {showLocationPrompt && (
              <button
                type="button"
                onClick={geo.request}
                className="flex h-[124px] w-full items-center gap-3.5 rounded-[20px] border border-dashed border-white/20 bg-white/[0.05] px-4 text-left active:bg-white/10"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10">
                  <MapPin size={20} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[18px] font-semibold leading-tight">Turn on Location</span>
                  <span className="mt-1 block text-[14px] leading-snug text-white/65">
                    Show the weather where you are as your first card.
                  </span>
                </span>
              </button>
            )}
            {orderedSaved.map((loc, i) => renderCard(loc, i))}
          </div>

          {isEmpty && (
            <div className={`${isSidebar ? 'px-4' : 'mx-auto max-w-md px-6'} mt-8 text-center`}>
              <p className="text-[17px] font-semibold text-white/90">No saved cities yet</p>
              <p className="mt-1.5 text-[15px] leading-snug text-white/60">
                Search for a city or airport with the search bar below, or start with a few favourites.
              </p>
              <button
                type="button"
                onClick={addStarterCities}
                disabled={seeding}
                className="liquid-glass-pill mt-5 inline-flex h-11 items-center rounded-full px-5 text-[16px] font-semibold text-white active:scale-95 disabled:opacity-60"
              >
                {seeding ? 'Adding…' : 'Add starter cities'}
              </button>
              <p className="mt-2.5 text-[13px] leading-snug text-white/62">
                Herrliberg, Izmir, Istanbul, New York, Barcelona, Mountain View, San Francisco
              </p>
            </div>
          )}

          {editMode && (
            <div className={`${isSidebar ? 'px-3' : 'mx-auto max-w-4xl px-4 min-[720px]:px-6'} mt-5`}>
              <label className="flex min-h-12 items-center justify-between gap-3 rounded-[16px] bg-white/[0.07] px-4">
                <span className="text-[16px] font-medium">Show My Location</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={settings.useMyLocation}
                  onChange={(e) => updateSettings({ useMyLocation: e.target.checked })}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className="relative h-[31px] w-[51px] shrink-0 rounded-full bg-white/20 transition-colors peer-checked:bg-[#34C759] peer-focus-visible:ring-2 peer-focus-visible:ring-white/80 after:absolute after:left-[2px] after:top-[2px] after:h-[27px] after:w-[27px] after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5"
                />
              </label>
              {savedIds.length > 1 && (
                <p className="mt-2.5 px-1 text-[13px] text-white/65">Drag ≡ to reorder. Tap the red button to delete.</p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Pull-to-refresh spinner pill */}
      {(ptr.pullDistance > 0 || ptr.isRefreshing) && (
        <div
          className="pointer-events-none absolute inset-x-0 z-30 flex justify-center"
          style={{ top: 'var(--safe-top-pad)' }}
          role="status"
          aria-label={ptr.isRefreshing ? 'Refreshing forecasts' : undefined}
        >
          <span
            className="liquid-glass-pill flex h-9 w-9 items-center justify-center rounded-full"
            style={{ opacity: ptr.isRefreshing ? 1 : Math.min(1, ptr.pullDistance / 62) }}
          >
            <Loader2
              size={18}
              aria-hidden="true"
              className={ptr.isRefreshing ? 'animate-spin' : ''}
              style={ptr.isRefreshing ? undefined : { transform: `rotate(${ptr.pullDistance * 4}deg)` }}
            />
          </span>
        </div>
      )}

      {/* Bottom gradient scrim */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 z-30"
        style={{
          height: 112,
          background: isSidebar
            ? 'linear-gradient(to top, rgba(52,59,70,0.92) 0%, rgba(52,59,70,0) 100%)'
            : 'linear-gradient(to top, rgba(38,44,54,0.88) 0%, rgba(38,44,54,0) 100%)',
        }}
        aria-hidden="true"
      />

      {/* Floating search pill */}
      {!editMode && (
        <div
          className={`absolute z-40 ${isSidebar ? 'inset-x-4' : 'inset-x-7 max-[389px]:inset-x-5'}`}
          style={{ bottom: 'calc(var(--safe-bottom-pad) + 8px)' }}
        >
          <div className="liquid-glass-search mx-auto flex h-12 w-full items-center rounded-full min-[720px]:max-w-[460px]">
            <button
              type="button"
              onClick={() => setSearch({ open: true, voice: false })}
              className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-full pl-4 pr-2 text-left"
              aria-label="Search for a city or airport"
            >
              <Search size={19} className="shrink-0 text-white" aria-hidden="true" />
              <span className="truncate text-[17px] text-white/[0.52]">Search for a city or airport</span>
            </button>
            {hasSpeech && (
              <button
                type="button"
                aria-label="Search by voice"
                onClick={() => setSearch({ open: true, voice: true })}
                className="mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white active:bg-white/10"
              >
                <Mic size={19} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      <Suspense fallback={null}>
        {menuOpen && <ListMenu open={menuOpen} onClose={closeMenu} position={isSidebar ? 'absolute' : 'fixed'} />}
        {search.open && <SearchOverlay open={search.open} startWithVoice={search.voice} onClose={closeSearch} />}
      </Suspense>
    </Root>
  );
}
