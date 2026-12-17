import { lazy, Suspense, useEffect, useMemo, type ComponentType, type LazyExoticComponent } from 'react';
import { PanelLeft } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AppProvider, useApp } from './state/AppContext';
import { DetailPage } from './pages/DetailPage';
import { Toast } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PwaProvider } from './hooks/usePwaUpdate';
import { getSkyTheme } from './utils/skyTheme';
import { applyThemeColor, EMPTY_PANE_THEME_COLOR, LIST_THEME_COLOR } from './lib/themeColor';
import type { SheetState } from './types';

// Heavy / rarely-opened surfaces are code-split so the initial bundle stays lean (§7.5).
// One delayed retry rides out a flaky connection; a stale-build 404 triggers the one-shot
// reload in main.tsx (`vite:preloadError`), and ErrorBoundary catches anything left.
function retryImport<T>(loader: () => Promise<T>): () => Promise<T> {
  return () => loader().catch(() => new Promise<T>((resolve, reject) => {
    window.setTimeout(() => loader().then(resolve, reject), 800);
  }));
}

const MapModal = lazy(retryImport(() => import('./pages/MapModal')));
// Signed-out and List surfaces stay out of the phone Detail critical path (SW-precached).
const LoginScreen = lazy(retryImport(() => import('./pages/LoginScreen').then((m) => ({ default: m.LoginScreen }))));
const ListPage = lazy(retryImport(() => import('./pages/ListPage').then((m) => ({ default: m.ListPage }))));
const LIST_FALLBACK = <div className="list-canvas h-full w-full" aria-busy="true" />;
const LOGIN_FALLBACK = <div className="fixed inset-0 bg-[#0B1426]" aria-busy="true" />;

function lazyNamed<K extends string>(
  loader: () => Promise<Record<K, ComponentType>>,
  name: K,
): LazyExoticComponent<ComponentType> {
  const load = retryImport(loader);
  return lazy(() => load().then((m) => ({ default: m[name] })));
}

const SHEETS: Record<Exclude<SheetState, null>['kind'], LazyExoticComponent<ComponentType>> = {
  dayDetail: lazyNamed(() => import('./components/DayDetailSheet'), 'DayDetailSheet'),
  units: lazyNamed(() => import('./components/UnitsSheet'), 'UnitsSheet'),
  dataSource: lazyNamed(() => import('./components/DataSourceSheet'), 'DataSourceSheet'),
  compare: lazyNamed(() => import('./components/CompareSourcesSheet'), 'CompareSourcesSheet'),
  notifications: lazyNamed(() => import('./components/NotificationsSheet'), 'NotificationsSheet'),
  report: lazyNamed(() => import('./components/ReportIssueSheet'), 'ReportIssueSheet'),
  warning: lazyNamed(() => import('./components/WarningSheet'), 'WarningSheet'),
  cityPreview: lazyNamed(() => import('./components/CityPreviewSheet'), 'CityPreviewSheet'),
};

function SheetHost() {
  const { sheet, closeSheet, showToast } = useApp();
  if (!sheet) return null;
  const Active = SHEETS[sheet.kind];
  return (
    <ErrorBoundary
      resetKey={sheet}
      fallback={null}
      onError={() => {
        closeSheet();
        showToast(navigator.onLine === false ? "You're offline — try again when connected" : "Couldn't open that. Please try again.");
      }}
    >
      <Suspense fallback={null}>
        <Active />
      </Suspense>
    </ErrorBoundary>
  );
}

function MapHost() {
  const { map, closeMap, showToast } = useApp();
  if (!map) return null;
  return (
    <ErrorBoundary
      fallback={null}
      onError={() => {
        closeMap();
        showToast(navigator.onLine === false ? "You're offline — the map needs a connection" : "Couldn't open the map. Please try again.");
      }}
    >
      <Suspense fallback={null}>
        <MapModal />
      </Suspense>
    </ErrorBoundary>
  );
}

/** Last-resort screen instead of a blank page if rendering crashes. */
function CrashScreen() {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 px-8 text-center text-white" style={{ background: 'linear-gradient(180deg, #2C3E6B 0%, #48505B 100%)' }}>
      <p className="text-[20px] font-semibold">Something went wrong</p>
      <p className="max-w-xs text-[15px] text-white/75">The app hit an unexpected error. Reloading usually fixes it.</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-full bg-white px-6 py-3 text-[16px] font-semibold text-[#1C2333] active:scale-[0.98]"
      >
        Reload
      </button>
    </div>
  );
}

function EmptyDetailPane() {
  return (
    <main className="flex h-full items-center justify-center px-8 text-center" style={{ background: `linear-gradient(180deg, ${EMPTY_PANE_THEME_COLOR} 0%, #5B7FB0 55%, #8FB0D6 100%)` }}>
      <p className="max-w-xs text-[17px] leading-snug text-white/85">
        Search for a city in the sidebar to see its forecast here.
      </p>
    </main>
  );
}

function Shell() {
  const { view, locations, isWide, sidebarOpen, setSidebarOpen, forecasts, activeLocationId, nowMs } = useApp();

  const showList = !isWide && (view === 'list' || locations.length === 0);
  const activeForecast = forecasts[activeLocationId]?.forecast ?? null;

  // Sync <meta theme-color> + first-paint cache with the visible scene (§3.2).
  const themeColor = useMemo(() => {
    if (showList) return LIST_THEME_COLOR;
    if (locations.length === 0) return EMPTY_PANE_THEME_COLOR;
    if (!activeForecast) return null;
    try {
      return getSkyTheme(activeForecast, nowMs).themeColor;
    } catch {
      return null;
    }
  }, [showList, locations.length, activeForecast, nowMs]);

  useEffect(() => {
    if (themeColor) applyThemeColor(themeColor);
  }, [themeColor]);

  return (
    <div className="app-viewport">
      {isWide ? (
        <div className="flex h-full w-full">
          {sidebarOpen && (
            <aside
              className="relative h-full w-[320px] shrink-0 overflow-hidden border-r border-white/10 min-[1280px]:w-[340px]"
              aria-label="Locations"
            >
              <Suspense fallback={LIST_FALLBACK}>
                <ListPage variant="sidebar" />
              </Suspense>
            </aside>
          )}
          <div className="relative h-full min-w-0 flex-1 overflow-hidden">
            {locations.length > 0 ? <DetailPage /> : <EmptyDetailPane />}
            <button
              type="button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              aria-pressed={sidebarOpen}
              className="liquid-glass-pill absolute left-4 z-50 flex h-11 w-11 items-center justify-center rounded-full text-white"
              style={{ top: 'var(--safe-top-pad)' }}
            >
              <PanelLeft size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : showList ? (
        <Suspense fallback={LIST_FALLBACK}>
          <ListPage variant="page" />
        </Suspense>
      ) : (
        <DetailPage />
      )}

      <SheetHost />
      <MapHost />
      <Toast />
    </div>
  );
}

function Gate() {
  const auth = useAuth();

  if (auth.loading) {
    // Returning from Google (redirect flow): show the login card with a spinner, not a blank page.
    if (auth.signingIn) {
      return (
        <LoginScreen
          accessDenied={false}
          email={null}
          authError={null}
          busy
          onSignIn={auth.signInWithGoogle}
          onSignOut={auth.signOutUser}
        />
      );
    }
    return <div className="fixed inset-0" aria-busy="true" />;
  }

  if (!auth.uid) {
    return (
      <LoginScreen
        accessDenied={auth.accessDenied}
        email={auth.email}
        authError={auth.authError}
        busy={auth.signingIn}
        onSignIn={auth.signInWithGoogle}
        onSignOut={auth.signOutUser}
      />
    );
  }

  return (
    <AppProvider key={auth.uid}>
      <Shell />
    </AppProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary fallback={<CrashScreen />}>
      <PwaProvider>
        <AuthProvider>
          <Suspense fallback={LOGIN_FALLBACK}>
            <Gate />
          </Suspense>
        </AuthProvider>
      </PwaProvider>
    </ErrorBoundary>
  );
}
