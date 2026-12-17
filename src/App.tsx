import { lazy, Suspense, useEffect, useMemo, type ComponentType, type LazyExoticComponent } from 'react';
import { PanelLeft } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AppProvider, useApp } from './state/AppContext';
import { LoginScreen } from './pages/LoginScreen';
import { DetailPage } from './pages/DetailPage';
import { ListPage } from './pages/ListPage';
import { Toast } from './components/Toast';
import { PwaProvider } from './hooks/usePwaUpdate';
import { getSkyTheme } from './utils/skyTheme';
import type { SheetState } from './types';

const LIST_THEME_COLOR = '#48505B';
const THEME_COLOR_KEY = 'weather_last_theme_color_v1';

// Heavy / rarely-opened surfaces are code-split so the initial bundle stays lean (§7.5).
const MapModal = lazy(() => import('./pages/MapModal'));

function lazyNamed<K extends string>(
  loader: () => Promise<Record<K, ComponentType>>,
  name: K,
): LazyExoticComponent<ComponentType> {
  return lazy(() => loader().then((m) => ({ default: m[name] })));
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

function applyThemeColor(color: string) {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && meta.getAttribute('content') !== color) meta.setAttribute('content', color);
  document.documentElement.style.backgroundColor = color;
  try {
    window.localStorage.setItem(THEME_COLOR_KEY, color);
  } catch {
    /* ignore */
  }
}

function SheetHost() {
  const { sheet } = useApp();
  if (!sheet) return null;
  const Active = SHEETS[sheet.kind];
  return (
    <Suspense fallback={null}>
      <Active />
    </Suspense>
  );
}

function EmptyDetailPane() {
  return (
    <div className="flex h-full items-center justify-center px-8 text-center" style={{ background: 'linear-gradient(180deg, #3A5A8C 0%, #5B7FB0 55%, #8FB0D6 100%)' }}>
      <p className="max-w-xs text-[17px] leading-snug text-white/85">
        Search for a city in the sidebar to see its forecast here.
      </p>
    </div>
  );
}

function Shell() {
  const { view, locations, isWide, sidebarOpen, setSidebarOpen, map, forecasts, activeLocationId, nowMs } = useApp();

  const showList = !isWide && (view === 'list' || locations.length === 0);
  const activeForecast = forecasts[activeLocationId]?.forecast ?? null;

  // Sync <meta theme-color> + first-paint cache with the visible scene (§3.2).
  const themeColor = useMemo(() => {
    if (showList) return LIST_THEME_COLOR;
    if (!activeForecast) return null;
    try {
      return getSkyTheme(activeForecast, nowMs).themeColor;
    } catch {
      return null;
    }
  }, [showList, activeForecast, nowMs]);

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
              <ListPage variant="sidebar" />
            </aside>
          )}
          <main className="relative h-full min-w-0 flex-1 overflow-hidden">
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
          </main>
        </div>
      ) : showList ? (
        <ListPage variant="page" />
      ) : (
        <DetailPage />
      )}

      <SheetHost />
      {map && (
        <Suspense fallback={null}>
          <MapModal />
        </Suspense>
      )}
      <Toast />
    </div>
  );
}

function Gate() {
  const auth = useAuth();

  if (auth.loading) {
    return <div className="fixed inset-0" aria-busy="true" />;
  }

  if (!auth.uid) {
    return (
      <LoginScreen
        accessDenied={auth.accessDenied}
        email={auth.email}
        authError={auth.authError}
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
    <PwaProvider>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </PwaProvider>
  );
}
