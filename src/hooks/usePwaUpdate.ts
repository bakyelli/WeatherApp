import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { updateReloadPolicy } from '../lib/pwaPolicy';

const AUTO_CHECK_MIN_GAP_MS = 60_000;
const PERIODIC_CHECK_MS = 30 * 60_000;
const BOOT_AT = typeof performance !== 'undefined' ? performance.now() : 0;

export interface PwaUpdateState {
  updateAvailable: boolean;
  checking: boolean;
  checkStatus: string | null;
  buildLabel: string;
  checkForUpdate: () => Promise<void>;
  applyUpdate: () => Promise<void>;
  reloadApp: () => void;
}

function formatBuildTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Current build';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

/**
 * Manages PWA Service Worker update discovery (compatible with `autoUpdate`
 * skipWaiting + controllerchange AND waiting SWs) and exposes manual
 * "Check for update", "Update now", and "Reload app" controls.
 */
function usePwaUpdateState(): PwaUpdateState {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const lastCheckMsRef = useRef(0);
  const [controllerUpdated, setControllerUpdated] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkStatus, setCheckStatus] = useState<string | null>(null);

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        registrationRef.current = registration;
      }
    },
    // Without this, vite-plugin-pwa force-reloads the page the moment a new build activates,
    // even mid-scroll or with a sheet open.
    onNeedReload() {
      setControllerUpdated(true);
      const policy = updateReloadPolicy({
        hidden: document.visibilityState === 'hidden',
        msSinceBoot: performance.now() - BOOT_AT,
      });
      if (policy === 'now') {
        window.location.reload();
        return;
      }
      const onHidden = () => {
        if (document.visibilityState !== 'hidden') return;
        document.removeEventListener('visibilitychange', onHidden);
        window.location.reload();
      };
      document.addEventListener('visibilitychange', onHidden);
    },
  });

  // With `autoUpdate`, a newly deployed SW skips waiting and triggers `controllerchange`
  // while the app stays open — surface the header Update pill instead of force-reloading mid-use.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    let hadController = Boolean(navigator.serviceWorker.controller);

    const handleControllerChange = () => {
      if (hadController) {
        setControllerUpdated(true);
      } else {
        hadController = true;
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  // Automatically check for new deployed builds on foreground resume & every 30 min
  useEffect(() => {
    const checkSilently = () => {
      const reg = registrationRef.current;
      if (!reg) return;
      const now = Date.now();
      if (now - lastCheckMsRef.current < AUTO_CHECK_MIN_GAP_MS) return;
      lastCheckMsRef.current = now;
      reg.update().catch(() => {
        // Ignore offline/network errors during silent checks
      });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkSilently();
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkSilently();
      }
    }, PERIODIC_CHECK_MS);

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const updateAvailable = needRefresh || controllerUpdated;

  const applyUpdate = useCallback(async () => {
    if (needRefresh) {
      await updateServiceWorker(true);
      return;
    }
    window.location.reload();
  }, [needRefresh, updateServiceWorker]);

  const checkForUpdate = useCallback(async () => {
    setChecking(true);
    setCheckStatus(null);
    try {
      let reg = registrationRef.current;
      if (!reg && 'serviceWorker' in navigator) {
        reg = (await navigator.serviceWorker.getRegistration()) ?? null;
        registrationRef.current = reg;
      }

      if (!reg) {
        setCheckStatus('No service worker active — tap Reload app to refresh.');
        return;
      }

      const prevScript = reg.active?.scriptURL ?? null;
      const prevController = navigator.serviceWorker.controller;
      lastCheckMsRef.current = Date.now();
      await reg.update();

      const installing = reg.installing;
      let sawNewWorker = Boolean(installing || reg.waiting);

      if (installing) {
        await new Promise<void>((resolve) => {
          const timeout = window.setTimeout(resolve, 4500);
          const onState = () => {
            if (
              installing.state === 'installed' ||
              installing.state === 'activated' ||
              installing.state === 'redundant'
            ) {
              window.clearTimeout(timeout);
              installing.removeEventListener('statechange', onState);
              resolve();
            }
          };
          installing.addEventListener('statechange', onState);
        });
      }

      const controllerChanged =
        Boolean(prevController) && navigator.serviceWorker.controller !== prevController;
      const activeChanged =
        Boolean(prevScript) && Boolean(reg.active?.scriptURL) && reg.active?.scriptURL !== prevScript;

      if (sawNewWorker || controllerChanged || activeChanged || reg.waiting || needRefresh) {
        setControllerUpdated(true);
        setCheckStatus('New version ready — tap Update now to load it.');
      } else {
        setCheckStatus('You are on the latest version.');
      }
    } catch {
      setCheckStatus('Could not check for updates right now. Check your connection.');
    } finally {
      setChecking(false);
    }
  }, [needRefresh]);

  const reloadApp = useCallback(() => {
    if (needRefresh) {
      void updateServiceWorker(true);
      return;
    }
    window.location.reload();
  }, [needRefresh, updateServiceWorker]);

  return {
    updateAvailable,
    checking,
    checkStatus,
    buildLabel: formatBuildTime(typeof __APP_BUILD_TIME__ === 'string' ? __APP_BUILD_TIME__ : ''),
    checkForUpdate,
    applyUpdate,
    reloadApp,
  };
}

const PwaContext = createContext<PwaUpdateState | null>(null);

/**
 * Registers the service worker once at the app root (outside auth gating, so signed-out
 * visitors and first launches still get install/offline/update support).
 */
export function PwaProvider({ children }: { children: ReactNode }) {
  const state = usePwaUpdateState();
  return createElement(PwaContext.Provider, { value: state }, children);
}

/** Reads PWA update state from the nearest <PwaProvider>. */
export function usePwaUpdate(): PwaUpdateState {
  const ctx = useContext(PwaContext);
  if (!ctx) throw new Error('usePwaUpdate must be used inside PwaProvider');
  return ctx;
}
