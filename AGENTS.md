# AGENTS.md — Weather PWA Handoff & Engineering Guide

This file is the canonical reference for any AI coding agent or developer working in `/Volumes/bakyelli/Documents/Code/Weather`. The full product, visual and engineering specification lives in [SPEC.md](./SPEC.md); reference screenshots live in `./Photos-1-001 (6)/` (`IMG_0087`–`IMG_0094`, `1284×2778 @3x` = `428×926` CSS px — never delete or alter them).

## 1. Project Overview
**Weather** is a private, personal Progressive Web App that recreates the iOS 26/27 Apple Weather experience (Liquid Glass chrome, full-bleed live sky scenes, synced Conditions / Precipitation / Wind forecast modes, radar, wind & temperature maps) for the owner's **Samsung Galaxy S26 Ultra**, **iPhone** and **iPad mini**.

- **Live URL:** `https://weather-app-bakyelli.web.app`
- **Firebase Project:** `weather-app-bakyelli` (Spark plan; Firestore Standard `(default)` in `eur3`; Google Sign-In enabled)
- **GitHub Repo:** `https://github.com/bakyelli/WeatherApp` (`origin` → `git@github.com:bakyelli/WeatherApp.git`)
- **Stack:** Vite 8 + React 19 + TypeScript + Tailwind CSS v4 (`@tailwindcss/vite`) + `vite-plugin-pwa` (Workbox `generateSW`) + Firebase Auth (Google Sign-In) + Cloud Firestore (persistent multi-tab cache) + Leaflet (lazy-loaded) + Vitest.
- **Default weather data:** Open-Meteo `ecmwf_ifs` (9 km, keyless) behind a provider-agnostic interface (`src/services/weather/types.ts` + `index.ts`). 8 built-in Open-Meteo models/blends with stitched fallbacks (`src/utils/stitch.ts`), plus optional BYOK adapters (Google Weather, OpenWeatherMap One Call, Pirate Weather, Tomorrow.io, WeatherAPI) whose keys are stored only in Firestore.
- **Maps:** RainViewer past-2h radar (512 px tiles, `zoomOffset: -1`, 150 ms scrub deferral) + shared Open-Meteo grid for the wind heatmap / particle streamlines (`WindCanvasLayer.ts`, ~30 fps `dt`-scaled, `dpr=1` trail, Mercator-spaced with antimeridian wrap) and fullscreen Temperature layer, plus tap-anywhere weather popover (`pointWeather.ts`) and saved-city pill navigation, on keyless Esri Light/Dark Gray Canvas basemaps with a separate labels pane above the overlays (Carto now watermarks keyless tiles — intentional deviation from SPEC §8.1); optional Google Maps basemap with a BYOK key.
- **Alerts:** Only official feeds (NWS direct; Phase 2 MGM/MeteoAlarm proxy). Never fabricate warnings.

## 2. Core Design Principles
- **Pixel fidelity to the screenshots:** Always-atmospheric dark chrome driven by each city's live sky (`src/utils/skyTheme.ts`); slate `#48505B` City List canvas. No light/dark toggle (intentional divergence from `Commuter`/`Life`).
- **Auto-commit, push & deploy after changes:** After verifying `npm test && npm run build` for any change, commit (`git push origin main` when updating the remote) and deploy the affected Firebase target(s) (`hosting` and/or `firestore:rules`) unless explicitly asked not to.
- **Metric storage, render-time conversion:** Store/cache `°C`, `km/h`, `mm`, `hPa`, `km`; convert in `src/utils/units.ts` at render time so unit switches are instant with zero network requests.
- **Timezone-safe "now" & DST/polar:** All local-time math uses the city's IANA timezone (`src/utils/time.ts`), never the browser timezone. `openMeteo.ts` converts Open-Meteo's single-offset timestamps to true instants and relabels them to the real IANA wall clock (25 h fall-back days with unique timeline keys; epoch-based ordering) and turns polar `00:00` sunrise/sunset sentinels into `null` + `DailyPoint.polar` (`'day' | 'night'`).
- **Stale-while-revalidate & backoff:** `src/services/cache.ts` (10 min fresh / 24 h SWR, lossless v2 columnar/packed records ≈ 18 KB per full forecast, lazy LRU flush on `localStorage`) + request dedupe, abort on unmount, and per-key 429/5xx exponential backoff (30 s → 15 min) honoring `Retry-After` (`src/services/http.ts`). Pull-to-refresh bypasses the TTL and exponential backoff, but never an active 429 window. `useForecasts` tracks `online`/`offline` live; HTTP errors with cached data do not flag `offline`.
- **No secrets in the bundle:** Third-party keys live in Firestore `/appConfig/secrets` (shared, admin-writable) or `/users/{uid}/private/secrets` (personal) — never in source or `VITE_*` vars.

## 3. Device-Specific Guardrails (Do Not Regress!)
1. **Edge-to-edge sky on iOS/iPadOS:** `viewport-fit=cover`, `apple-mobile-web-app-status-bar-style="black-translucent"`, `<meta name="theme-color">` synced to the active view (List `#48505B`; Detail = active city's `skyTheme.themeColor`, cached in `localStorage` `weather_last_theme_color_v1` for first paint).
2. **iPadOS Standalone Status-Bar Clearance:** `index.html` adds `.ipados-standalone`; `src/index.css` sets `--safe-top-pad: calc(env(safe-area-inset-top, 0px) + 0.75rem)` and `.ipados-standalone { --safe-top-pad: calc(max(env(safe-area-inset-top, 0px), 22px) + 0.25rem); }`.
3. **Responsive tiers:** iPad mini portrait is `744px` — use `min-[720px]:` (2-column City List, 3-column bento grid, `max-w-[680px]` detail column) and `min-[1024px]:` (persistent split view: `320px`/`340px` sidebar list + right detail pane, 4-column bento grid). Keep `orientation: 'any'` in `vite.config.ts`.
4. **Horizontal Scroll Lock & Gesture Arbitration:**
   - `html, body, #root` use `overflow-x: clip; overscroll-behavior-x: none; overscroll-behavior-y: none; touch-action: manipulation;`. **Never** change `overflow-x: clip` to `hidden` (breaks `position: sticky`).
   - `.hourly-strip` uses `overscroll-behavior-x: contain; touch-action: pan-x pan-y;` + `data-no-pager="true" data-no-ptr="true"` so horizontal scrolling never swipes to the next city.
   - Embedded map preview has `pointer-events: none` on the inner map; fullscreen map uses `data-no-pager`/`data-no-ptr`.
   - `usePullToRefresh.ts` refreshes forecasts in-app (no PWA reload).
5. **Performance & bundle budget:** Never `setState` per scroll pixel — drive the collapsing hero / sticky hourly header via CSS custom properties updated in `requestAnimationFrame`. Sky animations pause when hidden or under `prefers-reduced-motion`. `SkyBackground` uses 3-group SVG stars (not per-star animations) and 160×160 `blob:` cloud textures generated across 2 idle callbacks. City cards use CSS-only mini skies (no per-card rAF loops). `LoginScreen`, `ListPage`, `ListMenu`, `SearchOverlay`, `BentoGrid`, sheets, Leaflet, `MapModal`, `firebase/firestore`, and BYOK adapters are lazy-loaded (keep eager JS ≈ ≤160 KB gz, currently ~159 KB gz; `retryImport` + `ErrorBoundary` wrap lazy surfaces). Wind streamlines run ~30 fps `dt`-scaled on a `dpr=1` trail canvas and pause on move/offscreen/hidden.
6. **Android Back:** `src/utils/backNavigation.ts` LIFO history stack (`'__weatherBackDepth'`): Detail 0, List 10, Edit/Search 20, Sheets 30, Map 40, Map probe 45, Menu/Map popovers 50. List (10), Sheets (30), and Map (40) are registered eagerly in `AppContext.tsx` (and Edit/Search/Menu in `ListPage.tsx`) so pressing Back while a lazy chunk loads never pops the wrong view. `syncHistoryNow` defers pushes while a programmatic `history.go()` is in flight (with a 600 ms `popstate` fallback) to avoid a WebKit race.
7. **Accessibility & accepted deviations:** Minimum `12px` text (map attribution may be `10px`), `tabular-nums` on all numbers, ARIA roles on the mode switcher (`tablist`/`tab`), overflow menu (`menu`/`menuitem`/`menuitemradio`), page indicator, and carousel/slides (`region`/`group`). Keyboard nav: roving `tabIndex` in `HourlyCard`, `↑/↓/Home/End` in `DailyCard` (with `stopPropagation`), focus trap & restore in `Sheet` and `MapModal`, and `sr-only` suffixes instead of overriding `aria-label`s (WCAG 2.5.3). Accepted deviations:
   - `meta-viewport` keeps `maximum-scale=1.0, user-scalable=no` (per SPEC §3.2; plus an iOS `gesturestart` guard) and fixed `px` typography (scaled to the reference screenshots, with Apple-only SF Pro 100 hero temp weight and a `max-height: 500px` landscape compact hero). iOS ignores `user-scalable=no`.
   - **Bright-sky contrast tradeoff:** `clear-day` cards measure ~4.32–4.44:1 (vs 4.5:1) and `hero-city` over bright clouds ~2.48–2.90:1 (with `text-shadow` and a subtle daytime top vignette) to preserve Apple Weather daytime palette fidelity.
8. **PWA updates & caching:** `registerType: 'autoUpdate'`. `PwaProvider` (in `src/hooks/usePwaUpdate.ts`) wraps `<AuthProvider>` at the root of `App.tsx` and calls `useRegisterSW` exactly once. `onNeedReload` follows `src/lib/pwaPolicy.ts`: reloads immediately within 6 s of boot or while hidden, otherwise shows the transient **Update** pill and reloads when next backgrounded (never mid-interaction). `vite:preloadError` triggers a one-shot reload (max once per 30 s). Workbox `navigateFallbackDenylist` includes `/^\/__\//`, `/^\/api\//`, and `/^\/robots\.txt$/` (critical because `authDomain` is same-origin). Never call `useRegisterSW` anywhere else.
9. **Collapsed-hero 26 px fade (SPEC §5.1.1):** The detail scroll pane still uses **no `mask-image` / `clip-path`** — in Chromium either makes the pane a Backdrop Root and every card loses its blur. Instead, `DetailPage` applies **per-card self-masking** (`fadeMaskFor` in `src/pages/detailLayout.ts`, `HERO_FADE_PX = 26`) only to the glass card currently crossing the collapsed-hero line, keeping `backdrop-filter` blur intact while providing the 26 px soft fade. `stickyExitOpacity` fades the pinned Hourly header to `0` before its last 12 px so the switcher pill is never sliced. Don't move `mask-image` onto the scroll pane itself.
10. **Liquid Glass CSS:** In `src/index.css`, write only the unprefixed `backdrop-filter`. Lightning CSS adds `-webkit-backdrop-filter`, and a hand-written pair gets collapsed into the prefixed form only, which loses the blur on Android Chrome.

## 4. Architecture & Key Files
- `src/App.tsx` — App shell, auth gating, view routing (List ↔ Detail), split-view layout, sheet/map coordination.
- `src/state/AppContext.tsx` — `useApp()` app state: locations, settings, forecasts, active index, sheets, map modal, toasts.
- `src/types.ts` — Shared app & Firestore types (`AppLocation`, `UserSettings`, `UnitSettings`, `WeatherIconId`, …).
- `src/lib/firebase.ts` — Firebase App/Auth init via `initializeAuth` without a proactive `browserPopupRedirectResolver` (avoids awaiting `gapi` on mobile/Safari before first paint) + lazy `loadFirestore()` (dynamic `firebase/firestore` import with persistent multi-tab cache, retry/backoff, and `terminate` + `clearIndexedDbPersistence` on sign-out); local preview mode when `VITE_FIREBASE_API_KEY` is empty. Helpers in `src/lib/{authFlow,pwaPolicy,themeColor}.ts`.
- **First paint without Firestore:** cloud mode hydrates `AppContext` synchronously from a per-uid `localStorage` mirror (`weather_cloud_mirror_v1`: locations + settings, never secrets; cleared on sign-out alongside forecast cache and Firestore IndexedDB). Keep eager JS ≈ ≤160 KB gz.
- `src/contexts/AuthContext.tsx` — Google Sign-In (`signInWithRedirect` in standalone PWAs; `signInWithPopup` with redirect fallback in browser tabs; `browserPopupRedirectResolver` passed explicitly and `getRedirectResult` only called when the redirect `sessionStorage` marker is set) + client-side `VITE_ALLOWED_EMAILS` UX check.
- `src/services/storage.ts` — Firestore CRUD for locations, settings (flushed on `pagehide`/unmount) and secrets + `localStorage` fallback with cross-tab sync (`weather_locations_v1`, `weather_settings_v1`, `weather_secrets_v1`).
- `src/services/weather/` — Provider types/catalog (`types.ts`), registry & dispatcher (`index.ts`), Open-Meteo adapter (`openMeteo.ts`, omits redundant `uv_index`/`uv_index_max` when `uvSupplement` runs, DST/polar-safe, tested), BYOK adapters (`googleWeather.ts`, `owmOneCall.ts`, `pirateWeather.ts`, `tomorrowIo.ts`, `weatherApi.ts`, lazy-loaded via dynamic `import()` in `index.ts`; shared timezone-safe helpers in `byokCommon.ts`, tested in `byok.test.ts`). `fetchForecast` always hits the network (the cache lives in `useForecasts`/`cache.ts`).
- `src/services/{cache,http,geocoding,alerts,airQuality}.ts` — v2 columnar/packed SWR forecast cache (~18 KB/full forecast, lazy LRU flush), `HttpError`/`Retry-After`/backoff helpers (`http.ts`), Open-Meteo geocoding + reverse geocode, official alerts, AQI.
- `src/hooks/` — `useForecasts.ts` (SWR orchestration, day rollover & expired-alert filtering, live offline flag, backoff, 30 s clock tick), `useUserLocation.ts`, `usePullToRefresh.ts`, `usePwaUpdate.ts`, `useMediaQuery.ts`.
- `src/utils/` — `units.ts`, `time.ts`, `wmo.ts`, `sunMoon.ts` (dusk `[−30,+20]`, dawn `[−45,+40]`), `moon.ts` (Meeus phase/illumination/rise/set), `outlook.ts` (`precipTotals`, `precipOutlook`, `daySummary`), `rollover.ts` (city-local midnight rollover & expired-alert filtering), `skyTheme.ts`, `forecastCharts.ts`, `stitch.ts`, `backNavigation.ts` (with Vitest suites).
- `src/pages/` — `LoginScreen.tsx` (lazy), `DetailPage.tsx` (pager + `CityDetail`, pure layout/fade helpers in `detailLayout.ts`), `ListPage.tsx` (lazy, `page` | `sidebar` variants), `MapModal.tsx` (lazy).
- `src/components/` — Detail: `HourlyCard`, `ModeSwitcher`, `DailyCard`, `TempRangeBar`, `PrecipDayBars`, `WindSparkline`, `BentoGrid` (lazy, incl. Moon & Precipitation tiles), `BottomToolbar`, `WarningBanner`, `MapPreviewCard`. List: `CityCard` (incl. imminent-rain hint), `SearchOverlay` (lazy, clearable recent searches), `CityPreviewSheet`, `ListMenu` (lazy), `searchUtils.ts` (`foldText` diacritic matching, recents, `cardPrecipHint`). Sheets & chrome: `Sheet`, `DayDetailSheet` (incl. moon tile, 24 h precip totals, `daySummary`), `UnitsSheet`, `DataSourceSheet` (incl. `City Overrides` with `Reset`), `CompareSourcesSheet`, `NotificationsSheet`, `ReportIssueSheet`, `WarningSheet`, `Toast`, `ErrorBoundary` (shared sheet primitives in `sheetUi.tsx`). Visuals: `icons/WeatherIcons.tsx` (unified 3-lobe SF `Cloud` silhouette), `sky/SkyBackground.tsx`, `sky/CityCardSky.tsx`, `map/WeatherMap.tsx`, `map/WindCanvasLayer.ts`, `map/pointWeather.ts`.

## 5. Firestore Collections & Security Rules (`firestore.rules`)
Everything is **explicitly default-denied** unless matched. All client-accessible paths require a verified allowlisted email (`isAllowedUser()`), owner isolation (`request.auth.uid == uid`), exact-key (`hasOnly` + `hasAll`) schema validation, and `createdAt` immutability on location updates:
- `/appConfig/secrets` — Shared optional BYOK keys (`googleMapsApiKey`, `googleWeatherApiKey`, `openWeatherApiKey`, `pirateWeatherApiKey`, `tomorrowApiKey`, `weatherApiKey`, `mapTilerApiKey`; each `0..250` chars) + `updatedAt`. `get`-only for allowlisted users, write/delete for admin `bakyelli@gmail.com`.
- `/users/{uid}/profile/settings` — `UserSettings` (exact 8 keys incl. 6-key `units` map).
- `/users/{uid}/private/secrets` — Personal BYOK keys (same schema as shared secrets; `get` only, no `list`).
- `/users/{uid}/locations/{locationId}` — Saved cities (exact 15 keys, `id == locationId`, manual `order`, optional `providerOverride`).
- Phase 2 server-only collections (`push_subscriptions`, `weather_cache`, `alert_dispatches`) are default-denied to clients.

### Adding Another Authorized User (Keep Both Places in Sync)
1. `firestore.rules` → allowlist inside `isAllowedUser()` (lowercase).
2. `.env.local` → `VITE_ALLOWED_EMAILS` (comma-separated lowercase).
3. *(Phase 2 only)* `functions/src/index.ts` → `ALLOWED_EMAILS`.
Then rebuild and deploy `firestore:rules` and `hosting`.

## 6. Firebase Provisioning Notes
- Project, Firestore `(default)` in `eur3`, and the Web App ("Weather Web") were created with the Firebase CLI (`--non-interactive`).
- Google Sign-In and `googleSignIn.authorizedRedirectUris` (both `firebaseapp.com` and `web.app` `/__/auth/handler`) were configured non-interactively via the CLI's `auth` deploy target (`firebase deploy --only auth`). The committed `firebase.json` intentionally omits the `auth` block.
- `VITE_FIREBASE_AUTH_DOMAIN` in `.env.local` is set to `weather-app-bakyelli.web.app` (same-origin so standalone iOS/Android redirects stay inside the app origin).
- Authorized domains: `localhost`, `weather-app-bakyelli.firebaseapp.com`, `weather-app-bakyelli.web.app`.
- **Hosting (`firebase.json`):** `/assets/**` is served `public, max-age=31536000, immutable`; `/`, `**/*.html`, extensionless routes (`**/!(*.*)`), `/sw.js`, and `/manifest.webmanifest` are served `no-cache`. The SPA rewrite is narrowed to `**/!(*.*)` so missing asset chunks return `404` instead of `index.html`. `public/robots.txt` disallows crawling (`Disallow: /`).
- `.env.local` holds the Web App config (`npx -y firebase-tools@latest apps:sdkconfig WEB --project weather-app-bakyelli`). It is gitignored — never commit or paste it.

## 7. Build, Test & Deploy Commands
Always run commands from `/Volumes/bakyelli/Documents/Code/Weather` (Node lives in `~/.local/node/current/bin`; prefix with `export PATH=$HOME/.local/node/current/bin:$PATH;` if `node` is not on PATH).

> **`node_modules` is a symlink** to a local-disk install (`~/.local/share/weather-pwa-deps/node_modules`) because `npm install` over the SMB share is extremely slow. Don't delete or replace it; `.gitignore` lists `node_modules` **without** a trailing slash so the symlink stays ignored. A fresh clone on a local disk just runs `npm install` normally.

```bash
# 1. Run all unit tests (Vitest)
npm test

# 2. Typecheck & build frontend PWA (outputs to dist/)
npm run build

# 3. Optional: build local-storage-only preview (bypasses Google OAuth)
VITE_FIREBASE_API_KEY="" npx vite build --outDir dist-verify
npx vite preview --outDir dist-verify --port 4173
# (Delete dist-verify/ when finished!)

# 4. Targeted Firebase deploys (project pinned in .firebaserc -> weather-app-bakyelli)
npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes --project weather-app-bakyelli --non-interactive
npx -y firebase-tools@latest deploy --only hosting --project weather-app-bakyelli --non-interactive

# 5. Commit and push
git add -A && git commit -m "..." && git push origin main
```
