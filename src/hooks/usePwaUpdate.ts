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
import {
  buildForceRefreshUrl,
  formatBuildTime,
  formatVersionLabel,
  isRemoteNewer,
  parseVersionManifest,
  updateReloadPolicy,
  type VersionManifest,
} from '../lib/pwaPolicy';

const AUTO_CHECK_MIN_GAP_MS = 60_000;
const PERIODIC_CHECK_MS = 30 * 60_000;
const INITIAL_VERSION_CHECK_DELAY_MS = 2_500;
const BOOT_AT = typeof performance !== 'undefined' ? performance.now() : 0;

const APP_VERSION = typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : '1.0.0';
const APP_BUILD_ID = typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : '';
const APP_BUILD_TIME = typeof __APP_BUILD_TIME__ === 'string' ? __APP_BUILD_TIME__ : '';
const BUILD_LABEL = formatBuildTime(APP_BUILD_TIME);
const VERSION_LABEL = formatVersionLabel(APP_VERSION, APP_BUILD_TIME);

export type VersionStatus = 'unknown' | 'latest' | 'outdated';

export interface PwaUpdateState {
  updateAvailable: boolean;
  checking: boolean;
  checkStatus: string | null;
  appVersion: string;
  buildId: string;
  buildLabel: string;
  versionLabel: string;
  versionStatus: VersionStatus;
  latestVersionLabel: string | null;
  checkForUpdate: () => Promise<void>;
  applyUpdate: () => Promise<void>;
  forceRefresh: () => Promise<void>;
  reloadApp: () => void;
}

async function fetchRemoteVersion(): Promise<VersionManifest | null> {
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    return parseVersionManifest(json);
  } catch {
    return null;
  }
}

/**
 * Manages PWA Service Worker update discovery (compatible with `autoUpdate`
 * skipWaiting + controllerchange AND waiting SWs), live `/version.json` comparison,
 * and manual "Check for update", "Update now", and "Force refresh" controls.
 */
function usePwaUpdateState(): PwaUpdateState {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const lastCheckMsRef = useRef(0);
  const [controllerUpdated, setControllerUpdated] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkStatus, setCheckStatus] = useState<string | null>(null);
  const [versionStatus, setVersionStatus] = useState<VersionStatus>('unknown');
  const [latestVersionLabel, setLatestVersionLabel] = useState<string | null>(null);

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
      setVersionStatus('outdated');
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
  // while the app stays open — surface the Update pill instead of force-reloading mid-use.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    let hadController = Boolean(navigator.serviceWorker.controller);

    const handleControllerChange = () => {
      if (hadController) {
        setControllerUpdated(true);
        setVersionStatus('outdated');
      } else {
        hadController = true;
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  const checkRemoteVersion = useCallback(async (): Promise<{
    remote: VersionManifest | null;
    newer: boolean;
  }> => {
    const remote = await fetchRemoteVersion();
    if (!remote) return { remote: null, newer: false };
    const newer = isRemoteNewer(APP_BUILD_ID, remote);
    if (newer) {
      setVersionStatus('outdated');
      setLatestVersionLabel(formatVersionLabel(remote.version, remote.buildTime));
    } else if (!needRefresh && !controllerUpdated) {
      setVersionStatus('latest');
      setLatestVersionLabel(null);
    }
    return { remote, newer };
  }, [needRefresh, controllerUpdated]);

  // Automatically check `/version.json` & SW updates shortly after boot, on foreground resume, and every 30 min.
  useEffect(() => {
    const checkSilently = () => {
      const now = Date.now();
      if (now - lastCheckMsRef.current < AUTO_CHECK_MIN_GAP_MS) return;
      lastCheckMsRef.current = now;
      registrationRef.current?.update().catch(() => {
        // Ignore offline/network errors during silent checks
      });
      void checkRemoteVersion();
    };

    const bootTimer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') {
        void checkRemoteVersion();
      }
    }, INITIAL_VERSION_CHECK_DELAY_MS);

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
      window.clearTimeout(bootTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [checkRemoteVersion]);

  const updateAvailable = needRefresh || controllerUpdated || versionStatus === 'outdated';

  /**
   * Hard-refreshes the PWA: unregisters active service workers and clears CacheStorage
   * precaches (keeping localStorage auth, cities, settings, and weather intact), then
   * reloads with a cache-busting query param stripped on boot.
   */
  const forceRefresh = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      }
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
      }
    } catch {
      // Proceed with reload even if cache/SW cleanup partially fails
    }
    window.location.replace(buildForceRefreshUrl(window.location.href, Date.now()));
  }, []);

  const applyUpdate = useCallback(async () => {
    if (needRefresh) {
      await updateServiceWorker(true);
      return;
    }
    if (controllerUpdated) {
      window.location.reload();
      return;
    }
    await forceRefresh();
  }, [needRefresh, controllerUpdated, updateServiceWorker, forceRefresh]);

  const checkForUpdate = useCallback(async () => {
    setChecking(true);
    setCheckStatus(null);
    try {
      lastCheckMsRef.current = Date.now();
      let reg = registrationRef.current;
      if (!reg && 'serviceWorker' in navigator) {
        reg = (await navigator.serviceWorker.getRegistration()) ?? null;
        registrationRef.current = reg;
      }

      const prevScript = reg?.active?.scriptURL ?? null;
      const prevController = 'serviceWorker' in navigator ? navigator.serviceWorker.controller : null;

      const [remoteCheck] = await Promise.all([
        checkRemoteVersion(),
        reg ? reg.update().catch(() => undefined) : Promise.resolve(),
      ]);

      const installing = reg?.installing ?? null;
      const sawNewWorker = Boolean(installing || reg?.waiting);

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
        Boolean(prevController) &&
        'serviceWorker' in navigator &&
        navigator.serviceWorker.controller !== prevController;
      const activeChanged =
        Boolean(prevScript) && Boolean(reg?.active?.scriptURL) && reg?.active?.scriptURL !== prevScript;

      if (remoteCheck.newer || sawNewWorker || controllerChanged || activeChanged || reg?.waiting || needRefresh) {
        if (sawNewWorker || controllerChanged || activeChanged || reg?.waiting) {
          setControllerUpdated(true);
        }
        setVersionStatus('outdated');
        const nextLabel = remoteCheck.remote
          ? formatVersionLabel(remoteCheck.remote.version, remoteCheck.remote.buildTime)
          : null;
        setCheckStatus(
          nextLabel
            ? `New version ready (${nextLabel}) — tap Update now.`
            : 'New version ready — tap Update now to load it.',
        );
      } else if (remoteCheck.remote) {
        setVersionStatus('latest');
        setCheckStatus(`You are on the latest version (v${APP_VERSION}).`);
      } else if (!reg) {
        setCheckStatus('Could not reach server — tap Force refresh to reload.');
      } else {
        setCheckStatus('Could not verify server version. Check your connection.');
      }
    } catch {
      setCheckStatus('Could not check for updates right now. Check your connection.');
    } finally {
      setChecking(false);
    }
  }, [needRefresh, checkRemoteVersion]);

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
    appVersion: APP_VERSION,
    buildId: APP_BUILD_ID,
    buildLabel: BUILD_LABEL,
    versionLabel: VERSION_LABEL,
    versionStatus,
    latestVersionLabel,
    checkForUpdate,
    applyUpdate,
    forceRefresh,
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
