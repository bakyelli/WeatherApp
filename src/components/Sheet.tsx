import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useBackHandler } from '../utils/backNavigation';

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

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Shared frosted modal: dark Liquid Glass bottom sheet with drag handle + swipe-down dismiss
 * on phones, centered `max-w-lg` rounded dialog at ≥720px. Registers Android Back (priority 30),
 * Escape, and locks background scroll while open.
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
  const dragRef = useRef<{ startY: number; dy: number; t: number; pointerId: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const titleId = useId();

  useBackHandler(open, onClose, 30);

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

  // Escape + body scroll lock.
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    // Move focus into the dialog for screen readers / keyboard users.
    const focusT = window.setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 30);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(focusT);
    };
  }, [open]);

  if (!mounted) return null;

  const setPanelOffset = (px: number, animate: boolean) => {
    const el = panelRef.current;
    if (!el) return;
    el.style.transition = animate ? '' : 'none';
    el.style.transform = px > 0 ? `translate3d(0, ${px}px, 0)` : '';
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
    // Swipe-to-dismiss is a phone affordance only.
    if (window.matchMedia?.('(min-width: 720px)').matches) return;
    dragRef.current = { startY: e.clientY, dy: 0, t: performance.now(), pointerId: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    d.dy = Math.max(0, e.clientY - d.startY);
    setPanelOffset(d.dy, false);
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    const velocity = d.dy / Math.max(1, performance.now() - d.t);
    setPanelOffset(0, true);
    if (d.dy > DISMISS_PX || (d.dy > 40 && velocity > 0.6)) onCloseRef.current();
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
            className={`flex shrink-0 items-center gap-3 px-5 ${fullScreen ? 'pt-[var(--safe-top-pad)] pb-3' : 'pt-1 pb-3 min-[720px]:pt-5'}`}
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
          className={`sheet-body min-h-0 flex-1 ${fullScreen ? 'relative overflow-hidden' : 'overflow-y-auto overscroll-contain'} ${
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
