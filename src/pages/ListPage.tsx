import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Ellipsis, Loader2, MapPin, Mic, Search } from 'lucide-react';
import type { AppLocation, GeoResult } from '../types';
import { useApp } from '../state/AppContext';
import { useBackHandler } from '../utils/backNavigation';
import { usePullToRefresh } from '../hooks/usePullToRefresh';
import { CityCard } from '../components/CityCard';
import { findSavedMatch, getSpeechRecognition } from '../components/searchUtils';
import { computeAutoScrollVelocity, findReorderTarget, moveItemInOrder, type CardRect } from './listReorder';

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
  source: 'touch' | 'pointer';
  pointerId: number;
  startX: number;
  startY: number;
  startLeft: number;
  startTop: number;
  cardW: number;
  cardH: number;
  startScrollTop: number;
  lastX: number;
  lastY: number;
  initialOrder: string[];
  handleEl: HTMLElement | null;
  moved: boolean;
}

/**
 * Pure static layout rect of `el` relative to `container` (unaffected by CSS `transform`),
 * so FLIP animations and drag scaling never skew hit-testing or cause swap oscillation.
 */
function layoutRectInScroll(el: HTMLElement, container: HTMLElement | null): { left: number; top: number; width: number; height: number } {
  let left = 0;
  let top = 0;
  let cur: HTMLElement | null = el;
  while (cur && cur !== container) {
    left += cur.offsetLeft;
    top += cur.offsetTop;
    cur = cur.offsetParent as HTMLElement | null;
  }
  return { left, top, width: el.offsetWidth, height: el.offsetHeight };
}

function haptic(ms: number): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* ignore */
  }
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
  const flipRectsRef = useRef<Map<string, DOMRect> | null>(null);
  const flipTimersRef = useRef(new WeakMap<HTMLElement, number>());
  const autoScrollRafRef = useRef<number>(0);
  const lastDragEndedAtRef = useRef<number>(0);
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
    enabled: !editMode && !menuOpen && !search.open && !draggingId && locations.length > 0,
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
  const savedAppRef = useRef(savedApp);
  savedAppRef.current = savedApp;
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
      if (dragRef.current || Date.now() - lastDragEndedAtRef.current < 300) return;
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

  // ---- Tap-and-hold + edit-grip drag-reorder (with interruptible FLIP sibling glide & edge auto-scroll) ----
  const clearFlipTimer = useCallback((el: HTMLElement) => {
    const prev = flipTimersRef.current.get(el);
    if (prev !== undefined) {
      window.clearTimeout(prev);
      flipTimersRef.current.delete(el);
    }
  }, []);

  const applyDragTransform = useCallback(() => {
    const d = dragRef.current;
    if (!d) return;
    const el = itemEls.current.get(d.id);
    if (!el) return;
    const layout = layoutRectInScroll(el, scrollRef.current);
    const scrollDelta = (scrollRef.current?.scrollTop ?? 0) - d.startScrollTop;
    const tx = d.lastX - d.startX - (layout.left - d.startLeft);
    const ty = d.lastY - d.startY + scrollDelta - (layout.top - d.startTop);
    el.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(1.03)`;
  }, []);

  useLayoutEffect(() => {
    applyDragTransform();
    const prevRects = flipRectsRef.current;
    flipRectsRef.current = null;
    if (!prevRects || prevRects.size === 0) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    // 1. Reset any in-flight transforms on siblings so `cur` measures their true resting layout slot.
    const candidates: Array<{ el: HTMLDivElement; prev: DOMRect }> = [];
    for (const [id, prev] of prevRects) {
      const el = itemEls.current.get(id);
      if (!el) continue;
      clearFlipTimer(el);
      el.style.transition = 'none';
      el.style.transform = '';
      candidates.push({ el, prev });
    }
    if (candidates.length === 0) return;

    // 2. Measure true resting rects and invert each moved sibling back to its previous visual spot.
    const movedEls: HTMLDivElement[] = [];
    for (const { el, prev } of candidates) {
      const cur = el.getBoundingClientRect();
      const dx = prev.left - cur.left;
      const dy = prev.top - cur.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
        el.style.transition = '';
        continue;
      }
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      movedEls.push(el);
    }
    if (movedEls.length === 0) return;

    // 3. Force a single reflow so the inverted positions paint before playing the smooth glide to 0.
    void scrollRef.current?.offsetHeight;
    for (const el of movedEls) {
      el.style.transition = 'transform 240ms cubic-bezier(0.2, 0.9, 0.3, 1)';
      el.style.transform = '';
      const timer = window.setTimeout(() => {
        flipTimersRef.current.delete(el);
        if (dragRef.current?.id !== el.dataset.reorderId) el.style.transition = '';
      }, 260);
      flipTimersRef.current.set(el, timer);
    }
  }, [dragOrder, applyDragTransform, clearFlipTimer]);

  const runHitTest = useCallback(() => {
    const d = dragRef.current;
    if (!d) return;
    const sc = scrollRef.current;
    const order = dragOrderRef.current ?? d.initialOrder;
    const rects: CardRect[] = [];
    for (const id of order) {
      const el = itemEls.current.get(id);
      if (!el) continue;
      // Use static layout slots (unaffected by FLIP transforms) so gliding siblings never oscillate.
      const lr = layoutRectInScroll(el, sc);
      rects.push({ id, left: lr.left, right: lr.left + lr.width, top: lr.top, bottom: lr.top + lr.height });
    }
    const scrollDelta = (sc?.scrollTop ?? 0) - d.startScrollTop;
    const centerX = d.startLeft + d.cardW / 2 + (d.lastX - d.startX);
    const centerY = d.startTop + d.cardH / 2 + (d.lastY - d.startY) + scrollDelta;
    const targetIdx = findReorderTarget(d.id, centerX, centerY, order, rects);
    if (targetIdx === null) return;
    const next = moveItemInOrder(order, d.id, targetIdx);
    if (!next) return;

    // Snapshot siblings' current visual positions on screen so FLIP glides smoothly even mid-transition.
    const snap = new Map<string, DOMRect>();
    for (const id of order) {
      if (id === d.id) continue;
      const el = itemEls.current.get(id);
      if (el) snap.set(id, el.getBoundingClientRect());
    }
    flipRectsRef.current = snap;
    haptic(8);
    dragOrderRef.current = next;
    setDragOrder(next);
  }, []);

  const updateDragPosition = useCallback(
    (clientX: number, clientY: number) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.moved && Math.hypot(clientX - d.startX, clientY - d.startY) > 2) {
        d.moved = true;
        const el = itemEls.current.get(d.id);
        if (el) el.style.transition = 'none';
      }
      d.lastX = clientX;
      d.lastY = clientY;
      applyDragTransform();
      runHitTest();
    },
    [applyDragTransform, runHitTest],
  );

  // WebKit iOS & Android Chrome: prevent native scroll / PTR while dragging (capture phase).
  const preventTouchScroll = useCallback((e: TouchEvent) => {
    if (!dragRef.current) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
  }, []);

  const onDragTouchMove = useCallback(
    (e: TouchEvent) => {
      const d = dragRef.current;
      if (!d || d.source !== 'touch') return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      let match: Touch | null = null;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === d.pointerId) {
          match = e.touches[i];
          break;
        }
      }
      if (!match && e.touches.length > 0) match = e.touches[0];
      if (match) updateDragPosition(match.clientX, match.clientY);
    },
    [updateDragPosition],
  );

  const onDragPointerMove = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.source !== 'pointer' || e.pointerId !== d.pointerId) return;
      if (e.cancelable) e.preventDefault();
      updateDragPosition(e.clientX, e.clientY);
    },
    [updateDragPosition],
  );

  const onDragPointerEndRef = useRef<(e: PointerEvent) => void>(() => {});
  const onDragTouchEndRef = useRef<(e: TouchEvent) => void>(() => {});

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
  }, []);

  const finishDrag = useCallback(
    (commit: boolean) => {
      const d = dragRef.current;
      if (!d) return;
      stopAutoScroll();
      window.removeEventListener('pointermove', onDragPointerMove);
      window.removeEventListener('pointerup', onDragPointerEndRef.current);
      window.removeEventListener('pointercancel', onDragPointerEndRef.current);
      window.removeEventListener('touchmove', preventTouchScroll, true);
      window.removeEventListener('touchmove', onDragTouchMove, true);
      window.removeEventListener('touchend', onDragTouchEndRef.current);
      window.removeEventListener('touchcancel', onDragTouchEndRef.current);
      try {
        d.handleEl?.releasePointerCapture?.(d.pointerId);
      } catch {
        /* ignore */
      }
      const el = itemEls.current.get(d.id);
      if (el) {
        clearFlipTimer(el);
        el.style.transition = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = '';
        const timer = window.setTimeout(() => {
          flipTimersRef.current.delete(el);
          el.style.transition = '';
        }, 220);
        flipTimersRef.current.set(el, timer);
      }
      const final = dragOrderRef.current;
      dragRef.current = null;
      dragOrderRef.current = null;
      flipRectsRef.current = null;
      lastDragEndedAtRef.current = Date.now();
      setDraggingId(null);
      setDragOrder(null);
      if (commit && final && final.join('|') !== d.initialOrder.join('|')) reorderRef.current(final);
    },
    [clearFlipTimer, onDragPointerMove, onDragTouchMove, preventTouchScroll, stopAutoScroll],
  );

  const onDragPointerEnd = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.source !== 'pointer' || e.pointerId !== d.pointerId) return;
      finishDrag(e.type !== 'pointercancel');
    },
    [finishDrag],
  );
  onDragPointerEndRef.current = onDragPointerEnd;

  const onDragTouchEnd = useCallback(
    (e: TouchEvent) => {
      const d = dragRef.current;
      if (!d || d.source !== 'touch') return;
      let ended = e.touches.length === 0;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === d.pointerId) {
          ended = true;
          break;
        }
      }
      if (ended) finishDrag(e.type !== 'touchcancel');
    },
    [finishDrag],
  );
  onDragTouchEndRef.current = onDragTouchEnd;

  useEffect(() => {
    if ((menuOpen || search.open) && dragRef.current) finishDrag(false);
  }, [menuOpen, search.open, finishDrag]);

  useEffect(
    () => () => {
      stopAutoScroll();
      window.removeEventListener('pointermove', onDragPointerMove);
      window.removeEventListener('pointerup', onDragPointerEndRef.current);
      window.removeEventListener('pointercancel', onDragPointerEndRef.current);
      window.removeEventListener('touchmove', preventTouchScroll, true);
      window.removeEventListener('touchmove', onDragTouchMove, true);
      window.removeEventListener('touchend', onDragTouchEndRef.current);
      window.removeEventListener('touchcancel', onDragTouchEndRef.current);
    },
    [clearFlipTimer, onDragPointerMove, onDragTouchMove, preventTouchScroll, stopAutoScroll],
  );

  const beginDrag = useCallback(
    (
      id: string,
      opts: {
        source: 'touch' | 'pointer';
        pointerId: number;
        clientX: number;
        clientY: number;
        handleEl: HTMLElement | null;
      },
    ) => {
      const currentSaved = savedAppRef.current;
      if (dragRef.current || currentSaved.length < 2) return;
      const el = itemEls.current.get(id);
      if (!el) return;
      setSwipeOpenId(null);
      haptic(15);
      const initialOrder = currentSaved.map((l) => l.id);
      const layout = layoutRectInScroll(el, scrollRef.current);
      clearFlipTimer(el);
      dragRef.current = {
        id,
        source: opts.source,
        pointerId: opts.pointerId,
        startX: opts.clientX,
        startY: opts.clientY,
        startLeft: layout.left,
        startTop: layout.top,
        cardW: layout.width,
        cardH: layout.height,
        startScrollTop: scrollRef.current?.scrollTop ?? 0,
        lastX: opts.clientX,
        lastY: opts.clientY,
        initialOrder,
        handleEl: opts.handleEl,
        moved: false,
      };
      // Smooth quick lift animation when picked up; switches to `transition: none` on first move.
      el.style.transition = 'transform 140ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translate3d(0, 0, 0) scale(1.03)';
      dragOrderRef.current = initialOrder;
      setDraggingId(id);
      setDragOrder(initialOrder);

      if (opts.source === 'touch') {
        window.addEventListener('touchmove', onDragTouchMove, { passive: false, capture: true });
        window.addEventListener('touchend', onDragTouchEndRef.current);
        window.addEventListener('touchcancel', onDragTouchEndRef.current);
      } else {
        window.addEventListener('pointermove', onDragPointerMove, { passive: false });
        window.addEventListener('pointerup', onDragPointerEndRef.current);
        window.addEventListener('pointercancel', onDragPointerEndRef.current);
        window.addEventListener('touchmove', preventTouchScroll, { passive: false, capture: true });
      }

      // Continuous edge auto-scroll while holding a card near the top/bottom of the list.
      const tickAutoScroll = () => {
        const d = dragRef.current;
        if (!d) {
          autoScrollRafRef.current = 0;
          return;
        }
        const sc = scrollRef.current;
        if (sc) {
          const r = sc.getBoundingClientRect();
          const v = computeAutoScrollVelocity(d.lastY, r.top, r.bottom);
          if (v !== 0) {
            const prevTop = sc.scrollTop;
            sc.scrollTop += v;
            if (sc.scrollTop !== prevTop) {
              applyDragTransform();
              runHitTest();
            }
          }
        }
        autoScrollRafRef.current = requestAnimationFrame(tickAutoScroll);
      };
      autoScrollRafRef.current = requestAnimationFrame(tickAutoScroll);
    },
    [applyDragTransform, clearFlipTimer, onDragPointerMove, onDragTouchMove, preventTouchScroll, runHitTest],
  );

  const startDrag = useCallback(
    (id: string, e: ReactPointerEvent<HTMLElement>) => {
      if (!editMode || dragRef.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const handleEl = e.currentTarget;
      try {
        handleEl.setPointerCapture?.(e.pointerId);
      } catch {
        /* ignore */
      }
      beginDrag(id, {
        source: 'pointer',
        pointerId: e.pointerId,
        clientX: e.clientX,
        clientY: e.clientY,
        handleEl,
      });
    },
    [editMode, beginDrag],
  );

  const startLongPressDrag = useCallback(
    (id: string, info: { source: 'touch' | 'pointer'; id: number; clientX: number; clientY: number }) => {
      if (menuOpen || search.open) return;
      beginDrag(id, {
        source: info.source,
        pointerId: info.id,
        clientX: info.clientX,
        clientY: info.clientY,
        handleEl: null,
      });
    },
    [menuOpen, search.open, beginDrag],
  );

  // ---- Render helpers ----
  const canReorderAny = savedApp.length > 1;
  const renderCard = (loc: AppLocation, index: number) => {
    const reorderable = !loc.isMyLocation && canReorderAny;
    const isDragging = draggingId === loc.id;
    return (
      <div
        key={loc.id}
        data-reorder-id={loc.id}
        ref={(el) => {
          if (el) itemEls.current.set(loc.id, el);
          else itemEls.current.delete(loc.id);
        }}
        className="relative"
        style={{
          zIndex: isDragging ? 30 : undefined,
          willChange: draggingId !== null ? 'transform' : undefined,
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
          onDragHandlePointerDown={!loc.isMyLocation ? (e) => startDrag(loc.id, e) : undefined}
          onLongPressDragStart={reorderable ? (info) => startLongPressDrag(loc.id, info) : undefined}
          dragging={isDragging}
          dimmed={draggingId !== null && !isDragging}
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
                disabled={pwa.updating}
                onClick={pwa.applyUpdate}
                className="flex h-9 items-center rounded-full border border-white/20 bg-emerald-500/85 px-3.5 text-[15px] font-semibold text-white shadow-[0_6px_18px_rgba(0,0,0,0.25)] active:scale-95 disabled:opacity-75"
              >
                {pwa.updating ? 'Updating…' : 'Update'}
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
                <p className="mt-2.5 px-1 text-[13px] text-white/65">Hold any card or drag ≡ to reorder. Tap the red button to delete.</p>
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
