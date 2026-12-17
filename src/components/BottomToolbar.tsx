import { useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { List, Map as MapIcon, Navigation } from 'lucide-react';

const SLOT = 20; // px between indicator centres (IMG_0088: 43px @ 2.16x)
const MAX_VISIBLE = 8;

interface BottomToolbarProps {
  names: string[];
  /** Index 0 is the GPS "My Location" entry (renders the navigation arrow). */
  hasMyLocation: boolean;
  activeIndex: number;
  onSelect: (index: number) => void;
  onMap: () => void;
  onList: () => void;
  showList: boolean;
  className?: string;
}

export function pageWindowStart(n: number, active: number): number {
  if (n <= MAX_VISIBLE) return 0;
  return Math.min(n - MAX_VISIBLE, Math.max(0, active - Math.floor(MAX_VISIBLE / 2)));
}

/** Indicator diameter for index i given the sliding window (spec §5.1.8). */
export function indicatorSize(i: number, n: number, active: number, start: number): number {
  if (i === active) return 10;
  if (n <= MAX_VISIBLE) return 9;
  const end = start + MAX_VISIBLE - 1;
  if (i < start || i > end) return 0;
  if (start > 0) {
    if (i === start) return 4.5;
    if (i === start + 1) return 6.5;
  }
  if (end < n - 1) {
    if (i === end) return 4.5;
    if (i === end - 1) return 6.5;
  }
  return 9;
}

/**
 * Floating bottom Liquid Glass toolbar (spec §5.1.8): Map circle, overflow-scaling page
 * indicator pill (tap halves = ±1, horizontal scrub = jump) and List circle.
 */
export function BottomToolbar({
  names,
  hasMyLocation,
  activeIndex,
  onSelect,
  onMap,
  onList,
  showList,
  className = '',
}: BottomToolbarProps) {
  const n = names.length;
  const active = Math.min(Math.max(0, activeIndex), Math.max(0, n - 1));
  const start = pageWindowStart(n, active);
  const visible = Math.min(n, MAX_VISIBLE);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const gesture = useRef<{ id: number; x0: number; start: number; scrubbing: boolean; last: number } | null>(null);

  const select = (i: number) => {
    const clamped = Math.min(n - 1, Math.max(0, i));
    if (clamped !== active) onSelect(clamped);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (n <= 1) return;
    gesture.current = { id: e.pointerId, x0: e.clientX, start, scrubbing: false, last: active };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const indexAt = (clientX: number, winStart: number) => {
    const vp = viewportRef.current;
    if (!vp) return active;
    const r = vp.getBoundingClientRect();
    return winStart + Math.floor((clientX - r.left) / SLOT);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.scrubbing && Math.abs(e.clientX - g.x0) > 6) g.scrubbing = true;
    if (g.scrubbing) {
      const idx = Math.min(n - 1, Math.max(0, indexAt(e.clientX, g.start)));
      if (idx !== g.last) {
        g.last = idx;
        onSelect(idx);
      }
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.id !== e.pointerId || g.scrubbing) return;
    const r = e.currentTarget.getBoundingClientRect();
    select(e.clientX < r.left + r.width / 2 ? active - 1 : active + 1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      select(active - 1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      select(active + 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      select(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      select(n - 1);
    }
  };

  const ariaText = n > 0 ? `Location ${active + 1} of ${n}: ${names[active] ?? ''}` : 'No locations';

  return (
    <div
      className={`pointer-events-none absolute inset-x-0 z-40 ${className}`}
      style={{ bottom: 'calc(var(--safe-bottom-pad) + 8px)' }}
    >
      <div className="mx-auto flex max-w-[680px] items-center justify-between px-7 min-[1024px]:max-w-[788px] min-[1024px]:px-12">
        <button
          type="button"
          onClick={onMap}
          aria-label="Open map"
          className="liquid-glass-pill pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full text-white active:scale-95 transition-transform"
        >
          <MapIcon size={26} strokeWidth={1.9} aria-hidden="true" />
        </button>

        {n > 0 ? (
          <div
            role="slider"
            tabIndex={0}
            aria-label={ariaText}
            aria-valuemin={1}
            aria-valuemax={Math.max(1, n)}
            aria-valuenow={active + 1}
            aria-valuetext={ariaText}
            data-no-pager="true"
            data-no-ptr="true"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (gesture.current = null)}
            onKeyDown={onKeyDown}
            className="liquid-glass-pill pointer-events-auto flex h-12 max-w-[210px] cursor-pointer touch-none select-none items-center justify-center rounded-full px-[18px] outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <div ref={viewportRef} className="relative h-12 overflow-hidden" style={{ width: visible * SLOT }}>
              <div
                className="absolute left-0 top-0 flex h-12"
                style={{
                  transform: `translateX(${-start * SLOT}px)`,
                  transition: 'transform 240ms cubic-bezier(0.32, 0.72, 0, 1)',
                }}
              >
                {names.map((name, i) => {
                  const size = indicatorSize(i, n, active, start);
                  const isActive = i === active;
                  const color = isActive ? '#FFFFFF' : 'rgba(255,255,255,0.42)';
                  const isArrow = hasMyLocation && i === 0;
                  return (
                    <div key={`${i}-${name}`} className="flex h-12 items-center justify-center" style={{ width: SLOT }}>
                      {isArrow ? (
                        <Navigation
                          size={14}
                          aria-hidden="true"
                          style={{
                            color,
                            fill: color,
                            transform: `scale(${size === 0 ? 0 : Math.max(0.45, size / 9.5)})`,
                            transition: 'transform 200ms ease, color 200ms ease',
                          }}
                          strokeWidth={2.2}
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="block h-[10px] w-[10px] rounded-full"
                          style={{
                            background: color,
                            transform: `scale(${size / 10})`,
                            transition: 'transform 200ms ease, background-color 200ms ease',
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div />
        )}

        {showList ? (
          <button
            type="button"
            onClick={onList}
            aria-label="Show city list"
            className="liquid-glass-pill pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full text-white active:scale-95 transition-transform"
          >
            <List size={26} strokeWidth={2} aria-hidden="true" />
          </button>
        ) : (
          <div className="h-12 w-12" aria-hidden="true" />
        )}
      </div>
    </div>
  );
}
