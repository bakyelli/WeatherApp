import { describe, expect, it, vi } from 'vitest';
import {
  BackNavigationController,
  type HistoryLike,
  type WindowLike,
} from './backNavigation';

function createMockWindow(opts: { deferredGo?: boolean; dropPopstate?: boolean } = {}) {
  const entries: unknown[] = [null];
  let index = 0;
  const listeners = new Set<(ev: { state: unknown }) => void>();

  const emitPop = () => {
    const state = entries[index];
    listeners.forEach((fn) => fn({ state }));
  };

  const history: HistoryLike = {
    get state() {
      return entries[index];
    },
    pushState(data: unknown) {
      entries.splice(index + 1);
      entries.push(data);
      index = entries.length - 1;
    },
    replaceState(data: unknown) {
      entries[index] = data;
    },
    go(delta = 0) {
      if (opts.deferredGo) {
        // WebKit: the traversal itself is queued as a task, relative to the index at that time.
        setTimeout(() => {
          index = Math.max(0, Math.min(entries.length - 1, index + delta));
          if (!opts.dropPopstate) emitPop();
        }, 0);
        return;
      }
      const next = Math.max(0, Math.min(entries.length - 1, index + delta));
      index = next;
      // Real browsers dispatch popstate asynchronously.
      if (!opts.dropPopstate) queueMicrotask(emitPop);
    },
  };

  const win: WindowLike = {
    history,
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
  };

  const simulateHardwareBack = (steps = 1) => {
    const next = Math.max(0, index - steps);
    index = next;
    emitPop();
  };

  return {
    win,
    getIndex: () => index,
    getLength: () => entries.length,
    simulateHardwareBack,
  };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('BackNavigationController', () => {
  it('pushes history entries as layers mount and invokes LIFO handlers on Android Back', async () => {
    const mock = createMockWindow();
    const ctrl = new BackNavigationController(mock.win);
    const events: string[] = [];

    let unregisterNearby: (() => void) | null = null;
    let unregisterSheet: (() => void) | null = null;
    let unregisterDeparture: (() => void) | null = null;

    // 1. User switches to All tab
    unregisterNearby = ctrl.register(() => () => {
      events.push('close-nearby');
      unregisterNearby?.();
    });
    // 2. User opens station detail sheet and taps a departure
    unregisterSheet = ctrl.register(() => () => {
      events.push('close-sheet');
      unregisterSheet?.();
    });
    unregisterDeparture = ctrl.register(() => () => {
      events.push('close-departure');
      unregisterDeparture?.();
    });

    await flushMicrotasks();
    expect(mock.getIndex()).toBe(3);

    // 1st Back -> closes departure sub-view
    mock.simulateHardwareBack();
    await flushMicrotasks();
    expect(events).toEqual(['close-departure']);
    expect(mock.getIndex()).toBe(2);

    // 2nd Back -> closes station sheet
    mock.simulateHardwareBack();
    await flushMicrotasks();
    expect(events).toEqual(['close-departure', 'close-sheet']);
    expect(mock.getIndex()).toBe(1);

    // 3rd Back -> returns to My Stations (depth 0; next Back exits app naturally)
    mock.simulateHardwareBack();
    await flushMicrotasks();
    expect(events).toEqual(['close-departure', 'close-sheet', 'close-nearby']);
    expect(mock.getIndex()).toBe(0);
    expect(ctrl.getDepth()).toBe(0);

    ctrl.destroy();
  });

  it('unwinds history cleanly without firing onBack when closed via on-screen X button', async () => {
    const mock = createMockWindow();
    const ctrl = new BackNavigationController(mock.win);
    const onSheetBack = vi.fn();
    const onDepBack = vi.fn();

    const unregSheet = ctrl.register(() => onSheetBack);
    const unregDep = ctrl.register(() => onDepBack);
    await flushMicrotasks();
    expect(mock.getIndex()).toBe(2);

    // User taps X button -> unmounts both sheet and departure in the same commit
    unregDep();
    unregSheet();
    await flushMicrotasks();

    expect(mock.getIndex()).toBe(0);
    expect(onSheetBack).not.toHaveBeenCalled();
    expect(onDepBack).not.toHaveBeenCalled();

    ctrl.destroy();
  });

  it('coalesces StrictMode mount-unmount-mount and sheet swaps with zero extra history pops', async () => {
    const mock = createMockWindow();
    const ctrl = new BackNavigationController(mock.win);
    const onBack = vi.fn();

    // StrictMode: mount -> unmount -> remount in same tick
    const unreg1 = ctrl.register(() => onBack);
    unreg1();
    const unreg2 = ctrl.register(() => onBack);
    await flushMicrotasks();
    expect(mock.getIndex()).toBe(1);

    // Sheet swap (detail -> picker) in same commit: net delta 0
    unreg2();
    const unregPicker = ctrl.register(() => onBack);
    await flushMicrotasks();
    expect(mock.getIndex()).toBe(1);
    expect(onBack).not.toHaveBeenCalled();

    unregPicker();
    await flushMicrotasks();
    expect(mock.getIndex()).toBe(0);

    ctrl.destroy();
  });

  it('invokes higher-priority inner layers first even when child effects register before parent', async () => {
    const mock = createMockWindow();
    const ctrl = new BackNavigationController(mock.win);
    const events: string[] = [];

    let unregDep: (() => void) | null = null;
    let unregSheet: (() => void) | null = null;

    // Simulate React running child useEffect (departure, priority 40) before parent (sheet, priority 30)
    unregDep = ctrl.register(() => () => {
      events.push('close-departure');
      unregDep?.();
    }, 40);
    unregSheet = ctrl.register(() => () => {
      events.push('close-sheet');
      unregSheet?.();
    }, 30);

    await flushMicrotasks();
    expect(mock.getIndex()).toBe(2);

    mock.simulateHardwareBack();
    await flushMicrotasks();
    expect(events).toEqual(['close-departure']);
    expect(mock.getIndex()).toBe(1);

    mock.simulateHardwareBack();
    await flushMicrotasks();
    expect(events).toEqual(['close-departure', 'close-sheet']);
    expect(mock.getIndex()).toBe(0);

    ctrl.destroy();
  });

  it('does not push while a programmatic pop is in flight (WebKit menu → sheet race)', async () => {
    vi.useFakeTimers();
    try {
      const mock = createMockWindow({ deferredGo: true });
      const ctrl = new BackNavigationController(mock.win);
      const events: string[] = [];
      let unregList: (() => void) | null = null;
      let unregSheet: (() => void) | null = null;
      unregList = ctrl.register(() => () => {
        events.push('list');
        unregList?.();
      }, 10);
      const unregMenu = ctrl.register(() => () => events.push('menu'), 50);
      await flushMicrotasks();
      expect(mock.getIndex()).toBe(2);

      // Menu item tapped: menu closes (go(-1) queued) and the lazy sheet registers before it lands.
      unregMenu();
      await flushMicrotasks();
      unregSheet = ctrl.register(() => () => {
        events.push('sheet');
        unregSheet?.();
      }, 30);
      await flushMicrotasks();
      await vi.runAllTimersAsync();
      await flushMicrotasks();

      expect(ctrl.getDepth()).toBe(2);
      expect(mock.getIndex()).toBe(2);
      expect(mock.getLength()).toBe(3);

      // Back closes the sheet only (not the list).
      mock.simulateHardwareBack();
      await flushMicrotasks();
      expect(events).toEqual(['sheet']);
      expect(mock.getIndex()).toBe(1);
      ctrl.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('resyncs from history.state when the popstate of a programmatic pop never arrives', async () => {
    vi.useFakeTimers();
    try {
      const mock = createMockWindow({ deferredGo: true, dropPopstate: true });
      const ctrl = new BackNavigationController(mock.win);
      const unregA = ctrl.register(() => () => {}, 30);
      await flushMicrotasks();
      expect(mock.getIndex()).toBe(1);
      unregA();
      await flushMicrotasks();
      await vi.advanceTimersByTimeAsync(10);
      expect(mock.getIndex()).toBe(0);
      // Without the fallback, this register would be swallowed forever.
      ctrl.register(() => () => {}, 30);
      await flushMicrotasks();
      expect(mock.getIndex()).toBe(0);
      await vi.advanceTimersByTimeAsync(700);
      await flushMicrotasks();
      expect(mock.getIndex()).toBe(1);
      expect(ctrl.getDepth()).toBe(1);
      ctrl.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});
