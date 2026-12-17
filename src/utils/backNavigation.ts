import { useEffect, useRef } from 'react';

const STATE_KEY = '__weatherBackDepth';
/** Give up waiting for the popstate of a programmatic history.go() after this long. */
const POP_FALLBACK_MS = 600;

export interface HistoryLike {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  go(delta?: number): void;
}

export interface WindowLike {
  history: HistoryLike;
  addEventListener(type: 'popstate', listener: (ev: { state: unknown }) => void): void;
  removeEventListener(type: 'popstate', listener: (ev: { state: unknown }) => void): void;
}

interface StackEntry {
  id: number;
  priority: number;
  getHandler: () => () => void;
}

function readDepth(state: unknown): number {
  if (state && typeof state === 'object' && STATE_KEY in state) {
    const val = (state as Record<string, unknown>)[STATE_KEY];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      return Math.floor(val);
    }
  }
  return 0;
}

function withDepth(state: unknown, depth: number): Record<string, unknown> {
  const base = state && typeof state === 'object' ? (state as Record<string, unknown>) : {};
  return { ...base, [STATE_KEY]: depth };
}

/**
 * Synchronizes a LIFO stack of in-app back handlers with `window.history` so Android's
 * hardware/gesture Back button steps backward through sheets, sub-views, tabs, and filters
 * instead of exiting the PWA immediately — while still exiting cleanly at root (depth 0).
 *
 * History mutations are coalesced in a microtask so multi-layer mounts/unmounts (e.g. closing
 * a nested sheet with X, or React StrictMode double-effects) produce a single clean history sync.
 */
export class BackNavigationController {
  private readonly win: WindowLike;
  private stack: StackEntry[] = [];
  private nextId = 1;
  private historyDepth = 0;
  private pendingProgrammaticPops = 0;
  private syncScheduled = false;
  private popFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly popListener: (ev: { state: unknown }) => void;

  constructor(win: WindowLike) {
    this.win = win;
    // Normalize initial history entry to depth 0 in case the user refreshed mid-flow.
    try {
      this.win.history.replaceState(withDepth(this.win.history.state, 0), '');
    } catch {
      // Ignore restricted history environments.
    }
    this.historyDepth = 0;

    this.popListener = (ev) => this.handlePopState(ev.state);
    this.win.addEventListener('popstate', this.popListener);
  }

  destroy(): void {
    this.win.removeEventListener('popstate', this.popListener);
    this.clearPopFallback();
    this.stack = [];
  }

  getDepth(): number {
    return this.stack.length;
  }

  register(getHandler: () => () => void, priority = 0): () => void {
    const id = this.nextId++;
    this.stack.push({ id, priority, getHandler });
    // Keep stack sorted by ascending priority (tie-break by registration order),
    // so highest-priority inner layers always handle Back first regardless of React effect order.
    this.stack.sort((a, b) => a.priority - b.priority || a.id - b.id);
    this.scheduleSync();

    return () => {
      const idx = this.stack.findIndex((entry) => entry.id === id);
      if (idx !== -1) {
        this.stack.splice(idx, 1);
        this.scheduleSync();
      }
    };
  }

  private scheduleSync(): void {
    if (this.syncScheduled) return;
    this.syncScheduled = true;
    queueMicrotask(() => {
      this.syncScheduled = false;
      this.syncHistoryNow();
    });
  }

  /** Exposed for deterministic unit testing; normally triggered via microtask. */
  syncHistoryNow(): void {
    // A programmatic history.go() is still in flight: pushing now would race the traversal
    // (WebKit lands it on the freshly pushed entry). handlePopState reconciles once it lands.
    if (this.pendingProgrammaticPops > 0) return;
    const targetDepth = this.stack.length;
    if (targetDepth > this.historyDepth) {
      for (let d = this.historyDepth + 1; d <= targetDepth; d++) {
        try {
          this.win.history.pushState(withDepth(null, d), '');
        } catch {
          break;
        }
        this.historyDepth = d;
      }
    } else if (targetDepth < this.historyDepth) {
      const delta = this.historyDepth - targetDepth;
      this.historyDepth = targetDepth;
      this.pendingProgrammaticPops += 1;
      try {
        this.win.history.go(-delta);
        this.armPopFallback();
      } catch {
        this.pendingProgrammaticPops = Math.max(0, this.pendingProgrammaticPops - 1);
      }
    }
  }

  /** If popstate never arrives (some WebViews), resync from the real history state. */
  private armPopFallback(): void {
    this.clearPopFallback();
    this.popFallbackTimer = setTimeout(() => {
      this.popFallbackTimer = null;
      if (this.pendingProgrammaticPops === 0) return;
      this.pendingProgrammaticPops = 0;
      this.historyDepth = readDepth(this.win.history.state);
      if (this.stack.length !== this.historyDepth) this.scheduleSync();
    }, POP_FALLBACK_MS);
  }

  private clearPopFallback(): void {
    if (this.popFallbackTimer !== null) clearTimeout(this.popFallbackTimer);
    this.popFallbackTimer = null;
  }

  private handlePopState(state: unknown): void {
    const newDepth = readDepth(state);

    if (this.pendingProgrammaticPops > 0) {
      this.pendingProgrammaticPops -= 1;
      if (this.pendingProgrammaticPops === 0) this.clearPopFallback();
      this.historyDepth = newDepth;
      // Reconcile if React state changed again while the programmatic pop was in flight.
      if (this.stack.length !== this.historyDepth) {
        this.scheduleSync();
      }
      return;
    }

    const prevDepth = this.historyDepth;
    this.historyDepth = newDepth;

    if (newDepth < prevDepth) {
      const stepsToPop = Math.min(prevDepth - newDepth, this.stack.length);
      // Capture and invoke handlers from top of stack (LIFO) without mutating stack directly;
      // each handler's React state update will unregister itself cleanly.
      const toInvoke: Array<() => void> = [];
      for (let i = 0; i < stepsToPop; i++) {
        const entry = this.stack[this.stack.length - 1 - i];
        if (entry) toInvoke.push(entry.getHandler());
      }
      for (const fn of toInvoke) {
        fn();
      }
    }
  }
}

let defaultController: BackNavigationController | null = null;

function getDefaultController(): BackNavigationController | null {
  if (typeof window === 'undefined' || !window.history) return null;
  if (!defaultController) {
    defaultController = new BackNavigationController(window);
  }
  return defaultController;
}

/**
 * Registers an in-app Back handler while `active` is true.
 * Higher `priority` layers always handle Back before lower ones (e.g. sub-view > sheet > tab > filter).
 */
export function useBackHandler(active: boolean, onBack: () => void, priority = 0): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    const controller = getDefaultController();
    if (!controller) return;
    return controller.register(() => onBackRef.current, priority);
  }, [active, priority]);
}
