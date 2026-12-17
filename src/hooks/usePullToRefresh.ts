import { useEffect, useRef, useState, type RefObject } from 'react';

export const PULL_THRESHOLD_PX = 62;
export const PULL_MAX_PX = 96;
const PULL_DEADZONE_PX = 8;
const MIN_REFRESH_VISUAL_MS = 350;

/** Computes damped rubber-band pull distance in pixels from raw vertical drag delta. */
export function computePullDistance(rawDeltaY: number): number {
  if (!Number.isFinite(rawDeltaY) || rawDeltaY <= PULL_DEADZONE_PX) return 0;
  const effective = rawDeltaY - PULL_DEADZONE_PX;
  // Smooth diminishing resistance past the threshold
  const damped = effective * 0.48;
  return Math.min(PULL_MAX_PX, Math.round(damped));
}

interface UsePullToRefreshOptions {
  enabled: boolean;
  onRefresh: () => Promise<void>;
  /**
   * Scroll container to watch (each City Detail slide / City List owns its own scroll pane).
   * When omitted, the window scroll position is used.
   */
  scrollRef?: RefObject<HTMLElement | null>;
}

export interface PullToRefreshState {
  pullDistance: number;
  isPulling: boolean;
  isReady: boolean;
  isRefreshing: boolean;
}

/**
 * Intercepts downward touch pulls at the top of a scroll pane to refresh forecasts
 * in-app (bypassing the cache TTL) instead of letting the browser reload the whole PWA.
 * Only engages when the pane is at `scrollTop <= 1`, the vertical drag dominates, and the
 * touch did not start inside `[data-no-ptr="true"]` (hourly strip, maps, inputs).
 */
export function usePullToRefresh({
  enabled,
  onRefresh,
  scrollRef,
}: UsePullToRefreshOptions): PullToRefreshState {
  const [pullDistance, setPullDistance] = useState(0);
  const [isPulling, setIsPulling] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const refreshingRef = useRef(false);
  const pullDistanceRef = useRef(0);

  useEffect(() => {
    if (!enabled) {
      pullDistanceRef.current = 0;
      setPullDistance(0);
      setIsPulling(false);
      return;
    }

    const target: HTMLElement | Window = scrollRef?.current ?? window;
    const scrollTop = () =>
      target === window ? window.scrollY : (target as HTMLElement).scrollTop;

    let tracking = false;
    let locked: 'vertical' | 'horizontal' | null = null;
    let startX = 0;
    let startY = 0;

    const resetGesture = () => {
      tracking = false;
      locked = null;
      if (!refreshingRef.current) {
        pullDistanceRef.current = 0;
        setPullDistance(0);
        setIsPulling(false);
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (refreshingRef.current || e.touches.length !== 1) return;
      if (scrollTop() > 1) return;

      const target = e.target as HTMLElement | null;
      if (target && target.closest('input, textarea, select, [data-no-ptr="true"]')) {
        return;
      }

      tracking = true;
      locked = null;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!tracking || refreshingRef.current) return;
      if (e.touches.length !== 1) {
        resetGesture();
        return;
      }

      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (locked === null) {
        if (Math.hypot(dx, dy) < PULL_DEADZONE_PX) return;
        // Release immediately for horizontal swipes (city pager, hourly strip) or upward scrolls
        if (Math.abs(dx) > Math.abs(dy) || dy <= 0 || scrollTop() > 1) {
          resetGesture();
          return;
        }
        locked = 'vertical';
        setIsPulling(true);
      }

      if (locked === 'vertical') {
        if (dy <= 0) {
          pullDistanceRef.current = 0;
          setPullDistance(0);
          return;
        }
        if (e.cancelable) {
          e.preventDefault();
        }
        const nextDist = computePullDistance(dy);
        pullDistanceRef.current = nextDist;
        setPullDistance(nextDist);
      }
    };

    const handleTouchEnd = () => {
      if (!tracking) return;
      const wasVertical = locked === 'vertical';
      const dist = pullDistanceRef.current;
      tracking = false;
      locked = null;
      setIsPulling(false);

      if (wasVertical && dist >= PULL_THRESHOLD_PX && !refreshingRef.current) {
        refreshingRef.current = true;
        setIsRefreshing(true);
        pullDistanceRef.current = 48;
        setPullDistance(48);

        const startedAt = Date.now();
        Promise.resolve(onRefreshRef.current())
          .catch(() => {
            // Errors are surfaced by forecast entry state
          })
          .finally(() => {
            const elapsed = Date.now() - startedAt;
            const remaining = Math.max(0, MIN_REFRESH_VISUAL_MS - elapsed);
            window.setTimeout(() => {
              refreshingRef.current = false;
              pullDistanceRef.current = 0;
              setIsRefreshing(false);
              setPullDistance(0);
            }, remaining);
          });
      } else {
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }
    };

    const el = target as EventTarget;
    const onStart = handleTouchStart as EventListener;
    const onMove = handleTouchMove as EventListener;
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', handleTouchEnd, { passive: true });
    el.addEventListener('touchcancel', resetGesture, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', handleTouchEnd);
      el.removeEventListener('touchcancel', resetGesture);
    };
  }, [enabled, scrollRef]);

  return {
    pullDistance,
    isPulling,
    isReady: pullDistance >= PULL_THRESHOLD_PX,
    isRefreshing,
  };
}
