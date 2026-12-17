import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Header title; when omitted (and no headerLeft/headerRight) no header row is rendered. */
  title?: ReactNode;
  /** Optional muted line under the title. */
  subtitle?: ReactNode;
  /** Accessible name when `title` is not plain text. */
  ariaLabel?: string;
  /** Extra header content to the left of the ✕ button. */
  headerRight?: ReactNode;
  /** Full-height edge-to-edge container (City Preview). Children own their layout; no padding. */
  fullScreen?: boolean;
  /** Sticky footer below the scrollable body. */
  footer?: ReactNode;
  /** Remove default body padding (for edge-to-edge content). */
  flush?: boolean;
  /** Hide the default ✕ close button. */
  hideClose?: boolean;
  children: ReactNode;
}

const EXIT_MS = 240;
const DISMISS_PX = 110;
const FOCUSABLE =
  'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function isTabletWidth(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(min-width: 720px)').matches);
}

/** Tracks a vertical drag and its release velocity (px/ms over the last ~100 ms). */
class DragTracker {
  private samples: Array<{ y: number; t: number }> = [];
  constructor(readonly startY: number) {
    this.add(startY);
  }
  add(y: number): void {
    const t = performance.now();
    this.samples.push({ y, t });
    while (this.samples.length > 2 && t - this.samples[0].t > 100) this.samples.shift();
  }
  get dy(): number {
    return Math.max(0, (this.samples[this.samples.length - 1]?.y ?? this.startY) - this.startY);
  }
  get velocity(): number {
    const a = this.samples[0];
    const b = this.samples[this.samples.length - 1];
    return a && b && b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;
  }
  shouldDismiss(): boolean {
    return this.dy > DISMISS_PX || (this.dy > 40 && this.velocity > 0.5);
  }
}

function setPanelOffset(el: HTMLElement | null, px: number, animate: boolean): void {
  if (!el) return;
  el.style.transition = animate ? '' : 'none';
  el.style.transform = px > 0 ? `translate3d(0, ${px}px, 0)` : '';
}

/** Release: either slide out from where the finger left it, or spring back. */
function finishDrag(el: HTMLElement | null, dismiss: boolean, close: () => void): void {
  if (!el) return;
  el.style.transition = '';
  if (dismiss) {
    el.style.transform = 'translate3d(0, 100%, 0)';
    close();
  } else {
    el.style.transform = '';
  }
}

/**
 * Shared frosted modal: dark Liquid Glass bottom sheet with drag handle + swipe-down dismiss
 * on phones, centered `max-w-lg` rounded dialog at ≥720px. Android Back (priority 30) is owned
 * eagerly by `AppContext` (so Back works while a lazy sheet chunk is still loading); `Sheet`
 * handles Escape, Tab focus trapping, focus restoration, and body scroll lock.
 */
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  ariaLabel,
  headerRight,
  fullScreen = false,
  footer,
  flush = false,
  hideClose = false,
  children,
}: SheetProps) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ tracker: DragTracker; pointerId: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const titleId = useId();

  // Mount → animate in; close → animate out → unmount.
  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(raf);
    }
    setShown(false);
    const t = window.setTimeout(() => setMounted(false), prefersReducedMotion() ? 0 : EXIT_MS);
    return () => window.clearTimeout(t);
  }, [open]);

  // Escape + Tab focus trap + body scroll lock; focus returns to the opener on close.
  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) =>
          !el.hasAttribute('disabled') &&
          el.tabIndex >= 0 &&
          !el.closest('[inert], [aria-hidden="true"]') &&
          el.getClientRects().length > 0 &&
          window.getComputedStyle(el).visibility !== 'hidden',
      );
      const active = document.activeElement as HTMLElement | null;
      if (items.length === 0) {
        e.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const inside = active ? panel.contains(active) : false;
      if (e.shiftKey && (!inside || active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last || active === panel)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    // Move focus into the dialog for screen readers / keyboard users.
    const focusT = window.setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 30);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(focusT);
      if (prevFocus && prevFocus.isConnected) prevFocus.focus({ preventScroll: true });
    };
  }, [open]);

  // Swipe-down to dismiss from the scrollable body once it is scrolled to the top (iOS sheet
  // behaviour). Native non-passive touch listeners: WebKit needs preventDefault on touchmove to
  // stop the rubber-band scroll while the sheet follows the finger.
  useEffect(() => {
    if (!mounted || fullScreen) return;
    const body = bodyRef.current;
    if (!body) return;
    let tracker: DragTracker | null = null;
    let armed = false;
    let startX = 0;
    let startY = 0;

    const onStart = (e: TouchEvent) => {
      tracker = null;
      armed = false;
      if (e.touches.length !== 1 || isTabletWidth()) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [data-no-sheet-drag], [data-no-pager="true"]')) return;
      if (body.scrollTop > 0) return;
      armed = true;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      if (!armed) return;
      const { clientX: x, clientY: y } = e.touches[0];
      if (!tracker) {
        const dy = y - startY;
        const dx = Math.abs(x - startX);
        if (dy < -2 || dx > 10 || body.scrollTop > 0) {
          armed = false; // a normal scroll / horizontal swipe
          return;
        }
        if (dy < 8 || dy < dx) return;
        tracker = new DragTracker(y);
      }
      if (e.cancelable) e.preventDefault();
      tracker.add(y);
      setPanelOffset(panelRef.current, tracker.dy, false);
    };
    const onEnd = () => {
      armed = false;
      const t = tracker;
      tracker = null;
      if (!t) return;
      finishDrag(panelRef.current, t.shouldDismiss(), () => onCloseRef.current());
    };

    body.addEventListener('touchstart', onStart, { passive: true });
    body.addEventListener('touchmove', onMove, { passive: false });
    body.addEventListener('touchend', onEnd);
    body.addEventListener('touchcancel', onEnd);
    return () => {
      body.removeEventListener('touchstart', onStart);
      body.removeEventListener('touchmove', onMove);
      body.removeEventListener('touchend', onEnd);
      body.removeEventListener('touchcancel', onEnd);
    };
  }, [mounted, fullScreen]);

  if (!mounted) return null;

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
    // Swipe-to-dismiss is a phone affordance only.
    if (isTabletWidth()) return;
    dragRef.current = { tracker: new DragTracker(e.clientY), pointerId: e.pointerId };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      /* WebKit can throw for synthetic pointers */
    }
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    d.tracker.add(e.clientY);
    setPanelOffset(panelRef.current, d.tracker.dy, false);
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    // pointercancel (the browser took over the gesture) only snaps back.
    finishDrag(panelRef.current, e.type !== 'pointercancel' && d.tracker.shouldDismiss(), () => onCloseRef.current());
  };

  const hasHeader = Boolean(title || headerRight || (!hideClose && !fullScreen));
  const label = ariaLabel ?? (typeof title === 'string' ? title : undefined);

  const panelBase = fullScreen
    ? 'h-[100dvh] w-full rounded-none min-[720px]:h-[min(92dvh,980px)] min-[720px]:max-w-[720px] min-[720px]:rounded-[28px]'
    : 'max-h-[calc(100dvh-var(--safe-top-pad)-8px)] w-full rounded-t-[28px] min-[720px]:max-h-[86dvh] min-[720px]:max-w-lg min-[720px]:rounded-[28px]';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center min-[720px]:items-center min-[720px]:p-6"
      role="presentation"
    >
      <div
        className="sheet-scrim absolute inset-0 bg-black/45 transition-opacity duration-200 motion-reduce:duration-0"
        style={{ opacity: shown ? 1 : 0 }}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={!label && title ? titleId : undefined}
        tabIndex={-1}
        className={`sheet-panel liquid-glass-menu relative flex flex-col overflow-hidden text-white outline-none ${panelBase} ${
          shown ? 'sheet-panel-in' : 'sheet-panel-out'
        }`}
      >
        {!fullScreen && (
          <div
            className="flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-1 min-[720px]:hidden"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            aria-hidden="true"
          >
            <span className="h-[5px] w-9 rounded-full bg-white/35" />
          </div>
        )}

        {hasHeader && (
          <div
            className={`flex shrink-0 items-center gap-3 px-5 ${fullScreen ? 'pt-[var(--safe-top-pad)] pb-3' : 'touch-none pt-1 pb-3 min-[720px]:touch-auto min-[720px]:pt-5'}`}
            onPointerDown={fullScreen ? undefined : onPointerDown}
            onPointerMove={fullScreen ? undefined : onPointerMove}
            onPointerUp={fullScreen ? undefined : onPointerUp}
            onPointerCancel={fullScreen ? undefined : onPointerUp}
          >
            <div className="min-w-0 flex-1">
              {title && (
                <h2 id={titleId} className="truncate text-[20px] leading-tight font-semibold tracking-[-0.01em]">
                  {title}
                </h2>
              )}
              {subtitle && <p className="mt-0.5 truncate text-[14px] text-white/62">{subtitle}</p>}
            </div>
            {headerRight}
            {!hideClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/14 text-white transition hover:bg-white/22 active:scale-95"
              >
                <X size={18} strokeWidth={2.4} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <div
          ref={bodyRef}
          tabIndex={fullScreen ? undefined : 0}
          className={`sheet-body min-h-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:ring-inset ${fullScreen ? 'relative overflow-hidden' : 'overflow-y-auto overscroll-contain'} ${
            flush || fullScreen ? '' : 'px-5 pb-5'
          }`}
        >
          {children}
        </div>

        {footer ? (
          <div className="shrink-0 border-t border-white/10 px-5 pt-3 pb-[var(--safe-bottom-pad)]">{footer}</div>
        ) : (
          !fullScreen && <div className="shrink-0 pb-[env(safe-area-inset-bottom,0px)] min-[720px]:pb-0" />
        )}
      </div>
    </div>
  );
}
