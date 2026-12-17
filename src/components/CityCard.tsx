import { memo, useEffect, useMemo, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import type { AppLocation, ForecastEntry, UnitPreferences } from '../types';
import { CityCardSky } from './sky/CityCardSky';
import { WarningTriangleIcon } from './icons/WeatherIcons';
import { getSkyTheme } from '../utils/skyTheme';
import { formatClock } from '../utils/time';
import { toDisplayTemp } from '../utils/units';
import { todayRange } from '../utils/forecastCharts';
import { precipOutlook } from '../utils/outlook';
import { cardPrecipHint } from './searchUtils';

export { cardPrecipHint };

/** Width of the revealed swipe-to-delete action (spec §3.3). */
const SWIPE_REVEAL_PX = 80;
const SWIPE_LOCK_PX = 16;

export interface CityCardProps {
  location: AppLocation;
  entry: ForecastEntry | undefined;
  nowMs: number;
  units: UnitPreferences;
  /** Highlight ring (sidebar split view: currently shown in the detail pane). */
  active?: boolean;
  editMode: boolean;
  /** Swipe-to-delete reveal state (controlled so only one card is open at a time). */
  swipeOpen: boolean;
  onSwipeOpenChange(open: boolean): void;
  onOpen(): void;
  onDelete(): void;
  /** Edit-mode reorder controls (undefined = not reorderable, e.g. My Location). */
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDragHandlePointerDown?: (e: ReactPointerEvent<HTMLElement>) => void;
  /** True while this card is being dragged in edit mode. */
  dragging?: boolean;
  /** Settings → Notifications → "Severe weather banners". When false the warning line is hidden. */
  showAlerts?: boolean;
}

/** Red minus-circle used in Edit List mode. */
function MinusCircle() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#FF453A" />
      <rect x="6.5" y="10.75" width="11" height="2.5" rx="1.25" fill="#fff" />
    </svg>
  );
}

/** `≡` grip for drag reorder. */
function Grip() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <rect x="3" y="5.5" width="16" height="2" rx="1" fill="currentColor" />
      <rect x="3" y="10" width="16" height="2" rx="1" fill="currentColor" />
      <rect x="3" y="14.5" width="16" height="2" rx="1" fill="currentColor" />
    </svg>
  );
}

const TEXT_SHADOW_CITY = '0 1px 4px rgba(0,0,0,0.28)';
const TEXT_SHADOW_TEMP = '0 1px 6px rgba(0,0,0,0.24)';

function CityCardImpl({
  location,
  entry,
  nowMs,
  units,
  active = false,
  editMode,
  swipeOpen,
  onSwipeOpenChange,
  onOpen,
  onDelete,
  onMoveUp,
  onMoveDown,
  onDragHandlePointerDown,
  dragging = false,
  showAlerts = true,
}: CityCardProps) {
  const forecast = entry?.forecast ?? null;
  const theme = useMemo(() => getSkyTheme(forecast, nowMs), [forecast, nowMs]);
  const isSkeleton = !forecast && (!entry || entry.status === 'loading' || entry.status === 'idle');
  const isError = !forecast && entry?.status === 'error';

  const tempUnit = units.temperature;
  const temp = forecast ? toDisplayTemp(forecast.current.tempC, tempUnit) : null;
  const range = forecast ? todayRange(forecast) : null;
  const hi = range ? toDisplayTemp(range.maxC, tempUnit) : null;
  const lo = range ? toDisplayTemp(range.minC, tempUnit) : null;
  const activeAlert =
    showAlerts && forecast
      ? forecast.alerts.find((a) => !a.expiresAt || !(Date.parse(a.expiresAt) <= nowMs)) ?? null
      : null;
  const alert = activeAlert;
  // Keep the card line short like IMG_0087 ("Yellow Warning for Rain"): long NWS headlines
  // ("High Surf Advisory issued December 17 at …") fall back to the event name.
  const alertLabel = alert
    ? alert.headline.length > 34 && /(warning|watch|advisory|statement|alert)/i.test(alert.event)
      ? alert.event
      : alert.headline || alert.event
    : '';
  const subline = location.isMyLocation
    ? 'My Location'
    : formatClock(nowMs, location.timezone, units.timeFormat);
  const baseCondition = forecast?.current.conditionLabel ?? (isError ? 'Unavailable' : '');
  const precipHint = useMemo(() => {
    if (!forecast) return null;
    try {
      const o = precipOutlook(forecast, nowMs, units.timeFormat);
      return cardPrecipHint(o.kind, o.type);
    } catch {
      return null;
    }
  }, [forecast, nowMs, units.timeFormat]);
  const condition = precipHint ?? baseCondition;

  const canSwipe = !location.isMyLocation && !editMode;
  const canDelete = !location.isMyLocation;

  // ---- Swipe-left-to-delete (pointer driven, no setState per pixel) ----
  const slideRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    id: number;
    startX: number;
    startY: number;
    base: number;
    locked: 'h' | 'v' | null;
    x: number;
  } | null>(null);
  const suppressClick = useRef(false);

  const applyX = (x: number, animate: boolean) => {
    const el = slideRef.current;
    if (!el) return;
    el.style.transition = animate ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    el.style.transform = x === 0 ? '' : `translate3d(${x}px,0,0)`;
  };

  useEffect(() => {
    if (!gesture.current) applyX(swipeOpen && canSwipe ? -SWIPE_REVEAL_PX : 0, true);
  }, [swipeOpen, canSwipe]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canSwipe || e.button !== 0) return;
    gesture.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      base: swipeOpen ? -SWIPE_REVEAL_PX : 0,
      locked: null,
      x: swipeOpen ? -SWIPE_REVEAL_PX : 0,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (!g.locked) {
      // When closed, only lock on a leftward swipe so rightward drags never eat taps/gestures.
      const towardAction = g.base < 0 ? Math.abs(dx) > SWIPE_LOCK_PX : dx < -SWIPE_LOCK_PX;
      if (towardAction && Math.abs(dx) > 1.5 * Math.abs(dy)) {
        g.locked = 'h';
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
      } else if (Math.abs(dy) > 10 || (g.base === 0 && dx > SWIPE_LOCK_PX)) {
        g.locked = 'v';
        gesture.current = null;
        return;
      } else {
        return;
      }
    }
    if (g.locked !== 'h') return;
    let x = g.base + dx;
    if (x > 0) x = 0;
    if (x < -SWIPE_REVEAL_PX) x = -SWIPE_REVEAL_PX - (-SWIPE_REVEAL_PX - x) * 0.25; // rubber band
    g.x = x;
    applyX(x, false);
  };

  const endGesture = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (g.locked !== 'h') return;
    suppressClick.current = true;
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 50);
    const open = !cancelled && g.x < -SWIPE_REVEAL_PX / 2;
    applyX(open ? -SWIPE_REVEAL_PX : 0, true);
    if (open !== swipeOpen) onSwipeOpenChange(open);
  };

  const handleClick = () => {
    if (suppressClick.current) return;
    if (editMode) return;
    if (swipeOpen) {
      onSwipeOpenChange(false);
      return;
    }
    onOpen();
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleClick();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && canDelete) {
      e.preventDefault();
      onDelete();
    }
  };


  return (
    <div
      className="flex items-center"
      style={{ opacity: dragging ? 0.96 : 1 }}
      data-location-id={location.id}
    >
      {/* Edit mode: delete minus-circle slides in from the left */}
      <div
        className="flex shrink-0 items-center justify-start overflow-hidden transition-[width,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ width: editMode ? 40 : 0, opacity: editMode ? 1 : 0 }}
      >
        {canDelete && (
          <button
            type="button"
            tabIndex={editMode ? 0 : -1}
            aria-hidden={!editMode}
            aria-label={`Delete ${location.name}`}
            onClick={onDelete}
            className="flex h-10 w-8 items-center justify-start active:opacity-70"
          >
            <MinusCircle />
          </button>
        )}
      </div>

      {/* Swipe container */}
      <div
        className={`relative min-w-0 flex-1 overflow-hidden rounded-[20px] ${
          dragging ? 'shadow-[0_18px_40px_rgba(0,0,0,0.45)]' : ''
        } ${active ? 'ring-2 ring-white/70' : ''}`}
        style={{ height: 124 }}
      >
        {/* Revealed trash action (behind the card) */}
        {canDelete && !editMode && (
          <div className="absolute inset-y-0 right-0 flex items-center justify-center" style={{ width: SWIPE_REVEAL_PX }}>
            <button
              type="button"
              tabIndex={swipeOpen ? 0 : -1}
              aria-hidden={!swipeOpen}
              aria-label={`Delete ${location.name}`}
              onClick={() => {
                onSwipeOpenChange(false);
                onDelete();
              }}
              className="flex h-14 w-14 items-center justify-center rounded-full text-white active:scale-95"
              style={{ background: '#FF453A' }}
            >
              <Trash2 size={22} aria-hidden="true" />
            </button>
          </div>
        )}

        <div
          ref={slideRef}
          role="button"
          tabIndex={0}
          aria-current={active ? 'true' : undefined}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => endGesture(e, false)}
          onPointerCancel={(e) => endGesture(e, true)}
          className={`absolute inset-0 select-none overflow-hidden rounded-[20px] outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
            editMode ? 'cursor-default' : 'cursor-pointer'
          }`}
          style={{ touchAction: 'pan-y', background: isSkeleton ? '#3A414C' : theme.top }}
        >
          {isSkeleton ? (
            <div className="absolute inset-0 animate-pulse bg-[linear-gradient(110deg,#3A414C_0%,#434B57_45%,#3A414C_90%)]" />
          ) : (
            <>
              <CityCardSky theme={theme} seed={location.id} />
              <div
                className="pointer-events-none absolute inset-0"
                style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.06) 0%, rgba(0,0,0,0.20) 100%)' }}
              />
            </>
          )}

          <div className="relative flex h-full flex-col justify-between px-4 pt-[14px] pb-[13px] text-white">
            {/* Top row */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div
                  className="truncate text-[27px] max-[389px]:text-[25px] font-bold leading-[1.1] tracking-[-0.02em]"
                  style={{ textShadow: TEXT_SHADOW_CITY }}
                >
                  {location.name}
                </div>
                <div className="mt-[2px] truncate text-[16.5px] max-[389px]:text-[15px] font-semibold leading-[1.2] tabular-nums text-white/90">
                  {subline}
                </div>
              </div>
              {temp != null ? (
                <div
                  className="-mt-[4px] shrink-0 text-[58px] max-[389px]:text-[52px] font-light leading-[0.95] tracking-[-0.03em] tabular-nums"
                  style={{ textShadow: TEXT_SHADOW_TEMP }}
                >
                  {temp}°
                </div>
              ) : isSkeleton ? (
                <>
                  <div className="mt-1 h-11 w-16 shrink-0 rounded-xl bg-white/10" aria-hidden="true" />
                  <span className="sr-only">Loading</span>
                </>
              ) : null}
            </div>

            {/* Bottom row */}
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0 flex-1 text-white/[0.94]">
                {alert ? (
                  <div className="flex flex-col items-start">
                    <WarningTriangleIcon size={15} color="#FFFFFF" />
                    <div className="mt-[3px] w-full truncate text-[17px] max-[389px]:text-[16px] font-medium leading-[1.2] tracking-[-0.005em]">
                      {alertLabel}
                    </div>
                  </div>
                ) : isSkeleton ? (
                  <div className="h-4 w-24 rounded-md bg-white/10" aria-hidden="true" />
                ) : (
                  <div className="truncate text-[17px] max-[389px]:text-[16px] font-medium leading-[1.2] tracking-[-0.005em]">{condition}</div>
                )}
              </div>
              {hi != null && lo != null ? (
                <div className="flex shrink-0 gap-2 text-[16px] max-[389px]:text-[15px] font-semibold leading-[1.2] tabular-nums">
                  <span>
                    <span aria-hidden="true">H:</span>
                    <span className="sr-only">High </span>
                    {hi}°
                  </span>
                  <span>
                    <span aria-hidden="true">L:</span>
                    <span className="sr-only">Low </span>
                    {lo}°
                  </span>
                </div>
              ) : isSkeleton ? (
                <div className="h-4 w-20 rounded-md bg-white/10" aria-hidden="true" />
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* Edit mode: drag grip + accessible up/down */}
      <div
        aria-hidden={!editMode}
        className="flex shrink-0 items-center justify-end overflow-hidden transition-[width,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ width: editMode ? 44 : 0, opacity: editMode ? 1 : 0 }}
      >
        {onDragHandlePointerDown && (
          <div className="relative flex flex-col items-center">
            <button
              type="button"
              tabIndex={editMode && onMoveUp ? 0 : -1}
              disabled={!onMoveUp}
              aria-label={`Move ${location.name} up`}
              onClick={onMoveUp}
              className="sr-only focus:not-sr-only focus:flex focus:h-7 focus:w-9 focus:items-center focus:justify-center focus:rounded-full focus:bg-white/15 focus:text-white"
            >
              <ChevronUp size={18} aria-hidden="true" />
            </button>
            <div
              role="presentation"
              onPointerDown={onDragHandlePointerDown}
              className="flex h-12 w-9 cursor-grab touch-none items-center justify-center text-white/70 active:cursor-grabbing"
              title="Drag to reorder"
            >
              <Grip />
            </div>
            <button
              type="button"
              tabIndex={editMode && onMoveDown ? 0 : -1}
              disabled={!onMoveDown}
              aria-label={`Move ${location.name} down`}
              onClick={onMoveDown}
              className="sr-only focus:not-sr-only focus:flex focus:h-7 focus:w-9 focus:items-center focus:justify-center focus:rounded-full focus:bg-white/15 focus:text-white"
            >
              <ChevronDown size={18} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export const CityCard = memo(CityCardImpl);

/** Placeholder card used before the locations list resolves. */
export function CityCardSkeleton() {
  return (
    <div
      className="h-[124px] animate-pulse rounded-[20px] bg-[linear-gradient(110deg,#3A414C_0%,#434B57_45%,#3A414C_90%)]"
      aria-hidden="true"
    />
  );
}
