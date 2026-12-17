# Weather PWA — Complete Product, Visual & Engineering Specification

> **Document Purpose:** Canonical, implementation-ready specification for building and deploying a private, mobile-first **Weather Progressive Web App (PWA)** to **Firebase Hosting** (with Firebase Auth & Cloud Firestore), matching the visual design of the 8 reference screenshots in `./Photos-1-001 (6)/` and following the exact engineering conventions of the sibling repositories `../Commuter` and `../Life` (not `../NotesApp`).
>
> **Workspace Root:** `/Volumes/bakyelli/Documents/Code/Weather` (use relative paths in code so the repo stays portable).
> **Spec Date:** December 17, 2026
> **Target Devices:** Samsung Galaxy S26 Ultra (Android Chrome WebAPK), iPhone (iOS Safari Home Screen PWA), iPad mini (`744×1133` portrait / `1133×744` landscape, iPadOS Safari Home Screen PWA), plus modern desktop browsers.

---

## Table of Contents

1. [Executive Summary & Scope](#1-executive-summary--scope)
2. [Reference Screenshot Index](#2-reference-screenshot-index)
3. [Target Devices, Responsive Layout & Platform Guardrails](#3-target-devices-responsive-layout--platform-guardrails)
4. [Visual Design System & Exact Measurements](#4-visual-design-system--exact-measurements)
5. [Screen-by-Screen & Component Specifications](#5-screen-by-screen--component-specifications)
6. [Weather Data Sources, Accuracy & Pluggable Providers](#6-weather-data-sources-accuracy--pluggable-providers)
7. [Data Contracts, Caching & Performance Architecture](#7-data-contracts-caching--performance-architecture)
8. [Interactive Maps (Precipitation Radar & Animated Wind)](#8-interactive-maps-precipitation-radar--animated-wind)
9. [Tech Stack, Repository Blueprint & Build Config](#9-tech-stack-repository-blueprint--build-config)
10. [Firebase Architecture, Auth, Firestore & Security Rules](#10-firebase-architecture-auth-firestore--security-rules)
11. [Testing, Verification & Visual QA Checklist](#11-testing-verification--visual-qa-checklist)
12. [Phased Implementation Roadmap](#12-phased-implementation-roadmap)
13. [Step-by-Step Firebase Setup & Deployment Guide](#13-step-by-step-firebase-setup--deployment-guide)
14. [Appendix: Starter Prompt & Default Decisions](#14-appendix-starter-prompt--default-decisions)

---

## 1. Executive Summary & Scope

### 1.1 Product Vision
Build a fast, private, personal **Weather PWA** that looks and feels **identical** to the modern iOS 26/27 Apple Weather interface captured in `./Photos-1-001 (6)/IMG_0087.PNG`–`IMG_0094.PNG` — including its floating **Liquid Glass** chrome, full-bleed dynamic atmospheric sky backgrounds, photorealistic lunar phase, adaptive tinted forecast cards, synced **3-mode Conditions / Precipitation / Wind** hourly and 10-day forecast switcher, collapsing sticky headers, live precipitation and wind map previews, and dark-slate city list with floating search pill and overflow popover menu.

### 1.2 Alignment with Sibling Apps (`Commuter` & `Life`)
Follow the lightweight single-repo PWA architecture of `../Commuter` (primary blueprint — zero-cost Spark-plan Hosting + Auth + Firestore) and `../Life` (optional Blaze-plan Cloud Functions v2 blueprint for server-side proxying & Web Push):
- **Do NOT** emulate `../NotesApp` (which is a native SwiftUI/Kotlin/E2EE monorepo).
- **Same core stack:** Vite 8, React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), `vite-plugin-pwa` (Workbox `generateSW`), Firebase Auth (Google Sign-In with verified email allowlist), Cloud Firestore Standard in `eur3` with persistent multi-tab local cache, Leaflet (lazy-loaded), and Vitest.
- **Same conventions:** `AGENTS.md` + `CLAUDE.md` handoff docs, `VITE_FIREBASE_API_KEY=""` automatic `localStorage` preview mode (for headless UI checks without Google OAuth), `usePwaUpdate.ts`, `usePullToRefresh.ts`, `useUserLocation.ts`, `backNavigation.ts` (Android back-gesture LIFO stack), `iPadOS` standalone status-bar clearance, and `/appConfig/secrets` (admin-writable, allowlisted-user `get`-only) for optional shared API keys.
- **Important visual divergence from `Commuter`/`Life`:** Those apps expose a Light/Dark mode toggle and emphasize utilitarian surfaces. This Weather app is **always atmospheric/dark-chrome**, driven by the live sky scene of each city (and dark slate `#474F5A` on the City List), matching the screenshots pixel-for-pixel.
- **Hardware & account constraints (from user setup):**
  - The user's primary phone (**Samsung Galaxy S26 Ultra**) has corporate MDM blocking sideloaded APKs (`Install from unknown sources`). Never rely on sideloaded APKs — ship a standard installable PWA / WebAPK.
  - The user **does not hold an Apple Developer Program account**. Do **not** depend on Apple WeatherKit or APNs; treat Apple WeatherKit solely as an optional future proxy adapter.

### 1.3 What Is Faithful to Screenshots vs. Intentional Additions

| Category | Included Features |
| :--- | :--- |
| **1:1 Screenshot Fidelity (Required)** | City List with live-sky mini-cards, `My Location`, local times, warning triangle + headline (Barcelona), `H:/L:`, floating bottom search pill + voice icon; City List `...` Liquid Glass overflow menu (`Edit List`, `Notifications`, `Celsius`, `Fahrenheit`, `Units`, `Report an Issue`); City Detail with horizontal city paging, dynamic sky + clouds + rain + stars + moon phase, collapsing hero header (`MY LOCATION` / city / `6°` / condition / `H: L:` → `6° \| Cloudy`), Hourly Forecast card with **3-mode segmented switcher** (`Conditions`, `Precipitation`, `Wind`), collapsing sticky `HOURLY FORECAST` header preserving the switcher, spliced `Sunrise`/`Sunset` columns (including masked `Sunrise` pill over the wind line), 10-Day Forecast card synced to all 3 modes (absolute-color temp range bar + `Today` dot; 12 two-hour precip bars with daylight shading + `Today` white outline + `mm` + droplet `%`; 24-hour wind sparkline with night/day bands + dashed elapsed line + `Today` dot + gust band + color ramp + `min - max unit`), embedded `PRECIPITATION` and `WIND MAP` preview cards switching with mode, floating bottom Liquid Glass toolbar (Map button, overflowing page-dot pill with location arrow, List button). |
| **Intentional Additions (User-Requested)** | **1. Pluggable Data Source Selector** — starts free & keyless on **Open-Meteo ECMWF IFS 9 km** (most accurate free 10-day model for Turkey, verified against today's screenshots) and lets the user switch globally or per-city among 8 built-in free Open-Meteo models/blends plus optional BYOK/proxied providers, plus a compact **Compare Sources** modal. Accessible from the `...` overflow menu (`Data Source`) and the City Detail footer.<br>**2. Account, Cloud Sync & PWA Update** — Google Sign-In screen (matching `Commuter`/`Life`), build label, `Check for update` / `Update now` / `Reload app`, and `Sign out` tucked cleanly inside the overflow menu / `Report an Issue & App` sheet (plus a transient `Update` pill only when a new deploy is ready).<br>**3. Interactive Drill-Down & Below-Map Bento Grid** — Tapping any Hourly or 10-Day row opens a touch-scrubbable 24-hour Day Detail sheet; tapping the map opens a fullscreen interactive radar/wind map with timeline scrubber; below the embedded map preview card (off-screen below `IMG_0089`/`IMG_0094`), a compact 2-column bento grid shows `UV Index`, `Sunrise/Sunset`, `Feels Like`, `Humidity`, `Visibility`, `Pressure`, `Wind Compass`, and `Air Quality`. |
| **Out of Scope for Phase 1 (Optional Phase 2)** | Firebase Cloud Functions v2 backend (requires Blaze plan) for proxying CORS-restricted/secret APIs (MGM Turkey, MET Norway, MeteoAlarm CAP/EDR, Apple WeatherKit) and scheduled Web Push notifications (`public/push-sw.js` + VAPID). Native Android/iOS home screen widgets. Social/sharing features. |

### 1.4 Hard Engineering Rules
1. **Never commit or hardcode real API keys, tokens, or `.env.local` values.** Store optional third-party API keys strictly in Firestore `/appConfig/secrets` (shared) or `/users/{uid}/private/secrets` (personal) — never in source files or `VITE_*` build vars.
2. **Never fabricate government weather warnings.** Only show warning badges/banners (like `"Yellow Warning for Rain"`) when returned by an official alert feed (NWS, provider-native alerts, or Phase 2 MGM/MeteoAlarm proxy).
3. **Never change `overflow-x: clip` to `overflow-x: hidden`** on `html`, `body`, or `#root` — `hidden` breaks `position: sticky` headers.
4. **Never trigger React `setState` on every vertical scroll pixel.** Drive collapsing hero and sticky hourly header transitions through a CSS custom property (`--scroll-y` / `--scroll-p`) updated inside `requestAnimationFrame` for locked 60 FPS on mobile.
5. **Always store/cache canonical metric units** (`°C`, `km/h`, `mm`, `hPa`, `km`) and convert strictly at render time so switching `°C ↔ °F` or wind units is instantaneous with zero network requests.

---

## 2. Reference Screenshot Index

All 8 screenshots in `./Photos-1-001 (6)/` were captured at **`1284 × 2778` px** (`@3x` Retina = **`428 × 926` logical CSS px**), Display P3 (except `IMG_0091.PNG` sRGB). All measurements in Section 4 were converted to sRGB and divided by `3`.

| File | Screen | State / Mode | Key Visual Elements to Match |
| :--- | :--- | :--- | :--- |
| `IMG_0087.PNG` | City List | Default (6 cards visible) | Slate-grey canvas (`#48505B` → `#464E58`), bold `Weather` title, `44×44` circular glass `...` button, 6 live-sky cards (`Herrliberg` overcast + `My Location`, `New York` sunny + lens flare, `Izmir` indigo clear night, `Barcelona` dark clouds + falling rain + white warning triangle above `Yellow Warning for Rain`, `Mountain View` lavender dawn clouds, `Istanbul` dark starry night), floating bottom glass search pill (`Search for a city or airport` + mic). |
| `IMG_0088.PNG` | City Detail | Herrliberg (expanded) · **Conditions** | Overcast drifting clouds; expanded hero (`MY LOCATION`, `Herrliberg`, `6°` thin with overhanging `°`, `Cloudy`, `H:7° L:2°`); Hourly card (`Conditions` / `Temperature (°C)`, 3-segment switcher with active white cloud + yellow sun, `Now`, `16:36` Sunset, `17`, `18`, `19`); 10-Day card top rows (`Today` with cyan range bar + white dot/dark ring, `Fri`, `Sat 85%`, `Sun 90%`, `Mon 80%`); floating bottom glass bar (Map circle, center pill with location arrow + 7 dots + tiny rightmost overflow dot, List circle). |
| `IMG_0089.PNG` | City Detail | Herrliberg (scrolled) · **Conditions** | Collapsed pinned hero (`MY LOCATION`, `Herrliberg`, `6° \| Cloudy`) with soft fade mask; all 10 daily rows (`Today`..`Sat`, `62.7px` tall, thin inset hairlines, rain + snow icons, nearest-5% cyan probabilities); `☂ PRECIPITATION` map preview card peeking below (light map with blue/purple/red radar overlay). |
| `IMG_0090.PNG` | City Detail | Izmir (mid-scroll) · **Precipitation** | Deep indigo night sky with glowing textured moon behind upper-left of `Izmir`; mid-collapse `9°`; Hourly card (`Precipitation` / `Intensity • Chance of Rain`, active cyan droplet `#00C0E8`); `44×72px` rounded-rect bar tracks with 2 internal horizontal dashed lines, full-width dotted baseline, muted `0%` labels; 10-Day card (`50px` rows) with **12 two-hour vertical capsules** (dark night vs bright day bars, crisp white outline on `Today`'s current 18:00–20:00 bar 10, cyan bottom fill), `0 mm` / `1 mm` / `32 mm`, and droplet + `40%`–`85%` (droplet hidden on `0%`). |
| `IMG_0091.PNG` | City Detail | Izmir (scrolled) · **Wind** | Collapsed hero `Izmir` / `9° \| Clear` + moon; Hourly card (`Wind` / `Speed (km/h) • Gusts`, active wind glyph); columns separated by full-height vertical dashed lines; integer speed + muted `km/h`; continuous flush-bottom dual-series chart (dashed cyan past line, white dot with black ring at `Now`, solid cyan line, translucent gust band above, subtle cyan fill below); 10-Day card (`50px` rows) with 24h wind sparklines (night/day bands, dashed past + white dot on `Today`, `2 - 8 km/h` formatting). |
| `IMG_0092.PNG` | City List | Overflow `...` Menu Open | Floating `252 × 408px` dark Liquid Glass popover (`32px` radius) anchored top-right over `...`; 4 divider-separated groups: `Edit List` / `Notifications`, `✓ °C Celsius` / `°F Fahrenheit`, `Units`, `Report an Issue`. |
| `IMG_0093.PNG` | City Detail | San Francisco (expanded) · **Wind** | Lavender-to-dusty-rose dawn clouds (`#536394` → `#B67A86`); adaptive translucent cards tinting naturally from indigo top (`#595F93`) to mauve bottom (`#A97285`); Hourly Wind card with **spliced `07:19` Sunrise column** (sunrise icon in middle, `Sunrise` text inside card-tinted pill masking the wind line); `Today` sparkline white dot at ~07:20 right where daylight band starts; `Sun 3 - 28 km/h` showing **cyan → green → yellow-green** wind-speed color ramp; bottom pill with tiny leftmost overflow dot and active rightmost dot. |
| `IMG_0094.PNG` | City Detail | San Francisco (mid-scroll) · **Wind** | **Sticky collapsed Hourly Forecast header**: `🕒 HOURLY FORECAST` replaces `Wind / Speed (km/h) • Gusts` while the 3-segment switcher pill stays pinned on the right and hourly content clips cleanly underneath; `💨 WIND MAP` preview card peeking below (blue/teal/green wind heatmap + animated white streamlines + haloed city labels). |

---

## 3. Target Devices, Responsive Layout & Platform Guardrails

### 3.1 Breakpoint Matrix
*(Note: iPad mini portrait is `744px` — above Tailwind `sm:` `640px` and below `md:` `768px`. Follow `Commuter`/`Life` and always use `min-[720px]:` for iPad mini portrait!)*

| Viewport Tier | Width (CSS px) | Primary Device | City Detail Layout | City List Layout | Navigation Chrome |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Compact Phone** | `< 390px` | Older/small Android, iPhone SE | Full-bleed swipe pager, `14px` card side margins, slightly tighter hero temp (`clamp(76px, 23vw, 98px)`) & hourly slot width (`68px`). | 1-column cards, `14px` side margins. | Floating bottom glass bar (`46px` height). |
| **Standard / Large Phone** | `390–719px` | iPhone (`390–430px`), Galaxy S26 Ultra (`~412×915px`) | Exact screenshot layout (`20px` card margins, `388px` max reference width scaling fluidly to `100% - 40px`, `max-w-[540px]` centered if wide phone/foldable). | 1-column cards (`16px` margins, `12px` gap, `124px` height). | Floating bottom glass bar (Map, Page Pill, List). |
| **Tablet Portrait** | `720–1023px` | **iPad mini portrait (`744×1133`)** | Full-bleed swipe pager; centered content column `max-w-[680px]` (`24px` margins); 7–8 hourly columns visible; below-map bento grid uses **3 columns** (`grid-cols-3`). | **2-column CSS grid** (`min-[720px]:grid-cols-2 gap-3.5 max-w-4xl mx-auto`), centered floating search pill `max-w-[460px]`. | Floating bottom glass bar (Map, Page Pill, List), centered inside `max-w-[680px]`. |
| **Tablet Landscape & Desktop** | `≥ 1024px` | **iPad mini landscape (`1133×744`)**, larger iPads, desktop | **Persistent Apple-iPad-style split view:** Left `320px` (or `340px` at `≥ 1280px`) frosted dark-slate sidebar containing the live City List cards, `...` menu, and bottom search pill (collapsible via top-left sidebar toggle icon). Right pane renders full-bleed sky background + centered `max-w-[740px]` detail column + **4-column** below-map bento grid. Keyboard `ArrowUp`/`ArrowDown` (or `ArrowLeft`/`ArrowRight`) switches cities. | Rendered inside the left sidebar (with `...` menu & search pill). | Bottom bar scoped to the right detail pane; List button hidden when sidebar is open (or acts as collapse/expand toggle). |

### 3.2 Status Bar, Safe Areas & iPadOS Standalone Guardrails
1. **Edge-to-edge sky on iOS & iPadOS:**
   - Use `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover, maximum-scale=1.0, user-scalable=no" />` (matching `Commuter`/`Life`; ensure text stays crisp and `>= 12px` everywhere).
   - Use `<meta name="apple-mobile-web-app-capable" content="yes" />` and `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />` so the live sky gradient bleeds directly behind the white status-bar clock/battery icons (as in `IMG_0088`–`IMG_0094`).
   - Keep `<meta name="theme-color" content="#48505B" />` synchronously updated on the active view (City List: `#48505B`; City Detail: active city's `skyTheme.themeColor` top hex stop; cached in `localStorage` under `weather_last_theme_color_v1` so the very first paint before React hydration avoids a white flash!).
2. **iPadOS standalone detection (in `index.html` inline script, copied from `Commuter`/`Life`):**
   ```js
   var isStandalone =
     window.navigator.standalone === true ||
     (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
   var isIPad =
     /iPad/i.test(navigator.userAgent) ||
     (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
   if (isStandalone && isIPad) root.classList.add('ipados-standalone');
   ```
   In `src/index.css`:
   ```css
   :root {
     --safe-top-pad: calc(env(safe-area-inset-top, 0px) + 0.75rem);
     --safe-bottom-pad: max(env(safe-area-inset-bottom, 0px), 12px);
   }
   .ipados-standalone {
     --safe-top-pad: calc(max(env(safe-area-inset-top, 0px), 22px) + 0.25rem);
   }
   ```
3. **Full-bleed dynamic viewport height:** Use `100dvh` (with `100vh` fallback) and `position: fixed; inset: 0;` for the animated sky backdrop so Android Chrome URL-bar collapse never leaves blank gaps at the bottom.
4. **Manifest orientation:** Set `orientation: 'any'` and `display: 'standalone'` in `vite.config.ts` so iPad mini rotates seamlessly between portrait and landscape.

### 3.3 Touch, Scroll & Gesture Arbitration
Because the Weather UI nests **4 simultaneous touch gestures** (city horizontal swipe pager, hourly strip horizontal scroll, vertical detail scroll + pull-to-refresh, and map preview/fullscreen pan-zoom), implement strict gesture isolation:

| Element | CSS / Attribute | Behavior |
| :--- | :--- | :--- |
| `html, body, #root` | `overflow-x: clip; overscroll-behavior-x: none; overscroll-behavior-y: none; touch-action: manipulation;` | Prevents browser pull-to-refresh reload and rubber-band horizontal page bounce; preserves `position: sticky`. |
| City Detail vertical scroll pane | `overflow-y: auto; overflow-x: clip; overscroll-behavior-y: contain; -webkit-overflow-scrolling: touch;` | Each mounted city slide owns its own scroll container (`scrollTop` resets to `0` when opening from City List, preserved while peeking left/right). |
| City Horizontal Pager (phone & tablet portrait) | Custom pointer/touch swipe track **or** `scroll-snap-type: x mandatory; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none;` | Snaps cleanly to each city slide (`100%` width). Prefer CSS `scroll-snap-type: x mandatory` (with `scroll-snap-stop: always`) for buttery native momentum on both iOS Safari and Android Chrome; sync `activeIndex` on settled scroll via `scrollend` (with 120 ms debounced `scroll` fallback for Safari). |
| `.hourly-strip` (inside Hourly card) | `overflow-x: auto; overscroll-behavior-x: contain; touch-action: pan-x pan-y;` + `data-no-pager="true" data-no-ptr="true"` | Stop horizontal touch-drag leakage to the outer city pager when the strip can still scroll in the drag direction (check `scrollLeft > 0` / `scrollLeft < scrollWidth - clientWidth` on `touchstart`/`touchmove` and call `e.stopPropagation()`). |
| Embedded Map Preview Card | Inner map has `pointer-events: none`; outer card is a clickable button/link. | Never traps vertical scrolling or horizontal paging. Tapping opens the Fullscreen Map. |
| Fullscreen Map | `touch-action: none;` (managed by Leaflet) + `data-no-pager="true" data-no-ptr="true"` | Full pan and pinch-zoom. |
| `usePullToRefresh` | Attached to the active City Detail vertical scroll pane (and City List scroll pane). | Triggers only when `scrollEl.scrollTop <= 1`, vertical drag dominates (`Math.abs(dy) > Math.abs(dx)`), and target is not inside `[data-no-ptr="true"]`. Forces a fresh network fetch bypassing the 10-minute cache TTL and shows a subtle centered spinning frosted pill below the top safe area. |
| Saved City Card swipe-to-delete (List view) | `touch-action: pan-y;` with horizontal pointer-drag threshold `> 16px` (`Math.abs(dx) > 1.5 * Math.abs(dy)`). | Slides saved card left up to `80px` to reveal a red circular/pill trash button (`#FF453A`). Disabled on `My Location` and in `Edit List` mode. |

### 3.4 Android Back Navigation (`src/utils/backNavigation.ts`)
Reuse `Commuter`'s exact `BackNavigationController` + `useBackHandler(active, onBack, priority)` LIFO `window.history` stack (rename `STATE_KEY` to `'__weatherBackDepth'`):
- `priority = 0` (root): City Detail view (hardware Back exits the PWA cleanly).
- `priority = 10`: City List view (on `< 1024px`; Back returns to active City Detail).
- `priority = 20`: `Edit List` mode or Active Search overlay.
- `priority = 30`: Modal bottom sheets (`Day Detail`, `Units`, `Data Source`, `Compare Sources`, `Notifications`, `Report an Issue`, `Warning Detail`, `City Preview`).
- `priority = 40`: Fullscreen Interactive Weather Map.
- `priority = 50`: Overflow `...` Popover Menu or Map sub-popover.

### 3.5 Accessibility & Reduced Motion
- Minimum readable text size: `12px` everywhere (only mandatory third-party map tile attribution may render at `10px`).
- Apply `font-variant-numeric: tabular-nums` to all temperatures, clock times, percentages, precipitation amounts, wind speeds, and pressures.
- Semantic ARIA attributes on the 3-segment switcher (`role="tablist"`, `role="tab"`, `aria-selected`, `aria-label="Conditions" | "Precipitation" | "Wind"`), overflow menu (`role="menu"`, `role="menuitem"`, `role="menuitemradio"`), page indicator (`aria-label="Location X of Y: Herrliberg"`), and all SVG weather charts (`role="img"` + concise `aria-label`).
- Under `@media (prefers-reduced-motion: reduce)`: disable cloud drift, rain/snow particles, star twinkle, and wind-map particle animation (keep the static gradient heatmap + static thin vector barbs/arrows); shorten modal/thumb transitions to `0ms`–`80ms`.

---

## 4. Visual Design System & Exact Measurements

### 4.1 Typography Scale
**Font stack:** Zero-blocking system stack so iOS/iPadOS render native **SF Pro** and Android renders native **Roboto Flex / Roboto**:
```css
font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Roboto", "Segoe UI", system-ui, sans-serif;
```
*(Optional: for the large hero temperature `6°`, `font-weight: 200` gives authentic SF Pro Thin on Apple and sleek light digits on Android Roboto Flex; test on Android Chrome to ensure it never collapses to hairline or overly bold — `font-weight: 200; font-variation-settings: "wght" 220;`.)*

| Token / Element | Size | Weight | Line Height | Tracking | Color | Text Shadow / Notes | Ref |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **List Title** (`Weather`) | `36px` | `700` | `1.1` | `-0.025em` | `#FFFFFF` | None | `IMG_0087` |
| **Hero Eyebrow** (`MY LOCATION`) | `14px` | `600` | `1.2` | `+0.04em` | `#FFFFFF` | `0 1px 4px rgba(0,0,0,0.22)`, uppercase | `IMG_0088` |
| **Hero City** (`Herrliberg`) | `36px` | `400` | `1.12` | `-0.015em` | `#FFFFFF` | `0 1px 6px rgba(0,0,0,0.22)` | `IMG_0088` |
| **Hero Temp** (`6°`) | `98px` | `200` | `0.98` | `-0.03em` | `#FFFFFF` | `0 2px 12px rgba(0,0,0,0.18)`; optically center digit & hang `°` at `left: 100%` | `IMG_0088` |
| **Hero Condition** (`Cloudy`) | `22px` | `500` | `1.2` | `-0.01em` | `#FFFFFF` | `0 1px 4px rgba(0,0,0,0.22)` | `IMG_0088` |
| **Hero H/L** (`H:7°  L:2°`) | `22px` | `500` | `1.2` | `-0.01em` | `#FFFFFF` | `0 1px 4px rgba(0,0,0,0.22)`, `tabular-nums`, `8px` gap | `IMG_0088` |
| **Hero Collapsed Subline** (`6° \| Cloudy`) | `20px` | `500` | `1.2` | `-0.01em` | `rgba(255,255,255,0.92)` | Pipe `\|` at `opacity: 0.45`, `margin: 0 6px` | `IMG_0089` |
| **Hourly Card Title** (`Conditions`) | `20px` | `600` | `1.2` | `-0.01em` | `#FFFFFF` | None | `IMG_0088` |
| **Hourly Card Subtitle** (`Temperature (°C)`) | `14px` | `400` | `1.25` | `0` | `rgba(255,255,255,0.78)` | Use middle dot `•` with spaces | `IMG_0088` |
| **Card Section Eyebrow** (`HOURLY FORECAST`, `PRECIPITATION`, `WIND MAP`) | `13px` | `600` | `1.2` | `+0.03em` | `rgba(255,255,255,0.62)` | Uppercase + `14px` leading icon | `IMG_0094` |
| **Hourly Time** (`Now`, `16:36`, `17`) | `17px` | `600` | `1.2` | `0` | `#FFFFFF` | `tabular-nums` | `IMG_0088` |
| **Hourly Temp / Speed** (`6°`, `5`) | `21px` | `500` | `1.2` | `0` | `#FFFFFF` | `tabular-nums`; `Sunset`/`Sunrise` `18px` | `IMG_0088` |
| **Hourly Wind Unit** (`km/h`) | `13px` | `500` | `1.2` | `0` | `rgba(255,255,255,0.76)` | Centered under integer | `IMG_0091` |
| **Hourly Precip %** (`0%`) | `15px` | `500` | `1.2` | `0` | `rgba(255,255,255,0.45)` when 0%; `#54DFFF` when > 0% | `tabular-nums` | `IMG_0090` |
| **Daily Day Label** (`Today`, `Fri`) | `20px` | `500` | `1.2` | `-0.01em` | `#FFFFFF` | None | `IMG_0089` |
| **Daily Precip % (under icon)** (`85%`) | `13px` | `600` | `1.1` | `0` | `#54DFFF` | `tabular-nums`, shown when `>= 30%` | `IMG_0089` |
| **Daily Low Temp** (`2°`) | `20px` | `500` | `1.2` | `0` | `rgba(255,255,255,0.52)` | `tabular-nums`, right-aligned | `IMG_0089` |
| **Daily High Temp** (`7°`) | `20px` | `500` | `1.2` | `0` | `#FFFFFF` | `tabular-nums`, right-aligned | `IMG_0089` |
| **Daily Precip Total / % / Wind Range** | `19px` | `500` | `1.2` | `0` | `#FFFFFF` (or `rgba(255,255,255,0.45)` for `0 mm` / `0%`; `rgba(255,255,255,0.62)` for wind unit) | `tabular-nums`, right-aligned | `IMG_0090` |
| **List Card City** (`Izmir`) | `25px` | `700` | `1.1` | `-0.02em` | `#FFFFFF` | `0 1px 4px rgba(0,0,0,0.28)` | `IMG_0087` |
| **List Card Time / `My Location`** | `15px` | `600` | `1.2` | `0` | `rgba(255,255,255,0.90)` | `tabular-nums` | `IMG_0087` |
| **List Card Temp** (`9°`, `13°`) | `54px` | `300` | `0.95` | `-0.03em` | `#FFFFFF` | `tabular-nums`, `0 1px 6px rgba(0,0,0,0.24)` | `IMG_0087` |
| **List Card Condition / Warning** | `16px` | `500` | `1.2` | `-0.005em` | `rgba(255,255,255,0.94)` | Single-line ellipsis | `IMG_0087` |
| **List Card H/L** (`H:11° L:3°`) | `15px` | `600` | `1.2` | `0` | `#FFFFFF` | `tabular-nums`, `8px` gap | `IMG_0087` |
| **Search Pill Input** | `17px` | `400` | `1.2` | `0` | `#FFFFFF` (placeholder `rgba(255,255,255,0.52)`) | Font size `>= 16px` prevents iOS Safari auto-zoom! | `IMG_0087` |
| **Overflow Menu Item** | `17px` | `400` | `1.25` | `0` | `#FFFFFF` | Leading `18px` icon | `IMG_0092` |

### 4.2 Spacing & Geometry Tokens (Reference `428 × 926` px)
- **City List:** Canvas bg `#48505B` → `#464E58` (vertical gradient); card side margin `16px`; card height `124px`; card vertical gap `12px`; card `border-radius: 20px`; card internal padding `14px 16px`; `...` circle button `44 × 44px` (`right: 20px`); floating search pill `height: 48px`, `left/right: 28px`, `bottom: calc(var(--safe-bottom-pad) + 8px)`, `border-radius: 9999px`.
- **City Detail:** Card side margin `20px`; card `border-radius: 20px`; vertical gap between Hourly, 10-Day, Map, and Bento cards `10px`; Hourly card total height `~218–224px` (keep consistent across all 3 modes so switching never jumps the 10-Day card!); 10-Day row height **`62px` in Conditions mode** and **`50px` in Precipitation & Wind modes**; 10-Day row divider `1px solid rgba(255,255,255,0.14)` (`0.5px` on retina via `transform: scaleY(0.5)`), inset `16px` left & right.
- **3-Segment Switcher Pill:** Outer `148 × 38px`, `border-radius: 9999px`, `padding: 2px`, positioned `16px` from right and top edge of Hourly card; active sliding thumb `46 × 34px`, `border-radius: 9999px`.
- **Hourly Column Pitch:** `73px` on `428px` viewport (roughly `5.3` columns visible inside `388px` card so the 6th column peeks to signal horizontal scroll; in Conditions mode `flex: 0 0 20%` with `min-width: 68px` cleanly frames 5 columns like `IMG_0088`).
- **Floating Bottom Toolbar:** `bottom: calc(var(--safe-bottom-pad) + 8px)`; Map button (left `24px`) `48 × 48px` circle; List button (right `24px`) `48 × 48px` circle; Center page-dot pill `height: 48px`, `padding: 0 18px`, `max-width: 210px`, `border-radius: 9999px`.
- **Overflow Popover Menu:** `width: 252px`, `border-radius: 32px`, `top: var(--safe-top-pad)`, `right: 20px`, item row height `48px` (wraps cleanly for 2-line `Report an Issue` as in `IMG_0092` or stays 1 line if wide enough), internal horizontal padding `18px`, divider `1px solid rgba(255,255,255,0.12)` inset `16px`.

### 4.3 Liquid Glass & Adaptive Surface Recipes
```css
/* Floating chrome: Map/List circles, "..." button, page-dot pill, search pill */
.liquid-glass-pill {
  background: rgba(44, 50, 62, 0.56);
  backdrop-filter: blur(26px) saturate(180%);
  -webkit-backdrop-filter: blur(26px) saturate(180%);
  border: 1px solid rgba(255, 255, 255, 0.16);
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.28),
    inset 0 -0.5px 0.5px rgba(255, 255, 255, 0.10),
    0 8px 24px rgba(0, 0, 0, 0.28);
}

/* Search pill on City List (slightly deeper for legibility over dark/bright cards) */
.liquid-glass-search {
  background: rgba(38, 42, 56, 0.72);
  backdrop-filter: blur(30px) saturate(180%);
  -webkit-backdrop-filter: blur(30px) saturate(180%);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.26),
    inset 0 -0.5px 0.5px rgba(255, 255, 255, 0.12),
    0 10px 28px rgba(0, 0, 0, 0.34);
}

/* Overflow "..." popover menu (IMG_0092) & modal sheets */
.liquid-glass-menu {
  background: rgba(56, 62, 70, 0.80);
  backdrop-filter: blur(42px) saturate(190%);
  -webkit-backdrop-filter: blur(42px) saturate(190%);
  border: 1px solid rgba(255, 255, 255, 0.16);
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.24),
    0 18px 48px rgba(0, 0, 0, 0.42);
}

/* Adaptive weather cards (Hourly, 10-Day, Map, Bento tiles)
   Translucent tint lets vertical sky gradients (e.g. SF indigo -> rose in IMG_0093)
   bleed naturally through the card! */
.weather-card {
  background: var(--card-tint, rgba(40, 52, 72, 0.38));
  backdrop-filter: blur(28px) saturate(135%);
  -webkit-backdrop-filter: blur(28px) saturate(135%);
  border: 0.5px solid rgba(255, 255, 255, 0.08);
  border-radius: 20px;
}
```
*(Fallback for browsers without `backdrop-filter` or low-power mode: wrap `backdrop-filter` in `@supports (backdrop-filter: blur(1px))` and increase base `rgba` alpha to `0.78`–`0.88` as fallback.)*

### 4.4 Dynamic Sky Palette Table (`src/utils/skyTheme.ts`)
Determine `timeOfDay` from the city's local `now`, `sunrise`, and `sunset`:
- `dawn`: `[sunrise - 50 min, sunrise + 40 min]`
- `day`: `(sunrise + 40 min, sunset - 45 min)`
- `dusk`: `[sunset - 45 min, sunset + 45 min]`
- `night`: otherwise

| Scene Key | Top Stop (`theme-color`) | Mid Stop (`50%`) | Bottom Stop (`100%`) | `--card-tint` | Ambient Layer | Screenshot Ref |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `clear_day` | `#3B7CC4` | `#5F99CF` | `#7DAED6` | `rgba(38, 92, 152, 0.36)` | Warm sun glow top-left + subtle bokeh disc | `IMG_0087` NY |
| `clear_dawn` | `#43568C` | `#7A6A94` | `#C78A89` | `rgba(62, 54, 96, 0.36)` | Soft golden horizon glow | — |
| `clear_dusk` | `#2D4578` | `#695985` | `#BA777A` | `rgba(48, 46, 86, 0.38)` | Warm sunset horizon band | — |
| `clear_night` | `#192943` | `#202D4A` | `#383C58` | `rgba(30, 38, 72, 0.48)` | Twinkling stars + photorealistic moon | `IMG_0087` Izmir/Istanbul, `IMG_0090` |
| `partly_cloudy_day` | `#4B7FB3` | `#6D97BF` | `#84A4C2` | `rgba(48, 86, 128, 0.38)` | Sun glow + light drifting clouds | `IMG_0087` NY |
| `partly_cloudy_dawn` | `#536394` | `#6D6799` | `#B67A86` | `rgba(74, 62, 108, 0.34)` | Lavender-pink drifting clouds | `IMG_0087` MTV, `IMG_0093` SF |
| `partly_cloudy_dusk` | `#3E4E7A` | `#685B82` | `#A66E7C` | `rgba(58, 50, 88, 0.38)` | Soft rose drifting clouds | — |
| `partly_cloudy_night` | `#1C2740` | `#27324F` | `#3D4059` | `rgba(32, 40, 70, 0.48)` | Moon + sparse stars + dark wispy clouds | — |
| `cloudy_day` | `#757F8D` | `#88909B` | `#6F7C8C` | `rgba(62, 74, 92, 0.48)` | Dense slow-drifting overcast clouds | `IMG_0087`–`0089` Herrliberg |
| `cloudy_dawn` | `#5B6691` | `#7D719E` | `#AE7888` | `rgba(80, 64, 106, 0.36)` | Full lavender/mauve volumetric clouds | `IMG_0093` SF |
| `cloudy_dusk` | `#495270` | `#695E7A` | `#8A6873` | `rgba(64, 56, 78, 0.42)` | Dusky purple-grey clouds | — |
| `cloudy_night` | `#252C3D` | `#2F374A` | `#3B4254` | `rgba(30, 36, 52, 0.52)` | Dark low-contrast moving clouds | — |
| `rain_day` | `#5B6676` | `#667182` | `#4B596B` | `rgba(42, 52, 68, 0.50)` | Moody clouds + angled rain streaks | `IMG_0087` Barcelona |
| `rain_night` | `#1D2433` | `#273142` | `#2F3B4D` | `rgba(22, 28, 42, 0.54)` | Dark storm clouds + faint rain streaks | — |
| `storm_any` | `#2A3140` | `#353D4F` | `#232A38` | `rgba(24, 28, 40, 0.56)` | Heavy dark clouds + fast rain + rare subtle flash | — |
| `snow_day` | `#6F7D91` | `#8B98AB` | `#7B899C` | `rgba(58, 70, 88, 0.46)` | Soft pale clouds + drifting snowflakes | — |
| `snow_night` | `#273245` | `#364257` | `#414D63` | `rgba(30, 38, 54, 0.50)` | Soft snowflakes + muted glow | — |
| `fog_day` | `#858E99` | `#969EA8` | `#7D8691` | `rgba(66, 74, 86, 0.48)` | Soft diffused horizontal haze bands | — |
| `fog_night` | `#313845` | `#3C4452` | `#464E5C` | `rgba(34, 40, 52, 0.52)` | Diffused mist layers | — |

*(Note on `IMG_0090` Izmir: at the bottom of a dark night sky after dusk, subtle warm residual `#4B4860` → `#615466` may fade in softly at the very bottom `85–100%` for `clear_night` within 2 hours of sunset, transitioning to `#383C58` later at night.)*

### 4.5 Lightweight Atmospheric Rendering (`SkyBackground.tsx`)
Avoid heavy WebGL dependencies (no Three.js) so startup stays instantaneous and battery draw stays tiny:
- **Clouds:** Generate 2 seamless `256 × 256` offscreen `<canvas>` value-noise / FBM alpha textures **once** at module boot (cached in memory as data URLs or canvas patterns). Composite 2 layers with `background-size: 900px 540px`, tinted white (day), `#D8B4E2`/`#F2C2D4` (dawn/dusk), or `#3A4660` (night), drifting via CSS `@keyframes` `transform: translate3d(...)` (`70s` and `110s` linear infinite, `will-change: transform`).
- **Moon (`IMG_0090`/`IMG_0091`):** Rendered on clear/partly-cloudy night skies at `top: calc(var(--safe-top-pad) + 12px); left: calc(50% - 108px); width: 76px; height: 76px;` behind the hero text (`z-index: 1`). Compute exact lunar phase `0..1` (0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter) from epoch `2000-01-06T18:14:00Z` with synodic period `29.53058867` days. Render via a tiny inline `<canvas>` (crisp crater noise in `#C9CDD6`/`#8D93A0` masked by an analytical elliptical terminator curve, surrounded by a soft `radial-gradient` atmospheric halo). Hide/dim on new moon (`phase < 0.04 || phase > 0.96`).
- **Sun Glow & Lens Flare (`IMG_0087` NY):** Pure CSS radial gradients — one warm soft glow (`rgba(255, 248, 224, 0.42)`) at upper-left (`28% 8%`), plus 1–2 subtle circular bokeh discs (`rgba(255, 255, 255, 0.14)`, `42px` diameter) aligned diagonally.
- **Stars (`IMG_0087` Istanbul):** 65 deterministic pseudo-random `1px`–`2px` crisp white circles inside the top `70%` of clear night skies, animated with gentle staggered `opacity` (`0.25 ↔ 0.85`).
- **Rain / Snow / Thunder:** Single `<canvas>` (`dpr = Math.min(window.devicePixelRatio, 1.5)`), paused whenever `document.hidden === true` or `prefers-reduced-motion: reduce`. Rain: `45` (light) / `75` (moderate) / `110` (heavy) thin diagonal streaks (`~8°` angle, `rgba(215, 232, 255, 0.28)`). Snow: `45`–`75` soft radial-gradient flakes with gentle horizontal sine sway. On City List cards (`IMG_0087` Barcelona), use a static CSS repeating subtle angled rain-streak SVG overlay (not per-card canvas loops!) so scrolling 15 cards stays locked at 60 FPS.

### 4.6 Global Absolute Semantic Color Ramps
1. **Temperature Range Bar (absolute `°C` scale — NEVER per-city normalized!):**
   Interpolate linearly in RGB/OKLab between these fixed stops:
   | `°C` | `-20` | `-10` | `0` | `5` | `10` | `15` | `20` | `25` | `30` | `38` |
   | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
   | **Hex** | `#5E5CE6` | `#409CFF` | `#52B2E8` | `#61CEE3` | `#6AD8B8` | `#A5DC68` | `#F6D347` | `#F8A32E` | `#F26A2E` | `#E03A3A` |
   *(Verify against `IMG_0088`: `2°C–7°C` maps directly to `#56BFE6 → #61CEE3 → #63CFD7`, matching the sampled hexes!)*
   - **Slicing math:** For a 10-day forecast with `globalMin = min(lows)` and `globalMax = max(highs)` (`span = Math.max(0.5, globalMax - globalMin)`):
     - Capsule `leftPct = ((dayLow - globalMin) / span) * 100`
     - Capsule `widthPct = Math.max(6, ((dayHigh - dayLow) / span) * 100)`
     - Fill the capsule with an SVG `<linearGradient gradientUnits="userSpaceOnUse">` spanning `x1=0..x2=100` (representing `globalMin..globalMax`) — or compute CSS `linear-gradient(90deg, ...)` with stops sampled at every `2°C` between `dayLow` and `dayHigh`!
2. **Precipitation Colors:**
   - Active switcher droplet & moderate rain: `#00C0E8`
   - Hourly/daily rain fill & `%` label & daily droplet: `#54DFFF`
   - Heavy rain highlight (`> 7.6 mm/h`): `#3399FF` → `#8F7BFF` (extreme `> 20 mm/h`)
   - Snow fill: `#E6F7FF`
   - Mixed / freezing rain / sleet fill: `#B794F4`
3. **Wind Speed Color Ramp (absolute `km/h` scale):**
   Rendered as a vertical SVG `<linearGradient gradientUnits="userSpaceOnUse" x1="0" y1={chartHeight} x2="0" y2="0">` so both the sustained-wind stroke and the translucent gust band shift smoothly upward as speed increases (matching `IMG_0093` `Sun 3 - 28 km/h`!):
   | `km/h` | `0` | `15` | `25` | `35` | `50` | `70` | `100+` |
   | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
   | **Hex** | `#22BAD1` | `#1EC4B8` | `#00BB82` | `#92C93B` | `#F5B727` | `#F26B2E` | `#E03B6A` |

### 4.7 Custom Multicolor Weather Icon Set (`src/components/icons/WeatherIcons.tsx`)
Hand-craft clean `viewBox="0 0 28 28"` inline SVGs matching Apple SF Symbols multicolor styling (rounded flat white clouds `#FFFFFF`, vibrant yellow sun `#FFCC00`, short slanted cyan raindrops `#54DFFF`, crisp white snowflake `#FFFFFF`, yellow bolt `#FFD60A`):
- `sun-fill`, `moon-stars-fill` (pale cream/white crescent + 2 tiny sparkles)
- `cloud-sun-fill` (with clean knockout gap between sun & cloud!), `cloud-moon-fill`
- `cloud-fill` (single fluffy cloud), `cloud-fog-fill` (cloud + 2 horizontal rounded lines)
- `cloud-drizzle-fill` (cloud + 2–3 short drops), `cloud-rain-fill` (cloud + staggered 3-over-2 slanted cyan drops, matching `IMG_0088` `Sat`!), `cloud-heavyrain-fill` (longer drops), `cloud-sleet-fill` (drops + tiny snowflakes), `cloud-snow-fill` (cloud + 3 tiny snowflakes), `snowflake` (6-arm crisp white snowflake, matching `IMG_0089` `Wed`/`Thu`!)
- `cloud-bolt-fill`, `cloud-bolt-rain-fill`
- `sunrise-fill` & `sunset-fill` (yellow half-sun + 5 short yellow rays + crisp white horizontal line + white upward/downward arrow shaft, matching `IMG_0088` & `IMG_0093`!)
- `warning-triangle-fill` (solid white rounded triangle with cutout `!`, matching `IMG_0087` Barcelona!)
- `switcher-cloud-sun` (renders **yellow sun + white cloud** when `active=true`, **solid white sun + white cloud** with knockout gap when `active=false` — exact behavior seen in `IMG_0088` vs `IMG_0090`/`IMG_0093`!)
- `switcher-drop` (`#00C0E8` when `active=true`, `#FFFFFF` when `active=false`)
- `switcher-wind` (3 curled horizontal wind strokes, `#FFFFFF` in both states)
- Use `lucide-react` for standard UI chrome icons (`Search`, `Mic`, `X`, `MoreHorizontal`, `Pencil`, `Bell`, `Check`, `BarChart3`, `MessageSquareWarning`, `Map`, `List`, `Clock`, `Navigation`, `Umbrella`, `Wind`, `Layers`, `Database`, `Trash2`, `GripHorizontal`, `ChevronRight`, `RefreshCw`, `Plane`, `PanelLeft`, `Play`, `Pause`, `LocateFixed`).

---

## 5. Screen-by-Screen & Component Specifications

### 5.0 Initial Launch & View Routing
On app launch (once auth resolves or in local preview), open directly to **City Detail** showing `settings.lastActiveLocationId` (defaulting to `My Location` when enabled, otherwise the first saved location by `order`). If there are zero saved locations and `My Location` is disabled or permission was denied, open **City List** with a clean subtle prompt pointing to the bottom search pill. On `≥ 1024px` (iPad mini landscape / desktop), show the split view with both the left City List sidebar and right City Detail pane immediately.

### 5.1 Screen 1: City Detail View (`src/pages/DetailPage.tsx`)

#### 5.1.1 Collapsing Hero Header (`IMG_0088` → `IMG_0090` → `IMG_0089`)
Rendered as a pinned sibling overlay inside each `position: relative` city slide (`position: absolute; top: 0; left: 0; right: 0; z-index: 30; pointer-events: none;`), while the sibling vertical scroll container starts with `padding-top: calc(var(--safe-top-pad) + 292px)` (so the Hourly card rests cleanly beneath the expanded hero at `scrollTop = 0`). Driven by CSS custom property `--sy` (raw clamped `scrollTop ∈ [0, 150]`, set on the slide wrapper via `requestAnimationFrame` with zero React re-renders):
- **Expanded (`--sy = 0`, total height `~340px` including safe top):**
  1. `MY LOCATION` (rendered **only** for the GPS location; `margin-bottom: 4px`).
  2. City Name (`36px`, centered).
  3. Big Temp (`98px` thin, `margin: 4px 0 6px`, digit optically centered: `<span className="relative inline-block">{temp}<span className="absolute left-full top-0 font-extralight">°</span></span>`).
  4. Condition (`22px`, e.g. `Cloudy`).
  5. `H:{high}°  L:{low}°` (`22px`).
- **Scroll interpolation (`p = clamp(sy / 130, 0, 1)`):**
  - `H/L` opacity: `1 -> 0` over `sy ∈ [0, 40]`.
  - `Condition` opacity: `1 -> 0` over `sy ∈ [15, 60]`.
  - `Big Temp` opacity: `1 -> 0` over `sy ∈ [30, 105]` and subtle `scale(1 -> 0.84)`.
  - `MY LOCATION` + `City Name` translate upward from `padding-top: calc(var(--safe-top-pad) + 42px)` to `calc(var(--safe-top-pad) + 10px)`.
  - Compact subline `6° | Cloudy` fades in `0 -> 1` over `sy ∈ [85, 130]`, tucked cleanly directly below the City Name!
- **Collapsed (`--sy >= 130`, height `~108px` + safe top for GPS, `~90px` + safe top for saved city):**
  - Keep the pinned Hero Header as a **sibling overlay** (`position: absolute; top: 0; left: 0; right: 0; z-index: 30; pointer-events: none;`) *outside* the vertical scroll container's `mask-image`, and apply the top fade mask strictly to the scroll container (`mask-image: linear-gradient(to bottom, transparent 0, transparent calc(var(--collapsed-hero-h) - 8px), black calc(var(--collapsed-hero-h) + 18px))` — fading cards smoothly beneath the pinned city header without breaking `backdrop-filter` or clipping the hero text on iOS Safari!).

#### 5.1.2 Active Severe Weather Warning Banner (Conditional)
Shown **only** when `forecast.alerts.length > 0`, placed `10px` above the Hourly card (same `.weather-card` styling with subtle amber/orange/red top-edge tint):
- Left: `warning-triangle-fill` (tinted `#FFD60A` yellow / `#FF9F0A` orange / `#FF453A` red by severity) + eyebrow `SEVERE WEATHER` (or `WEATHER ADVISORY`).
- Body: Alert headline (e.g. `Yellow Warning for Rain`), concise subline (`Until 22:00 · AEMET`), right chevron. If multiple alerts exist, show `+N more`.
- Tap → opens **Warning Detail Sheet**.

#### 5.1.3 Card 1: Hourly Forecast Card (`src/components/HourlyCard.tsx`)
- Container height: `~218–224px` (stable across all 3 modes). Side margin `20px`, `border-radius: 20px`.
- **Sticky Collapsing Header (`IMG_0088` → `IMG_0094`):**
  - Structure the card so the header (`height: 64px`, `padding: 14px 16px 8px`, `display: flex; align-items: center; justify-content: space-between;`) sits `position: sticky; top: var(--collapsed-hero-h); z-index: 20;` inside the Hourly card wrapper (whose overflow is `overflow-x: clip` — **NOT** `overflow: hidden` — with rounded top corners on the header and rounded bottom corners on the body!).
  - As `cardRect.top` hits `var(--collapsed-hero-h)`, crossfade (`--hourly-stuck` `0 -> 1` over `24px`):
    - **Unstuck (`0`):** Left shows Title + Subtitle:
      - `conditions`: **`Conditions`** / `Temperature (°C)` (or `°F`)
      - `precipitation`: **`Precipitation`** / `Intensity • Chance of Rain` (or `Snow` / `Precipitation` if dominant precip in next 24h is snow/mixed!)
      - `wind`: **`Wind`** / `Speed (km/h) • Gusts` (adapts unit!)
    - **Stuck (`1`, `IMG_0094`):** Left shows `🕒` clock icon (`14px`) + **`HOURLY FORECAST`** uppercase (`13px`, `opacity: 0.65`).
    - **Right (always stationary):** The **3-Segment Switcher Pill** (`148 × 38px`).
  - Give the sticky header a subtle matching frosted backdrop (`var(--card-tint)` + `backdrop-filter: blur(28px)`) and `border-top-left-radius: 20px; border-top-right-radius: 20px;` so scrolled hourly numbers clip cleanly behind it (and ensure `border-bottom-left-radius` / `border-bottom-right-radius` remain `20px` on the scrollable body so the collapsed edge matches `IMG_0094`).
- **3-Segment Switcher Pill:**
  - `conditions` (`switcher-cloud-sun`), `precipitation` (`switcher-drop`), `wind` (`switcher-wind`).
  - Sliding thumb (`46 × 34px`, `background: rgba(255,255,255,0.28)`, `transition: transform 260ms cubic-bezier(0.32, 0.72, 0, 1)`).
  - Switching updates a shared `forecastMode` state (`'conditions' | 'precipitation' | 'wind'`) that **simultaneously** switches the Hourly card, 10-Day card, and Embedded Map Preview card!
- **Mode A — Conditions (`IMG_0088`):**
  - Build timeline of `Now` + next 24 whole local hours, splicing exact `sunrise` and `sunset` timestamps occurring inside `[now, now + 24h]` in chronological order (formatted `HH:mm` in 24h or `h:mm a` in 12h).
  - Scrollable `.hourly-strip` with `min-width: 72px` (`flex: 0 0 20%` on phones so 5 fit cleanly).
  - Each column: top label (`Now` / `16:36` / `17`), middle icon (`28 × 28px`, plus optional `12px` bold `#54DFFF` `%` directly underneath when `precipProb >= 30%`, rounded to nearest 5%), bottom value (`6°` or `Sunset`/`Sunrise`).
- **Mode B — Precipitation (`IMG_0090`):**
  - Build timeline of `Now` + next 24 whole local hours (omit `sunrise`/`sunset` divider columns here so the uniform `44 × 72px` bar rhythm stays unbroken; keep `sunrise`/`sunset` in Conditions & Wind as shown in `IMG_0088` & `IMG_0093`). Column pitch `73px`; `padding-left: 14px` so 5 full slots + peeking 6th show cleanly.
  - Each slot (`width: 73px`, centered):
    - Time label (`Now`, `19`, `20`, ...).
    - Vertical rounded-rect track (`44 × 72px`, `border-radius: 7px`, `background: rgba(8, 12, 28, 0.22)`, `position: relative`, `overflow: hidden`).
    - 2 internal horizontal dashed divider lines at `top: 33.3%` and `top: 66.6%` (`1px dashed rgba(255,255,255,0.28)`), dividing **Light** (`< 2.5 mm/h`), **Moderate** (`2.5–7.6 mm/h`), and **Heavy** (`> 7.6 mm/h`).
    - Bottom-anchored fill bar (width `100%`, color from Section 4.6):
      - `0 mm/h` → `0%` height
      - `(0, 2.5]` → `8% + (val / 2.5) * 25%` (`8–33%`)
      - `(2.5, 7.6]` → `33% + ((val - 2.5) / 5.1) * 33%` (`33–66%`)
      - `(7.6, 25+]` → `66% + min(1, (val - 7.6) / 17.4) * 34%` (`66–100%`)
      - Rounded top edge (`border-top-left-radius: 3px; border-top-right-radius: 3px;`), clipped cleanly at bottom corners by the `7px` parent.
    - Full-width continuous dotted baseline (`1px dotted rgba(255,255,255,0.34)`) spanning the entire scrollable strip width right below the tracks (`margin-top: 8px`).
    - Bottom probability `%` (rounded to nearest 5%): muted `rgba(255,255,255,0.45)` when `0%`, bright `#54DFFF` when `> 0%`.
- **Mode C — Wind (`IMG_0091`, `IMG_0093`, `IMG_0094`):**
  - Build timeline of `Now` + next 24 whole local hours with `sunrise` and `sunset` spliced in chronologically (exact column pitch `73px`).
  - Vertical dashed dividers (`1px dashed rgba(255,255,255,0.24)`) along the right edge of every column, running **from the top of the time label straight to the very bottom edge of the card** (crossing over the wind chart).
  - Normal hour column: time (`Now`, `08`), centered sustained integer speed (`5`, `6`), muted unit (`km/h`).
  - Sunrise/Sunset column (`IMG_0093`): time (`07:19`), `sunrise-fill` / `sunset-fill` icon (`28 × 28px`) in the speed slot, and a **`Sunrise` / `Sunset` pill label** (`font-size: 16px`, `font-weight: 500`, `padding: 2px 6px`, `border-radius: 6px`, `background: var(--card-tint-solid-approx)` matching the card behind it) positioned vertically at the wind line so it cleanly masks the horizontal stroke passing behind the letters!
  - **Flush-bottom continuous Wind SVG (`height: 70px`, width = `N * 73px`, positioned `bottom: 0; left: 0;`, clipped by the card's bottom `20px` radius):**
    - Compute `scaleMax = Math.max(30, maxGustIn24h * 1.15)` (in `km/h`).
    - Map each column's exact x-center (`(i + 0.5) * 73`) to `(x, ySpeed)` and `(x, yGust)` where `gust = Math.max(gust, speed)`; for spliced sunrise/sunset columns, linearly interpolate speed & gust between the neighboring hours. Add a leading point at `x = 0` representing 1 hour earlier (from `past_days=1`) so the dashed past-wind line extends smoothly to the left card edge!
    - Draw bottom-to-top:
      1. Subtle lower area fill from sustained curve down to `y = 70` (`rgba(0, 185, 205, 0.16)`).
      2. **Gust band polygon** from gust curve down to sustained curve (filled with vertical wind-color-ramp gradient, `fill-opacity: 0.36`).
      3. **Past sustained line** (`x = 0` to `x = nowCenterX = 36.5`): `stroke-width="3.2"`, `stroke-dasharray="7 7"`, `stroke-linecap="round"`, vertical wind-color-ramp gradient.
      4. **Future sustained line** (`x = 36.5` to `x = totalWidth`): `stroke-width="3.2"`, solid, `stroke-linecap="round"`, `stroke-linejoin="round"`, vertical wind-color-ramp gradient.
      5. **`Now` marker dot** at `(36.5, yNowSpeed)`: outer circle `r="4.5"` fill `#0A0D14`, inner circle `r="2.6"` fill `#FFFFFF`.
- **Tap interaction:** Tapping any hourly column opens the **Day Detail Sheet** for `Today` pre-selected to the current `forecastMode`.

#### 5.1.4 Card 2: 10-Day Forecast Card (`src/components/DailyCard.tsx`)
- Starts **directly with `Today`** (no header row, matching `IMG_0088`–`IMG_0094`). Renders up to `10` rows (gracefully renders `N` rows if a selected third-party provider like WeatherAPI free returns fewer, with a muted footer note `"Showing 3-day horizon from WeatherAPI free"`).
- Day label: `Today` for index `0`; 3-letter weekday (`Fri`, `Sat`, `Sun`, ...) computed in `forecast.timezone` via `Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone })`.
- Hairline horizontal divider between rows (`inset: 0 16px`, `rgba(255,255,255,0.14)`).
- **Mode A — Conditions (`62px` row height, `IMG_0089`):**
  - Flex/grid columns: `[day 72px] [icon+pct 54px] [low 38px] [rangeBar flex-1] [high 38px]`.
  - Icon: `26 × 26px`; if rounded `precipProb >= 30%`, display `#54DFFF` `13px` semibold percentage (rounded to nearest 5%, e.g. `85%`) directly below it (`gap: 1px`).
  - Range bar: track `height: 6px`, `border-radius: 9999px`, `background: rgba(8, 12, 24, 0.24)`. Filled capsule uses global absolute temperature gradient (Section 4.6). **Rounding consistency:** round every displayed temperature with `Math.round` (normalizing `-0` to `0`), and expand `Today`'s effective `[tempMinC, tempMaxC]` to `min(tempMinC, current.tempC)` / `max(tempMaxC, current.tempC)` so the hero `H:/L:` and `Today` row never contradict the current temperature (e.g., never show `6°` above `H:5°`). On `Today` (`index === 0`), place the dot (`width: 6px; height: 6px; background: #FFFFFF; box-shadow: 0 0 0 2.5px rgba(42, 52, 68, 0.88); border-radius: 9999px;`) centered vertically on the bar.
- **Mode B — Precipitation (`50px` row height, `IMG_0090`):**
  - Flex/grid columns: `[day 72px] [12-bar strip 105px] [total flex-1] [droplet+pct 74px]`.
  - **12-bar 2-hour strip:** 12 capsules (`6 × 28px`, `border-radius: 3px`, `3px` gap = `105px` total), bucket `k ∈ 0..11` covers `[2k:00, 2k+2:00)` in `forecast.timezone` (summing the two hourly precipitation `mm` values; on `Today`, elapsed hours `00:00..now` come from `past_days=1`).
    - Night track: `rgba(8, 12, 28, 0.28)`.
    - Daylight track: `rgba(255, 255, 255, 0.24)` when `bucketStartHour >= sunriseHourDecimal && bucketStartHour < sunsetHourDecimal` (matches `IMG_0090` Izmir Dec 17 where 08:20 sunrise lights bars `10–18`; alternatively test & verify on all seasons — if summer sunrise is 05:30 and sunset 20:30, `06–20` light up cleanly!).
    - `Today`'s active bucket (`k === Math.floor(localNowHour / 2)`): `box-shadow: inset 0 0 0 1.25px #FFFFFF` (crisp white capsule border!).
    - Fill from bottom (non-linear piecewise so trace rain stays visible as a crisp sliver like `Sat`/`Sun` `1 mm` and `32 mm` `Tue` fills `30–65%` like `IMG_0090`):
      - `0 mm` → `0px`
      - `(0, 0.2]` → `2px`
      - `(0.2, 2.0]` → `3 + ((sum - 0.2) / 1.8) * 5` (`3–8px`)
      - `(2.0, 8.0]` → `8 + ((sum - 2.0) / 6.0) * 10` (`8–18px`)
      - `(8.0, 20+]` → `18 + min(1, (sum - 8.0) / 12.0) * 10` (`18–28px`)
  - Total amount: right-aligned (`0 mm` / `1 mm` / `32 mm`; round `mm` to integer when `>= 1`, show `0 mm` when `< 0.1`, `<1 mm` or `1 mm` when `0.1..0.99` — match `IMG_0090` where `0.7 mm` on Sat displays `1 mm` via `sum > 0 && sum < 1 ? '1 mm' : Math.round(sum) + ' mm'` when `sum >= 0.2`, else `0 mm`; in inches format to 1–2 decimals like `0.0 in`, `0.1 in`, `1.3 in`).
  - Probability: rounded to nearest 5%. When `> 0%`, show `10 × 13px` solid `#54DFFF` droplet `3px` left of white `{pct}%`. When `0%`, omit droplet and render muted `rgba(255,255,255,0.45)` `0%`.
- **Mode C — Wind (`50px` row height, `IMG_0091`, `IMG_0093`, `IMG_0094`):**
  - Flex/grid columns: `[day 72px] [sparkline 108px] [range flex-1]`.
  - **24-hour Wind Sparkline SVG (`108 × 28px`, `border-radius: 4px`, `overflow: hidden`):**
    - 3 background rects from `sunriseFrac = sunriseMins / 1440` and `sunsetFrac = sunsetMins / 1440`: dark night `rgba(0,0,0,0.20)`, brighter day `rgba(255,255,255,0.14)`, dark night `rgba(0,0,0,0.20)`.
    - Shared vertical scale across all 10 days: `scaleMax = Math.max(30, maxGustAcross10Days * 1.1)` (so calm days look flat and windy `Sun 3 - 28` peaks clearly!).
    - Plot 24 hourly points (0..23) spanning `x = 0..108` (`padY = 3px` top/bottom). Gust band (`fill-opacity: 0.36`) + sustained line (`stroke-width="2.2"`), both colored by the vertical wind-speed gradient (Section 4.6).
    - On `Today`, split sustained line at `nowX = (localNowMinutes / 1440) * 108`: left side dashed (`stroke-dasharray="3.5 3"`), solid white dot (`r="2.4"`, `#FFFFFF`, **no** dark ring in the compact sparkline, matching `IMG_0093`!), right side solid.
  - Right range: `{min} - {max}` (spaces around hyphen, integer rounded in user's chosen wind unit, `#FFFFFF`) + space + `{unit}` (`rgba(255,255,255,0.62)`).
- **Tap interaction:** Tapping any row opens **Day Detail Sheet** for that day & current `forecastMode`.

#### 5.1.5 Card 3: Embedded Map Preview Card (`IMG_0089`, `IMG_0094`)
- Lazy-mounted only when within `300px` of viewport (`IntersectionObserver`) so initial load never downloads Leaflet or map tiles!
- Header:
  - `conditions` or `precipitation` mode → umbrella icon + `PRECIPITATION` (`IMG_0089`).
  - `wind` mode → wind icon + `WIND MAP` (`IMG_0094`).
- Map body: `height: 248px`, `border-radius: 14px`, `margin: 0 12px 12px`, `overflow: hidden`, `pointer-events: none` (non-interactive preview). See Section 8 for exact layers.
- Centered glowing city temperature pill marker. Tap card → opens Fullscreen Map pre-set to that layer.

#### 5.1.6 Below-the-Map Detail Bento Grid (2-col phone / 3-col iPad portrait / 4-col landscape)
Appears cleanly below the map preview card (preserving 100% screenshot fidelity above it). Each tile is a `.weather-card` (`min-height: 152px`, `padding: 14px 16px`, muted uppercase `12px` eyebrow + icon at top):
1. **UV INDEX:** integer (from `best_match` supplement when using `ecmwf_ifs`), level (`Low`, `Moderate`, `High`, `Very High`, `Extreme`), rainbow gradient bar with white dot, caption (e.g. `Low for the rest of the day` or `Peak 6 at 13:00`).
2. **SUNRISE / SUNSET:** next upcoming event time (`16:36`), smooth SVG sinusoidal day/night curve with glowing sun dot & thin horizon line, bottom caption (`Sunrise: 08:09`).
3. **FEELS LIKE:** `apparentTemperature`, caption (`Similar to the actual temperature` / `Wind is making it feel cooler` / `Humidity is making it feel warmer`).
4. **HUMIDITY:** `{pct}%`, caption (`The dew point is {dp}° right now.`).
5. **VISIBILITY:** `{val} km` (or `mi`), caption (`Perfectly clear view` / `Clear view` / `Light haze` / `Reduced visibility`).
6. **PRESSURE:** SVG 240° radial tick gauge with downward/upward trend arrow & `{val} hPa` centered, bottom `Low` / `High` labels.
7. **WIND (Compass):** circular compass rose (`N/E/S/W` ticks, directional arrow pointing toward `windDirection`), center speed + unit, bottom `Gusts: {g} km/h`.
8. **AIR QUALITY** *(rendered when Open-Meteo AQI call succeeds)*: European AQI (default outside US) or US AQI (for US cities), category label, gradient bar with dot, `PM2.5: {val} µg/m³`.

#### 5.1.7 Footer & Attribution
Centered below the bento grid (`padding: 20px 16px calc(var(--safe-bottom-pad) + 92px)`):
- Line 1: `Weather for {City}` · `Updated {relativeTime}` (e.g. `Just now`, `4m ago`, or `Offline · 2h ago`).
- Line 2: Tappable pill button `Source: ECMWF IFS (Open-Meteo)` → opens **Data Source** sheet (plus optional note like `Days 8–10 from ECMWF IFS` if stitched) · subtle `Compare` text link → opens **Compare Sources** sheet.
- Line 3 (when required by open-data license): `Weather data by Open-Meteo.com (CC BY 4.0)` or active provider attribution link.

#### 5.1.8 Floating Bottom Toolbar (`IMG_0088`–`IMG_0094`)
- Fixed wrapper: `position: fixed; left: 0; right: 0; bottom: calc(var(--safe-bottom-pad) + 8px); z-index: 40; pointer-events: none; padding: 0 24px; display: flex; align-items: center; justify-content: space-between;`.
- **Left (`48 × 48px` `.liquid-glass-pill` circle):** `Map` icon (`21px` white) → opens Fullscreen Map.
- **Center (`.liquid-glass-pill` capsule, `height: 48px`, `padding: 0 18px`):** Overflow-scaling page indicator:
  - Up to `7`–`8` dots visible at once (index `0` renders a `12px` filled `Navigation` arrow when `My Location` is enabled).
  - When total locations `> 8`, keep a sliding window centered around `activeIndex`, scaling the outermost edge indicator(s) down to `5px` / `3.5px` (and smoothly translating with `transform`) — exact `IMG_0088` & `IMG_0093` behavior!
  - Active indicator: `#FFFFFF` (`8px` diameter); inactive: `rgba(255,255,255,0.42)` (`7px` diameter).
  - Tapping the left/right half steps `±1`; pointer-scrubbing horizontally across the pill jumps directly to the mapped index!
- **Right (`48 × 48px` `.liquid-glass-pill` circle):** `List` icon (`22px` white) → navigates to City List (hidden on `≥ 1024px` when the split-view sidebar is expanded).

---

### 5.2 Screen 2: City List & Search (`src/pages/ListPage.tsx`, `IMG_0087`)
- **Canvas background:** `linear-gradient(180deg, #48505B 0%, #464E58 100%)`.
- **Header (`padding: calc(var(--safe-top-pad) + 4px) 20px 14px`):**
  - Left: `Weather` (`36px` bold white).
  - Right: optional `Update` emerald/glass pill (only when `usePwaUpdate().updateAvailable === true`) + `44 × 44px` `.liquid-glass-pill` `...` button (switches to a `Done` glass pill while `editMode === true`).
- **Location Cards (`16px` side padding, `12px` gap, `padding-bottom: calc(var(--safe-bottom-pad) + 96px)`):**
  - First card: `My Location` (when enabled; if geolocation is denied or unavailable, show a subtle tappable prompt card `"Turn on Location"` only once or omit cleanly with a toggle inside `Edit List`).
  - Remaining cards: saved locations sorted by ascending `order`.
  - Each card (`height: 124px`, `border-radius: 20px`, `overflow: hidden`, `position: relative`, `cursor: pointer`):
    - Background: miniature live sky gradient + static/slow cloud SVG + sun flare / stars / static rain streaks corresponding to that city's *own* weather & local time of day!
    - Subtle scrim: `linear-gradient(180deg, rgba(0,0,0,0.06) 0%, rgba(0,0,0,0.20) 100%)`.
    - Top row: Left (`City` `25px` bold, below it `My Location` or live local `HH:mm` `15px` semibold); Right (`{temp}°` `54px` light).
    - Bottom row: Left (if active alert: stacked `15px` white `warning-triangle-fill` above single-line alert headline `Yellow Warning for Rain`, matching `IMG_0087` Barcelona! Else condition text `16px` medium); Right (`H:{h}°  L:{l}°` `15px` semibold).
    - Skeleton state (only on very first launch before any cache exists): muted dark slate shimmer pulsing softly (`124px` tall, `20px` radius).
    - In `editMode`: smoothly slide in a red minus-circle delete button (`#FF453A`) on the left and a drag-reorder grip (`≡`) on the right (support pointer drag-and-drop reordering on touch & mouse, plus accessible up/down buttons; persist updated `order` batch to Firestore/`localStorage`). Also allow swipe-left-to-delete outside `editMode`, always paired with a 5-second **Undo** toast!
- **Bottom Gradient Scrim:** `position: fixed; bottom: 0; left: 0; right: 0; height: 112px; background: linear-gradient(to top, rgba(38,44,54,0.88) 0%, rgba(38,44,54,0) 100%); pointer-events: none; z-index: 30;`.
- **Floating Bottom Search Pill (`IMG_0087`):**
  - `.liquid-glass-search`, `height: 48px`, `border-radius: 9999px`, `left: 28px; right: 28px; bottom: calc(var(--safe-bottom-pad) + 8px); z-index: 40;`.
  - Left `Search` icon (`19px` white), button/input displaying `Search for a city or airport` (`17px`), right `Mic` icon (`19px` white — launches Web Speech API if supported; otherwise gracefully hidden so there is never a dead button!).
- **Active Search Overlay:**
  - Tapping the pill opens a full-screen blurred overlay (`rgba(28, 32, 40, 0.86)`, `backdrop-filter: blur(36px)`) with the search pill pinned cleanly **at the top** (`top: var(--safe-top-pad)`) beside a `44 × 44px` circular `✕` Cancel button so mobile virtual keyboards never obscure it!
  - Auto-focuses input; debounce `250ms`; calls Open-Meteo Geocoding API (`count=10`). Shows inline `✕` clear button when non-empty.
  - Result rows (`min-height: 52px`, `border-bottom: 1px solid rgba(255,255,255,0.08)`): bold matched city/airport name, muted `admin1, country`, optional subtle `Plane` icon for `feature_code === 'AIRP'`, subtle `Added` check if already saved.
  - Tapping a result fetches/shows a **Full-Screen City Preview Sheet** rendering the complete City Detail view with `Cancel` (top-left glass pill) and `Add` (top-right glass pill; changes to `Done` if already saved). Tapping `Add` saves to Firestore/`localStorage`, closes preview & search, and either adds cleanly to the list or opens the new city.

### 5.3 Overflow (`...`) Popover Menu (`src/components/ListMenu.tsx`, `IMG_0092`)
Anchored top-right (`top: var(--safe-top-pad); right: 20px; width: 252px; border-radius: 32px; z-index: 60;`), `.liquid-glass-menu`, animated from `transform-origin: top right` (`scale(0.88) opacity(0) → scale(1) opacity(1)`, `200ms cubic-bezier(0.22, 1, 0.36, 1)`). Transparent full-screen scrim behind it dismisses on tap.

| Group | Item | Icon | Action / Indicator |
| :--- | :--- | :--- | :--- |
| **1** | `Edit List` | `Pencil` | Toggles drag-reorder & delete mode on City List. |
| **1** | `Notifications` | `Bell` (with tiny badge dot) | Opens **Notifications** sheet. |
| **2** | `Celsius` | Leading `Check` (when active) + `°C` | Immediately switches `units.temperature = 'C'` (0 ms, no refetch). |
| **2** | `Fahrenheit` | Leading `Check` (when active) + `°F` | Immediately switches `units.temperature = 'F'` (0 ms, no refetch). |
| **3** | `Units` | `BarChart3` (3 ascending outline bars) | Opens **Units** sheet. |
| **3** | `Data Source` *(added)* | `Layers` / `Database` | Opens **Data Source** sheet; shows compact muted subtitle of active default (e.g. `ECMWF IFS`). |
| **4** | `Report an Issue` | `MessageSquareWarning` | Opens **Report an Issue & App** sheet (diagnostics, feedback, `Check for update`, build time, Google account & `Sign out`). |

### 5.4 Modal Sheets & Sub-Views
All modal sheets share a unified `src/components/Sheet.tsx` (`.liquid-glass-menu` dark frosted bottom sheet on phone with drag-handle pill + swipe-down-to-dismiss, centered `max-w-lg` rounded dialog on iPad/desktop, `useBackHandler` registered at priority `30`).

1. **Day Detail Sheet (`DayDetailSheet.tsx`):**
   - Header: formatted date (`Tuesday, 22 December`) + close `✕` glass circle.
   - Horizontal 10-day mini selector strip (`T 17`, `F 18`, ..., active day highlighted in white circle `#FFFFFF` with dark text — or `#00C0E8` for `Today`).
   - Metric selector pill dropdown: `Conditions`, `Precipitation`, `Wind`, `UV Index`, `Humidity`, `Feels Like`, `Visibility`, `Pressure`.
   - Top headline readout (updates live while scrubbing the chart!).
   - Touch/pointer-scrubbable 24-hour SVG chart (`00`, `06`, `12`, `18` axis ticks, vertical crosshair line + floating pill readout on drag).
   - Daily summary block below (e.g. high/low, total rain, max gust & dominant direction, sunrise/sunset).
2. **Units Sheet (`UnitsSheet.tsx`):**
   - Segmented/radio pickers for:
     - **Temperature:** `°C`, `°F` (default `°C`)
     - **Wind:** `km/h`, `mph`, `m/s`, `kt`, `bft` (default `km/h`)
     - **Precipitation:** `mm`, `in` (default `mm`)
     - **Pressure:** `hPa`, `mbar`, `inHg`, `mmHg` (default `hPa`)
     - **Distance:** `km`, `mi` (default `km`)
     - **Time Format:** `24-hour`, `12-hour`, `Auto` (default `24-hour`, matching screenshots!)
3. **Data Source Sheet (`DataSourceSheet.tsx`):**
   - Scope segmented toggle (when opened from a city): **`Global`** vs **`{CityName} only`** (allows setting e.g. `ECMWF IFS` globally, `MeteoSwiss ICON-CH` for Herrliberg, `DWD ICON` or `Turkey Hybrid` for Izmir, with `"Use global default"` reset!).
   - Grouped selectable list matching Section 6.2 (Free Open-Meteo models, Optional BYOK API-key providers, Optional Phase 2 Proxy providers), each showing: name, 1-line coverage/accuracy note, horizon pill (`10d`, `5d + ECMWF`, etc.), status/cost pill (`Free`, `API key`, `Needs proxy`), and active checkmark.
   - Tapping a BYOK provider without a saved key expands an inline **Configure API Key** card (masked password input, `Save` → writes to `/appConfig/secrets` if admin else `/users/{uid}/private/secrets` or `localStorage` in local preview, `Test` button, `Remove`, and brief quota-cap reminder).
   - Footer button: **`Compare Models for {City}`** → opens **Compare Sources Sheet** (fetches `ecmwf_ifs`, `icon_seamless`, `gfs_seamless` in a single Open-Meteo request and displays a clean table of Today + next 4 days showing `H/L`, `Rain mm`, `Rain %`, and `Max Wind` side-by-side).
   - Toggle: **`My Location` (GPS)** enable/disable (also reflected in City List).
4. **Notifications Sheet (`NotificationsSheet.tsx`):**
   - **Phase 1 (no Cloud Functions):** Clean info banner explaining `"In-app severe weather banners are active. Background push alerts require the optional Firebase Cloud Functions Web Push setup (and Add to Home Screen on iPhone/iPad)."` + toggle for in-app alert banners & soundless badge.
   - **Phase 2 (when `/api/push/status` responds `configured: true`):** Mirrors `Life`'s Web Push settings — browser permission button, device subscription toggle, per-city `Severe Weather` & `Daily Summary` (time picker, default `07:30`) toggles, and `Send test notification` button.
5. **Report an Issue & App Sheet (`ReportIssueSheet.tsx`):**
   - Category pills (`Temperature`, `Rain/Snow`, `Wind`, `Sky/Icon`, `Map`, `Other`), optional short note, `Copy diagnostic report` button (copies safe JSON with zero API keys/tokens!).
   - **App & Updates** card (reusing `usePwaUpdate`): Build timestamp (`buildLabel`), `Check for update`, `Update now` (when available), `Reload app`, `Clear weather cache`.
   - **Account** card: Signed-in Google email & avatar (or `"Local Preview Mode"`), sync status (`Synced via Firestore`), `Sign out` button.
6. **Warning Detail Sheet (`WarningSheet.tsx`):**
   - Lists all active `WeatherAlert` items for the city: severity badge (`Yellow` / `Orange` / `Red` / `Advisory`), headline, issuer, `Effective` → `Expires` formatted in city local time, description, instructions, and optional external link (`target="_blank" rel="noopener noreferrer"`).

---

## 6. Weather Data Sources, Accuracy & Pluggable Providers

### 6.1 Why **Open-Meteo `ecmwf_ifs` (9 km)** Is the Recommended Free Default
Every weather provider below was researched and tested live against today's screenshots (December 17, 2026) — specifically for **Turkey** (İzmir `38.4237, 27.1428` and Van `38.50, 43.40`) and **Switzerland** (Herrliberg `47.2896, 8.6134`):

- **Empirical Turkey check (`IMG_0090.PNG` İzmir vs. live Open-Meteo):**
  - `IMG_0090.PNG` (Apple Weather): Tue `32 mm` (`85%`), Wed `9 mm` (`70%`), Thu `13 mm` (`75%`).
  - `ecmwf_ifs` (ECMWF IFS 9 km HRES + ensemble `precipitation_probability`): Tue **`31.5 mm` (`90%`)**, Wed `1.6 mm` (`76%`), Thu **`13.2 mm` (`84%`)** — all 10 days populated, zero API key, full browser CORS (`*`).
  - `best_match` (which picked `ICON-EU` for days 1–5): Tue `0.6 mm` (`61%`) — significantly underestimated/delayed the incoming Mediterranean storm on that run.
- **Why `ecmwf_ifs` beats the other free options as the single default:**
  - Highest-ranked global medium-range numerical model (9 km full resolution) across Turkey's complex terrain and four surrounding seas, AND equally strong globally (Switzerland, Spain, US).
  - Returns **all 10 full forecast days** (unlike `icon_seamless` at 7.5d, `ukmo_seamless` at 7d, `meteoswiss_icon_seamless` at 5d, or `meteofrance_seamless` at 4d).
  - Returns `precipitation_probability`, `precipitation`, `rain`, `snowfall`, `wind_gusts_10m`, `wind_direction_10m`, `visibility`, `pressure_msl`, `dew_point_2m`, and `past_days=1` (`264/264` non-null).
  - **One verified gap:** `ecmwf_ifs` returns `null` for `uv_index` and `uv_index_max`. The adapter cleanly supplements those 2 fields with a tiny parallel 2-variable request to `models=best_match` (negligible quota weight).
  - **Free non-commercial tier:** 10,000 API calls/day, 5,000/hour, 600/minute, CC BY 4.0 attribution required. (Note: Open-Meteo weights calls fractionally by `locations × variables/10 × days/14`; see Section 7.4 for strict quota discipline.)

### 6.2 Full Pluggable Provider Catalog

| ID | Display Name | Group | Horizon | Turkey / Global Notes | Auth / CORS | Phase |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `openmeteo:ecmwf_ifs` | **ECMWF IFS (9 km)** | Free (Built-in) | **10 days** | **Default.** Best overall free model for Turkey & global 10-day forecasts. UV supplemented from `best_match`. | Free · No key · CORS `*` | Phase 1 |
| `openmeteo:hybrid_tr_eu` | **Hybrid: ICON-EU + ECMWF** | Free (Built-in) | **10 days** | Uses DWD `icon_eu` (6.5 km, covers all of Turkey incl. Van & Europe) for hours `0–48` for sharp coastal winds/storms, then stitches `ecmwf_ifs` for `48h–10d`. Falls back cleanly to `ecmwf_ifs` outside Europe/Turkey. | Free · No key · CORS `*` | Phase 1 |
| `openmeteo:best_match` | **Open-Meteo Best Match** | Free (Built-in) | **10 days** | Automatic local-to-global model stitch chosen by Open-Meteo for each coordinate. | Free · No key · CORS `*` | Phase 1 |
| `openmeteo:icon_seamless` | **DWD ICON (6.5–13 km)** | Free (Built-in) | 7.5d *(+ECMWF 8–10)* | Strong short-term wind & local detail across Turkey & Europe; auto-stitched with `ecmwf_ifs` for trailing `null` days (`fallbackNote`). | Free · No key · CORS `*` | Phase 1 |
| `openmeteo:meteoswiss` | **MeteoSwiss ICON-CH** | Free (Built-in) | 5d *(+ECMWF 6–10)* | 1–2 km Alpine model (`meteoswiss_icon_seamless`). Ideal **per-city override** for Herrliberg/Switzerland; auto-falls back to `ecmwf_ifs` outside Alpine domain & days 6–10. | Free · No key · CORS `*` | Phase 1 |
| `openmeteo:gfs_seamless` | **NOAA GFS / HRRR** | Free (Built-in) | **10 days** | 3 km HRRR in US, 13 km global. Ideal comparison or per-city override for NY, SF, Mountain View. | Free · No key · CORS `*` | Phase 1 |
| `openmeteo:ukmo_seamless` | **UK Met Office** | Free (Built-in) | 7d *(+ECMWF 8–10)* | 10 km global; auto-stitched with `ecmwf_ifs` for days 8–10. | Free · No key · CORS `*` | Phase 1 |
| `openmeteo:ecmwf_aifs` | **ECMWF AIFS (AI)** | Free (Built-in) | **10 days** | Uses model `ecmwf_aifs025_single` (not legacy `ecmwf_aifs025`). Experimental ML model; any `null` fields (e.g. `precip_prob`, `visibility`, `uv`) supplemented from `ecmwf_ifs` with subtle note. | Free · No key · CORS `*` | Phase 1 |
| `google_weather` | **Google Weather API** | Optional BYOK | **10 days** (240h) | AI-enhanced (WeatherNext/GraphCast), hyperlocal, **official alerts incl. Turkey**, minute-level precip. **5,000–10,000 free calls/mo per SKU** (Google Cloud billing + hard quota cap recommended). Base: `https://weather.googleapis.com/v1/`. | API key in Firestore secrets · **CORS verified** (dynamic `Origin`) | Phase 1b (adapter ready) |
| `owm_onecall` | **OpenWeatherMap One Call 3.0** | Optional BYOK | 8 days (48h) | **1,000 free calls/day** (card required; set hard cap at 1,000/day in OWM console). Includes official alerts. Daily rows 9–10 omitted; hourly-based 12-bar/wind sparklines for days 3–8 use daily fallback display gracefully. | API key · CORS `*` | Phase 1b |
| `pirate_weather` | **Pirate Weather** | Optional BYOK | 7–8 days | **10,000 free calls/mo**; Dark Sky-compatible schema (NOAA/ECMWF). | API key · CORS `*` | Phase 1b |
| `tomorrow_io` | **Tomorrow.io** | Optional BYOK | 5–6 days | **500 calls/day, strict 25 calls/hour cap** (only fetch active city, never batch-poll all 10!). Rich precipitation intensity. | API key · CORS `*` | Phase 1b |
| `weatherapi` | **WeatherAPI.com** | Optional BYOK | **3d free** / 14d paid | 100,000 calls/mo free, includes official alerts, **but free tier is strictly capped at 3-day forecast**. Surface clear notice in UI. | API key · CORS `*` | Phase 1b |
| `mgm_turkey` | **MGM (Türkiye Resmi)** | Optional Proxy | 5d *(+ECMWF 6–10)* | Official Turkish State Meteorological Service (`servis.mgm.gov.tr`) — station observations, 5-day forecast, & official Turkish warnings. Undocumented internal endpoints; **strictly requires Cloud Function proxy + 30–60 min cache** (no CORS). Auto-falls back to `ecmwf_ifs` outside TR & days 6–10. | No key · **Requires Phase 2 proxy** | Phase 2 |
| `met_norway` | **MET Norway (`Yr.no`)** | Optional Proxy | 9 days | Free CC BY 4.0, high European accuracy. Requires mandatory custom `User-Agent` header (forbidden in browser `fetch()`), so **requires Phase 2 proxy**. | No key · **Requires Phase 2 proxy** | Phase 2 |
| `apple_weatherkit` | **Apple WeatherKit** | Optional Proxy | 10 days | Official Apple Weather data (closest possible to iOS app). Requires paid **USD 99/yr Apple Developer Program** + ES256 JWT signing in Cloud Functions. *(Excluded from Phase 1 because user has no Apple Developer account.)* | Paid dev acct · **Phase 2 proxy** | Phase 2 (optional) |

*(Note: For BYOK providers with only 48h of hourly data like OWM One Call 3.0, days 3+ in the 10-day Precipitation & Wind modes gracefully fall back to a clean uniform bar / daily-range pill instead of crashing or drawing empty graphs!)*

### 6.3 Verified Open-Meteo Endpoint Contracts

**Primary forecast URL (single or batched coordinates):**
```text
GET https://api.open-meteo.com/v1/forecast
  ?latitude=38.4237,47.2896
  &longitude=27.1428,8.6134
  &models=ecmwf_ifs
  &current=temperature_2m,apparent_temperature,is_day,precipitation,rain,showers,snowfall,weather_code,cloud_cover,pressure_msl,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m
  &hourly=temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation_probability,precipitation,rain,showers,snowfall,weather_code,pressure_msl,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day
  &daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,precipitation_sum,rain_sum,snowfall_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant
  &temperature_unit=celsius
  &wind_speed_unit=kmh
  &precipitation_unit=mm
  &timezone=auto
  &past_days=1
  &forecast_days=10
```
- **Critical parsing rule 1 (batching):** When 1 coordinate pair is passed, Open-Meteo returns a JSON **object**; when `>= 2` pairs are passed, it returns a JSON **array**. Always normalize with `const items = Array.isArray(raw) ? raw : [raw];`.
- **Critical parsing rule 2 (multi-model key suffixes):** When **1** model is passed (`models=ecmwf_ifs`), JSON keys are unsuffixed (`temperature_2m`). When **2 or more** models are passed in one call (`models=icon_eu,ecmwf_ifs` for `hybrid_tr_eu` or `Compare Sources`), Open-Meteo **suffixes every variable key** with the model name (`temperature_2m_icon_eu`, `temperature_2m_ecmwf_ifs`). Write a tiny helper `readField(obj, key, model, isMultiModel)`!
- **Derived `pressureTrend`:** Compute `pressureHpa(now) - pressureHpa(now - 3h)` from `hourly` (enabled by `past_days=1`): `> +1.0` → `'rising'`, `< -1.0` → `'falling'`, else `'steady'`.
- **UV supplement (for `ecmwf_ifs` and any model with null UV):**
  ```text
  GET https://api.open-meteo.com/v1/forecast
    ?latitude={lats}&longitude={lons}&models=best_match
    &hourly=uv_index&daily=uv_index_max&timezone=auto&past_days=1&forecast_days=10
  ```
- **Lightweight City List summary batch** (when refreshing non-active cities in background, saves ~70% quota weight):
  Only fetch `current=temperature_2m,is_day,weather_code,precipitation` + `daily=temperature_2m_max,temperature_2m_min,sunrise,sunset` + `forecast_days=1`! Fetch the full 11-day hourly payload when a city becomes `activeIndex` or `activeIndex ± 1` (or when its full cache is stale).
- **Air Quality (lazy, non-blocking, 60-min cache):**
  ```text
  GET https://air-quality-api.open-meteo.com/v1/air-quality
    ?latitude={lat}&longitude={lon}
    &current=european_aqi,us_aqi,pm2_5,pm10&timezone=auto
  ```
- **Forward Geocoding (cities, districts, & IATA airports like `IST`, `ADB`, `ZRH`, `SFO`):**
  ```text
  GET https://geocoding-api.open-meteo.com/v1/search
    ?name={encodeURIComponent(query)}&count=10&language=en&format=json
  ```
- **Reverse Geocoding (`My Location` — keyless, CORS-friendly, no forbidden `User-Agent`):**
  ```text
  GET https://api.bigdatacloud.net/data/reverse-geocode-client
    ?latitude={lat}&longitude={lon}&localityLanguage=en
  ```
  Resolve display name via `data.city || data.locality || data.principalSubdivision || 'My Location'`. Cache by `lat.toFixed(2),lon.toFixed(2)` for 24 hours. (Fallback to `${lat.toFixed(2)}, ${lon.toFixed(2)}` if offline.)

### 6.4 Severe Weather Alerts Strategy
- **US locations (`countryCode === 'US'`):** Direct keyless browser GET (CORS `*` verified):
  ```text
  GET https://api.weather.gov/alerts/active?point={lat.toFixed(4)},{lon.toFixed(4)}
  ```
  Map NWS `severity` (`Extreme` → `red`, `Severe` → `orange`, `Moderate` → `yellow`, `Minor` → `advisory`).
- **Providers with native alerts** (`google_weather`, `owm_onecall`, `pirate_weather`, `weatherapi`): Parse alerts directly from the provider payload (covers Turkey, Spain, Switzerland, US, etc.).
- **Europe & Turkey on Open-Meteo (Phase 2 optional Cloud Function `/api/alerts`):**
  - *Verified caveat:* `feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-spain` (and other EU countries) return HTTP 200 **without** CORS headers, so they must be fetched server-side. `meteoalarm-legacy-atom-turkey` / `-turkiye` return **404**. The modern MeteoAlarm OGC EDR API (`https://api.meteoalarm.org/edr/v1/...`) returns `401` (requires a free API portal token).
  - Therefore, in Phase 2, `/api/alerts` fetches: (a) **MGM official warnings** for `TR` (cached 15 min), (b) **MeteoAlarm EDR / Atom CAP feeds** for supported European countries (with point-in-polygon / region match, cached 15 min), and (c) NWS for `US`.
  - In **Phase 1**, when using Open-Meteo for non-US locations, `alerts` stays `[]` (never synthesized!). Note this honestly inside the Notifications sheet (`"European & Turkish warning banners require a key-based provider like Google Weather / OWM or Phase 2 proxy"`).

### 6.5 WMO Weather Code Mapping (`src/utils/wmo.ts`)
Map every standard WMO code returned by Open-Meteo (and map third-party provider icons into the same canonical `WeatherIconId` & `SkyCondition`):

| WMO Code | Label (Day / Night) | Icon (Day / Night) | Sky Condition | Precip Type |
| :--- | :--- | :--- | :--- | :--- |
| `0` | `Sunny` / `Clear` | `sun-fill` / `moon-stars-fill` | `clear` | `none` |
| `1` | `Mostly Sunny` / `Mostly Clear` | `sun-fill` / `moon-stars-fill` | `clear` | `none` |
| `2` | `Partly Cloudy` | `cloud-sun-fill` / `cloud-moon-fill` | `partly_cloudy` | `none` |
| `3` | `Cloudy` | `cloud-fill` | `cloudy` | `none` |
| `45, 48` | `Fog` / `Rime Fog` | `cloud-fog-fill` | `fog` | `none` |
| `51, 53, 55` | `Light Drizzle` / `Drizzle` / `Heavy Drizzle` | `cloud-drizzle-fill` | `rain` | `rain` |
| `56, 57` | `Freezing Drizzle` | `cloud-sleet-fill` | `rain` | `mixed` |
| `61, 63` | `Light Rain` / `Rain` | `cloud-rain-fill` | `rain` | `rain` |
| `65` | `Heavy Rain` | `cloud-heavyrain-fill` | `rain` | `rain` |
| `66, 67` | `Freezing Rain` | `cloud-sleet-fill` | `rain` | `mixed` |
| `71, 73, 75, 77` | `Light Snow` / `Snow` / `Heavy Snow` / `Snow Grains` | `snowflake` (or `cloud-snow-fill` for light) | `snow` | `snow` |
| `80, 81, 82` | `Light Showers` / `Showers` / `Heavy Showers` | `cloud-rain-fill` / `cloud-heavyrain-fill` | `rain` | `rain` |
| `85, 86` | `Snow Showers` | `snowflake` | `snow` | `snow` |
| `95` | `Thunderstorm` | `cloud-bolt-rain-fill` | `storm` | `rain` |
| `96, 99` | `Thunderstorm with Hail` | `cloud-bolt-rain-fill` | `storm` | `mixed` |

*(For `IMG_0087` Mountain View `Mostly Cloudy`, map WMO `3` with `cloud_cover` `65–88%` to `Mostly Cloudy` and `> 88%` to `Cloudy`!)*

---

## 7. Data Contracts, Caching & Performance Architecture

### 7.1 Canonical TypeScript Types (`src/types.ts` & `src/services/weather/types.ts`)
```ts
export type ForecastMode = 'conditions' | 'precipitation' | 'wind';

export type WeatherProviderId =
  | 'openmeteo:ecmwf_ifs'
  | 'openmeteo:hybrid_tr_eu'
  | 'openmeteo:best_match'
  | 'openmeteo:icon_seamless'
  | 'openmeteo:meteoswiss'
  | 'openmeteo:gfs_seamless'
  | 'openmeteo:ukmo_seamless'
  | 'openmeteo:ecmwf_aifs'
  | 'google_weather'
  | 'owm_onecall'
  | 'pirate_weather'
  | 'tomorrow_io'
  | 'weatherapi'
  | 'mgm_turkey'
  | 'met_norway'
  | 'apple_weatherkit';

export type SkyCondition = 'clear' | 'partly_cloudy' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog';
export type TimeOfDay = 'dawn' | 'day' | 'dusk' | 'night';
export type PrecipType = 'none' | 'rain' | 'snow' | 'mixed';
export type AlertSeverity = 'advisory' | 'yellow' | 'orange' | 'red';

export interface UnitPreferences {
  temperature: 'C' | 'F';
  wind: 'kmh' | 'mph' | 'ms' | 'kt' | 'bft';
  precipitation: 'mm' | 'in';
  pressure: 'hPa' | 'mbar' | 'inHg' | 'mmHg';
  distance: 'km' | 'mi';
  timeFormat: '24h' | '12h' | 'auto';
}

export interface SavedLocation {
  id: string;                 // Firestore doc ID (e.g. "loc_38.42_27.14" or auto-ID)
  name: string;               // "Izmir"
  admin1: string;             // "İzmir"
  country: string;            // "Türkiye"
  countryCode: string;        // "TR" (ISO-3166-1 alpha-2)
  lat: number;
  lon: number;
  timezone: string;           // IANA, e.g. "Europe/Istanbul"
  featureCode: string;        // e.g. "PPLA", "AIRP", ""
  order: number;              // 0..100
  providerOverride: WeatherProviderId | null;
  notifyAlerts: boolean;
  notifyRain: boolean;
  createdAt: number;          // epoch ms, immutable
  updatedAt: number;          // epoch ms
}

export interface UserSettings {
  units: UnitPreferences;
  defaultProvider: WeatherProviderId;
  useMyLocation: boolean;
  defaultForecastMode: ForecastMode;
  lastActiveLocationId: string; // 'my-location' or SavedLocation.id
  notificationsEnabled: boolean;
  dailySummaryTime: string;     // 'HH:mm', default '07:30'
  updatedAt: number;
}

export interface CurrentWeather {
  observedAt: string;           // local ISO 'YYYY-MM-DDTHH:mm'
  tempC: number;
  feelsLikeC: number;
  isDay: boolean;
  weatherCode: number;
  conditionLabel: string;
  iconId: string;
  skyCondition: SkyCondition;
  cloudCoverPct: number | null;
  humidityPct: number | null;
  dewPointC: number | null;
  pressureHpa: number | null;
  pressureTrend: 'rising' | 'steady' | 'falling' | null;
  visibilityKm: number | null;
  uvIndex: number | null;
  windSpeedKmh: number;
  windGustKmh: number;
  windDirDeg: number | null;
  precipMm: number;
  precipType: PrecipType;
}

export interface HourlyPoint {
  time: string;                 // local ISO 'YYYY-MM-DDTHH:00'
  epochMs: number;              // computed accurately using utcOffsetSeconds / timezone
  tempC: number;
  feelsLikeC: number | null;
  weatherCode: number;
  iconId: string;
  isDay: boolean;
  precipMm: number;
  precipProbPct: number | null; // 0..100
  precipType: PrecipType;
  windSpeedKmh: number;
  windGustKmh: number;          // normalized >= windSpeedKmh
  windDirDeg: number | null;
  humidityPct: number | null;
  dewPointC: number | null;
  pressureHpa: number | null;
  visibilityKm: number | null;
  uvIndex: number | null;
  cloudCoverPct: number | null;
}

export interface DailyPoint {
  date: string;                 // 'YYYY-MM-DD' in location timezone
  weatherCode: number;
  iconId: string;
  conditionLabel: string;
  tempMinC: number;
  tempMaxC: number;
  sunrise: string | null;       // local ISO 'YYYY-MM-DDTHH:mm'
  sunset: string | null;        // local ISO 'YYYY-MM-DDTHH:mm'
  precipSumMm: number;
  precipProbMaxPct: number | null;
  precipType: PrecipType;
  windSpeedMinKmh: number;      // derived from that day's 24 hourly windSpeedKmh (fallback daily)
  windSpeedMaxKmh: number;
  windGustMaxKmh: number;
  windDirDominantDeg: number | null;
  uvIndexMax: number | null;
}

export interface WeatherAlert {
  id: string;
  severity: AlertSeverity;
  event: string;                // e.g. "Rain"
  headline: string;             // e.g. "Yellow Warning for Rain"
  description: string;
  instruction: string | null;
  sender: string;               // e.g. "AEMET", "NWS", "MGM"
  effectiveAt: string | null;   // ISO
  expiresAt: string | null;     // ISO
  url: string | null;
}

export interface AirQuality {
  europeanAqi: number | null;
  usAqi: number | null;
  pm25: number | null;
  pm10: number | null;
  fetchedAt: number;
}

export interface NormalizedForecast {
  providerId: WeatherProviderId;
  providerLabel: string;        // e.g. "ECMWF IFS (Open-Meteo)"
  attributionText: string;
  attributionUrl: string;
  fallbackNote: string | null;  // e.g. "Days 8–10 from ECMWF IFS"
  lat: number;
  lon: number;
  timezone: string;
  utcOffsetSeconds: number;
  fetchedAt: number;            // epoch ms
  detailLevel: 'summary' | 'full';
  current: CurrentWeather;
  hourly: HourlyPoint[];        // includes today 00:00..now (via past_days=1) when detailLevel === 'full'
  daily: DailyPoint[];          // index 0 = today (up to 10 items)
  alerts: WeatherAlert[];
  airQuality: AirQuality | null;
}
```

### 7.2 Timezone & "Now" Math (Critical — Avoid Browser-Timezone Bugs!)
Users constantly inspect cities across 3+ continents (Herrliberg `UTC+1`, İzmir `UTC+3`, New York `UTC-5`, San Francisco `UTC-8`). **Never** call `new Date().getHours()` or `new Date("2026-12-17T18:00")` expecting the city's local time!
- Format every city's current clock using `Intl.DateTimeFormat('en-GB', { timeZone: forecast.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })` (or `h12` for 12-hour mode).
- Compute a city's local `(year, month, day, hour, minute)` with `Intl.DateTimeFormat(...).formatToParts(now)` (helper `getLocalParts(nowMs, timeZone)` in `src/utils/time.ts`).
- When parsing Open-Meteo's offset-less local ISO strings (`"2026-12-17T18:00"`), compare **date/hour prefixes directly** (`slice(0, 10)` for `YYYY-MM-DD`, `slice(11, 13)` for `HH`, `slice(11, 16)` for `HH:mm`) so DST shifts never misalign hours by ±1!

### 7.3 Model Stitching (`src/utils/stitch.ts`)
Whenever a user picks a shorter-horizon or regional model (`icon_seamless`, `meteoswiss`, `ukmo_seamless`, `hybrid_tr_eu`, `ecmwf_aifs`), fetch `ecmwf_ifs` alongside it (or sequentially if fallback needed) and merge deterministically:
- For `hourly` and `daily`, align by `time` / `date`.
- For `hybrid_tr_eu`: take `icon_eu` for indices with `0 <= offsetHours <= 48` (and non-null `tempC`), else `ecmwf_ifs`. If all `icon_eu` values are `null` (outside coverage), return `ecmwf_ifs` with `fallbackNote = "Outside ICON-EU area · Using ECMWF IFS"`.
- For shorter models (`icon_seamless`, `meteoswiss`, `ukmo_seamless`): keep primary wherever `tempC != null`; fill trailing `null` hours/days from `ecmwf_ifs`, setting `fallbackNote = "Days X–10 from ECMWF IFS"`.
- For `ecmwf_aifs`: fill any null `precipProbPct`, `visibilityKm`, `windGustKmh`, `uvIndex` from `ecmwf_ifs` with `fallbackNote = "Supplemented with ECMWF IFS"`.

### 7.4 Stale-While-Revalidate Caching & Instant Loading
- **Cache key (`localStorage`, `weather_cache_v1`):** `${providerId}:${lat.toFixed(2)},${lon.toFixed(2)}`.
- **Eviction:** LRU cap of **24 entries** (each full forecast is `~18 KB` JSON → `~430 KB` total, well under the 5 MB `localStorage` limit). Wrap `setItem` in `try/catch` and prune oldest half on `QuotaExceededError`.
- **Fresh TTL:** `10 minutes` (`600_000 ms`). Skip network call on city switch or tab resume if fresh (unless user explicitly pulls to refresh or switches data source).
- **Stale-while-revalidate TTL:** `24 hours`. On cold launch, hydrate `forecasts` synchronously from `localStorage` **before first render** so the user sees the active city's full sky, temperature, hourly strip, and 10-day forecast in **`< 150 ms`** with zero blank spinner! Silently revalidate in the background.
- **In-flight deduplication:** Maintain a `Map<string, Promise<NormalizedForecast>>` so rapid swipes or React StrictMode double-effects never duplicate upstream fetches.
- **Offline resilience:** If fetch fails while a stale entry exists, keep rendering the cached forecast and display `Offline · Updated {rel}` (or `Last updated {rel}`) in the footer — never replace valid cached weather with an error screen.
- **Local clock tick:** Run a single lightweight `30_000 ms` interval (only while `document.visibilityState === 'visible'`) updating `nowMs` so City List `HH:mm` times, `Today`'s active 2-hour precipitation outline, `Now` wind dot, and `dawn/day/dusk/night` transitions stay accurate with zero network traffic.
- **Open-Meteo quota check:** 10 cities × ~1.5 weighted calls × 30 refreshes/day ≈ `450` calls/day (4.5% of the 10,000/day free limit).

### 7.5 Performance Budgets
- Initial JS (gzipped, excluding lazy `leaflet` chunk): target **`< 160 KB`** total (split `react-vendor`, `firebase-auth`, `firebase-firestore`, `firebase-core`, `app`).
- Cold cached First Contentful Paint → real temperature & sky rendered: **`< 400 ms`** on mobile.
- Vertical scroll & horizontal city swipe: **`60 fps`** (no `setState` on scroll; only `transform`/`opacity` transitions; window city pager DOM to `activeIndex - 1`, `activeIndex`, `activeIndex + 1`; pause canvas animations when `document.hidden`).
- Embedded Map card & `leaflet` JS/CSS: loaded **only** when scrolled near viewport or user taps the Map button.

---

## 8. Interactive Maps (Precipitation Radar & Animated Wind)

### 8.1 Map Engine & Basemaps (`src/components/map/WeatherMap.tsx`, lazy-loaded)
- **Primary engine:** `leaflet` (`^1.9.4`, matching `../Commuter`).
- **Default free basemap (CORS `*` verified, keyless):**
  - Precipitation layer (light clean map matching `IMG_0089`): `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png` (CartoDB Positron — subtle neutral land/water & crisp dark labels so radar stands out!).
  - Wind layer (crisp dark/muted base matching `IMG_0094`): `https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png` below the wind heatmap/particle canvas, topped by `https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}{r}.png` (or `voyager_only_labels` with white text halo `filter: drop-shadow(0 1px 2px rgba(0,0,0,0.85))`) in a custom high `zIndex` Leaflet pane so city names (`Eureka`, `Redding`, `Chico`, `Reno` in `IMG_0094`) float crisply **above** the animated wind heatmap and streamlines!
- **Optional Google Maps basemap (matching `../Commuter`'s preference):** If `googleMapsApiKey` is present in `/appConfig/secrets` (or user secrets), optionally offer a basemap toggle (`Carto (Default)` / `Google Maps`) loading Google Maps JS dynamically with muted clean styling and overlaying the exact same radar tiles & wind canvas! *(Default to Carto so labels reliably sit above the wind canvas and zero Maps quota is consumed until opted in.)*

### 8.2 Precipitation Radar Layer (`IMG_0089`)
- **Default free source — RainViewer API (CORS `*` verified, keyless, personal non-commercial use):**
  - Fetch `https://api.rainviewer.com/public/weather-maps.json` (cache 5 min).
  - **2026 API constraints (verified Jan 1, 2026 changes):** Only `radar.past` is returned (**13 frames = past 2 hours at 10-minute intervals**; `radar.nowcast` is empty/discontinued), color scheme is locked to **Universal Blue (`2`)**, max zoom is **hard-capped at Level 7**, rate limit `100 req/IP/min`.
  - Tile URL: `${host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png` with Leaflet options `{ tileSize: 256, maxNativeZoom: 7, maxZoom: 12, opacity: 0.68 }` so zooming past level 7 smoothly upscales instead of showing broken blank tiles!
  - In the embedded preview card (`IMG_0089`), default to `zoom = 5` (regional view like Western Europe / Turkey) and render the **latest** frame (`past[past.length - 1]`).
  - In the fullscreen map, render a compact bottom **Play / Pause + 2-hour timeline scrubber** stepping through the 13 past frames (`-2h` → `Now`). Preload only the visible viewport tiles as frames advance (debounce pan/zoom `300ms` to stay way under 100 req/min!).
- **Optional upgraded radar/precip layers (when key saved in `/appConfig/secrets`):**
  - OpenWeatherMap precipitation tiles (`precipitation_new`), MapTiler Weather SDK, or Google Maps Weather API raster tiles (auto-offered in the fullscreen Layer picker when their key exists).

### 8.3 Animated Wind Map Layer (`IMG_0094`) — Zero API Key!
- **Data source:** Lazily fetch a **7 × 7 (49-point) grid** (or `8 × 8 = 64` in fullscreen) of snapped lat/lon coordinates covering the current map bounds (`Math.floor`/`Math.ceil` snapped to `0.5°`–`2°` based on zoom) from Open-Meteo in **one batched HTTP GET** (`current=wind_speed_10m,wind_direction_10m` for preview; optionally `hourly=wind_speed_10m,wind_direction_10m&forecast_hours=24` for fullscreen timeline!).
  - Verified latency: `~121 ms`, `~25 KB` for 64 points!
  - Cache snapped grids in memory + `sessionStorage` for **30 minutes**; debounce map `moveend` by `450 ms`.
- **Rendering (custom Leaflet `Canvas` overlay `src/components/map/WindCanvasLayer.ts`):**
  1. Convert `(speed, dirDeg)` meteorological direction ("blowing *from*") into vector `(u, v)` ("blowing *toward*"): `rad = (dirDeg + 180) * Math.PI / 180`, `u = speed * Math.sin(rad)`, `v = speed * Math.cos(rad)`.
  2. **Smooth heatmap background:** Offscreen low-res canvas (`width/4 × height/4`), bilinearly interpolate `speed` across the grid, map through the wind color ramp (blue `#2374AB` calm → cyan `#22BAD1` → teal `#1EC4B8` → green `#00BB82` → yellow `#F5B727` → orange `#F26B2E` → magenta `#E03B6A`, matching `IMG_0094`!), draw scaled smoothly onto the overlay canvas at `opacity: 0.72`.
  3. **Flowing particle streamlines:** `~320` particles (preview) / `~700` particles (fullscreen). Each `requestAnimationFrame`, fade the particle trail canvas slightly (`globalCompositeOperation = 'destination-in'`, `fillStyle = 'rgba(0,0,0,0.92)'`), advance each particle along bilinearly interpolated `(u, v)`, stroke crisp thin `rgba(255,255,255,0.68)` segments (`1.1px` wide), and respawn particles randomly after `45–90` frames or when leaving bounds. Clear & redraw immediately on map `movestart`/`zoomend`. Pause under `prefers-reduced-motion: reduce` (render heatmap + crisp static directional arrows instead) or when tab is hidden / preview card is scrolled off-screen!

### 8.4 Fullscreen Map Chrome (`src/pages/MapModal.tsx`)
- Top-left: `Done` `.liquid-glass-pill` + compact legend pill below it (color gradient bar + `Light / Heavy` or `0 / 50+ km/h` + subtle `"Past 2h radar"` / `"Live wind"` label).
- Top-right: vertical `.liquid-glass-pill` stack: `LocateFixed` (re-center), `List` (jump to saved city popover), `Layers` (switch `Precipitation` / `Wind` + basemap if Google Maps key configured).
- Saved-city temperature marker pills floating at each saved city's `(lat, lon)` (tapping zooms/inspects).
- Bottom: `.liquid-glass-pill` Play/Pause + timestamp + range scrubber (for Precipitation past 2h, or Wind +24h when fetched).

---

## 9. Tech Stack, Repository Blueprint & Build Config

### 9.1 `package.json` (Matching `../Commuter` & `../Life`)
```json
{
  "name": "weather-pwa",
  "private": true,
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "firebase": "^13.4.0",
    "leaflet": "^1.9.4",
    "lucide-react": "^1.78.0",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.3.5",
    "@types/leaflet": "^1.9.23",
    "@types/react": "^19.3.0",
    "@types/react-dom": "^19.3.0",
    "@vitejs/plugin-react": "^6.3.0",
    "tailwindcss": "^4.3.5",
    "typescript": "^7.0.2",
    "vite": "^8.3.8",
    "vite-plugin-pwa": "^2.0.0",
    "vitest": "^4.1.12"
  }
}
```
*(If `npm install` hits peer-dependency mismatch with a newer patch release, align exact minor versions with `../Commuter/package.json` or latest compatible React 19 / Vite 8 / Tailwind 4 releases.)*

### 9.2 Repository Structure
```text
Weather/
├── Photos-1-001 (6)/                # Original 8 reference screenshots (DO NOT delete or alter)
├── SPEC.md                          # This canonical specification
├── AGENTS.md                        # Post-build agent handoff guide (mirror Commuter/AGENTS.md)
├── CLAUDE.md                        # 1-line pointer to AGENTS.md
├── README.md                        # Concise project overview, setup & deploy instructions
├── .env.example                     # Empty VITE_FIREBASE_* template + VITE_ALLOWED_EMAILS
├── .env.local                       # Local Firebase Web App config (GITIGNORED!)
├── .firebaserc                      # Pinned default project: weather-app-bakyelli
├── .gitignore                       # node_modules, dist, dist-verify, .env.local, .firebase, etc.
├── firebase.json                    # Hosting (dist + SPA rewrite + no-cache sw/manifest) + Firestore
├── firestore.rules                  # Strict default-deny + allowlist + schema validation
├── firestore.indexes.json           # { "indexes": [], "fieldOverrides": [] }
├── index.html                       # black-translucent status bar, theme-color sync, iPadOS class
├── package.json
├── tsconfig.json
├── tsconfig.app.json
├── tsconfig.node.json
├── vite.config.ts                   # React, Tailwind v4, VitePWA, __APP_BUILD_TIME__, codeSplitting
├── public/
│   ├── icon.svg                     # Master artwork: blue sky tile + glowing sun + soft white cloud (80% safe zone)
│   ├── icon-192.png                 # Rendered from icon.svg
│   ├── icon-512.png                 # Rendered from icon.svg (any + maskable)
│   ├── apple-touch-icon.png         # 180×180 opaque (no transparency)
│   └── favicon-32.png               # 32×32
├── src/
│   ├── main.tsx
│   ├── App.tsx                      # Auth gating, Firestore sync, view/sheet state, split-view layout
│   ├── index.css                    # Tailwind v4, Liquid Glass classes, safe-area & scroll lock rules
│   ├── types.ts                     # Shared app & Firestore types
│   ├── vite-env.d.ts                # __APP_BUILD_TIME__ declaration + vite-plugin-pwa/client
│   ├── lib/
│   │   └── firebase.ts              # Firebase init, persistentLocalCache, local-preview fallback
│   ├── contexts/
│   │   └── AuthContext.tsx          # Google Sign-In popup + redirect fallback, allowlist check
│   ├── services/
│   │   ├── storage.ts               # Firestore CRUD (locations, settings, secrets) + localStorage fallback
│   │   ├── geocoding.ts             # Open-Meteo forward search + BigDataCloud reverse geocode
│   │   ├── alerts.ts                # NWS direct alerts + Phase 2 /api/alerts hook
│   │   ├── airQuality.ts            # Open-Meteo AQI fetcher
│   │   ├── cache.ts                 # LRU localStorage forecast cache (10m fresh / 24h SWR) + dedupe
│   │   └── weather/
│   │       ├── types.ts             # NormalizedForecast, WeatherProvider, ProviderMeta, catalog
│   │       ├── index.ts             # Provider registry & dispatcher
│   │       ├── openMeteo.ts         # All 8 Open-Meteo models/blends + UV supplement + batching
│   │       ├── openMeteo.test.ts
│   │       ├── googleWeather.ts     # Optional BYOK adapter
│   │       ├── owmOneCall.ts        # Optional BYOK adapter
│   │       ├── pirateWeather.ts     # Optional BYOK adapter
│   │       ├── tomorrowIo.ts        # Optional BYOK adapter
│   │       └── weatherApi.ts        # Optional BYOK adapter
│   ├── hooks/
│   │   ├── useForecasts.ts          # Orchestrates SWR cache, batch summary + full fetch, 30s clock tick
│   │   ├── useUserLocation.ts       # Foreground geolocation + reverse geocoding (from Commuter)
│   │   ├── usePullToRefresh.ts      # In-app pull-to-refresh on scroll container (from Commuter)
│   │   ├── usePwaUpdate.ts          # Service worker controllerchange watcher (from Commuter)
│   │   └── useMediaQuery.ts         # `min-[720px]` and `min-[1024px]` responsive checks
│   ├── utils/
│   │   ├── units.ts                 # Unit conversions, Beaufort, nearest-5%, mm/in formatting
│   │   ├── time.ts                  # IANA timezone parts, 24h/12h formatting, relative "Updated Xm ago"
│   │   ├── wmo.ts                   # WMO 0–99 code -> label, iconId, skyCondition, precipType
│   │   ├── sunMoon.ts               # dawn/day/dusk/night, sunrise/sunset splice, lunar phase 0..1
│   │   ├── skyTheme.ts              # Dynamic gradient stops, card tint, theme-color, ambient flags
│   │   ├── forecastCharts.ts        # Temp bar slice, 12-bar precip buckets, wind sparkline scaling/paths
│   │   ├── stitch.ts                # Multi-model fallback stitching + fallbackNote generation
│   │   ├── backNavigation.ts        # LIFO window.history controller (from Commuter)
│   │   └── *.test.ts                # Vitest unit tests for every pure utility above
│   ├── pages/
│   │   ├── LoginScreen.tsx          # Atmospheric dark-sky Google Sign-In & access-denied screen
│   │   ├── DetailPage.tsx           # Horizontal city pager + collapsing hero + forecast cards + toolbar
│   │   ├── ListPage.tsx             # Slate-canvas city cards, edit mode, search pill, overflow menu
│   │   └── MapModal.tsx             # Fullscreen lazy-loaded interactive weather map
│   └── components/
│       ├── icons/WeatherIcons.tsx   # Custom SF-Symbol-style multicolor SVG weather & switcher icons
│       ├── sky/SkyBackground.tsx    # Fixed animated sky canvas (clouds, moon, stars, flare, rain/snow)
│       ├── sky/CityCardSky.tsx      # Lightweight static/CSS mini-sky for City List cards
│       ├── HourlyCard.tsx           # Sticky collapsing header, 3-segment switcher, 3 hourly modes
│       ├── ModeSwitcher.tsx         # 148×38 Liquid Glass sliding 3-segment pill
│       ├── DailyCard.tsx            # 10-day rows synced across Conditions / Precipitation / Wind
│       ├── TempRangeBar.tsx         # Global absolute-color capsule bar + Today dot
│       ├── PrecipDayBars.tsx        # 12 two-hour capsules with daylight shading + Today outline
│       ├── WindSparkline.tsx        # 24h SVG sparkline with night/day bands + gust band + Today dot
│       ├── MapPreviewCard.tsx       # IntersectionObserver-gated PRECIPITATION / WIND MAP preview
│       ├── BentoGrid.tsx            # Below-map UV, Sunrise, Feels Like, Humidity, Vis, Pressure, Wind, AQI
│       ├── BottomToolbar.tsx        # Map circle, overflowing page-dot pill, List circle
│       ├── WarningBanner.tsx        # Conditional alert card on Detail view
│       ├── CityCard.tsx             # List card with live sky, warning row, swipe-to-delete, edit controls
│       ├── SearchOverlay.tsx        # Top-pinned search bar, Open-Meteo geocoding results, voice button
│       ├── CityPreviewSheet.tsx     # Full-screen Cancel/Add preview for a search result
│       ├── ListMenu.tsx             # 252px Liquid Glass "..." popover menu (IMG_0092)
│       ├── Sheet.tsx                # Shared frosted bottom sheet / centered tablet dialog
│       ├── DayDetailSheet.tsx       # Touch-scrubbable 24h chart across 10 days & all metrics
│       ├── UnitsSheet.tsx           # All 6 unit pickers
│       ├── DataSourceSheet.tsx      # Global/per-city provider selector + inline BYOK key setup
│       ├── CompareSourcesSheet.tsx  # Side-by-side ECMWF / ICON / GFS 5-day comparison table
│       ├── NotificationsSheet.tsx   # Phase 1 info / Phase 2 Web Push toggles
│       ├── ReportIssueSheet.tsx     # Diagnostics copy, feedback tags, App Updates, Account/Sign out
│       ├── WarningSheet.tsx         # Full alert details modal
│       ├── Toast.tsx                # Floating undo/status toast (from Commuter)
│       └── map/
│           ├── WeatherMap.tsx       # Leaflet map + Carto/Google basemap + RainViewer + city temp pins
│           └── WindCanvasLayer.ts   # Bilinear Open-Meteo wind grid heatmap + particle streamlines
└── functions/                       # OPTIONAL Phase 2 only (Blaze plan, Node 22, europe-west1)
    ├── package.json
    ├── tsconfig.json
    └── src/                         # index.ts, weatherProxy.ts, alerts.ts, push.ts
```

### 9.3 Key Config Files

#### `vite.config.ts`
```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  define: {
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'favicon-32.png', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Weather',
        short_name: 'Weather',
        description: 'Fast personal weather forecasts with live radar, wind maps, and selectable weather models.',
        theme_color: '#48505B',
        background_color: '#192943',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'firebase-auth', test: /node_modules\/(@firebase\/auth|firebase\/auth)/ },
            { name: 'firebase-firestore', test: /node_modules\/(@firebase\/firestore|firebase\/firestore)/ },
            { name: 'firebase-core', test: /node_modules\/(@firebase|firebase)/ },
            { name: 'react-vendor', test: /node_modules\/(react|react-dom|scheduler)/ },
          ],
        },
      },
    },
  },
});
```

#### `firebase.json` (Phase 1 — Spark plan)
```json
{
  "hosting": {
    "public": "dist",
    "ignore": ["firebase.json", "**/.*", "**/node_modules/**"],
    "headers": [
      {
        "source": "/sw.js",
        "headers": [{ "key": "Cache-Control", "value": "no-cache" }]
      },
      {
        "source": "/manifest.webmanifest",
        "headers": [{ "key": "Cache-Control", "value": "no-cache" }]
      }
    ],
    "rewrites": [
      { "source": "**", "destination": "/index.html" }
    ]
  },
  "firestore": {
    "database": "(default)",
    "location": "eur3",
    "rules": "firestore.rules",
    "indexes": "firestore.indexes.json"
  }
}
```
*(In Phase 2, add `/api/weather/**`, `/api/alerts/**`, and `/api/push/**` function rewrites in `europe-west1` **above** the `** → /index.html` fallback, plus `no-cache` on `/push-sw.js` and `importScripts: ['/push-sw.js']` in `vite.config.ts`, mirroring `../Life/firebase.json`.)*

#### `index.html`
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover, maximum-scale=1.0, user-scalable=no" />
    <meta name="theme-color" content="#48505B" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="Weather" />
    <meta name="mobile-web-app-capable" content="yes" />
    <link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <title>Weather</title>
    <script>
      (function () {
        try {
          var root = document.documentElement;
          root.style.colorScheme = 'dark';
          var lastBg = localStorage.getItem('weather_last_theme_color_v1');
          if (lastBg && /^#[0-9a-fA-F]{6}$/.test(lastBg)) {
            root.style.backgroundColor = lastBg;
            var meta = document.querySelector('meta[name="theme-color"]');
            if (meta) meta.setAttribute('content', lastBg);
          }
          var isStandalone =
            window.navigator.standalone === true ||
            (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
          var isIPad =
            /iPad/i.test(navigator.userAgent) ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
          if (isStandalone && isIPad) root.classList.add('ipados-standalone');
        } catch (e) {}
      })();
    </script>
  </head>
  <body class="bg-[#48505B] text-white antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```
*(Copy `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, and `firestore.indexes.json` directly from `../Commuter/`.)*

---

## 10. Firebase Architecture, Auth, Firestore & Security Rules

### 10.1 Project Naming & Conventions
- **Firebase Project ID:** `weather-app-bakyelli`
- **Live Hosting URL:** `https://weather-app-bakyelli.web.app`
- **Firestore Region:** `eur3` (Europe multi-region, Standard edition — matches `Commuter` & `Life`)
- **Cloud Functions Region (Phase 2 only):** `europe-west1` (Node 22, matches `Life`)
- **GitHub Repo (optional):** `https://github.com/bakyelli/WeatherApp` (private; `git@github.com:bakyelli/WeatherApp.git`)
- **Plan:** **Spark (free)** for all of Phase 1! Only upgrade to **Blaze** if deploying Phase 2 Cloud Functions v2.

### 10.2 Authentication & Local Preview Mode
Mirror `../Commuter/src/lib/firebase.ts` and `../Commuter/src/contexts/AuthContext.tsx` verbatim:
- Google Sign-In (`signInWithPopup` with automatic fallback to `signInWithRedirect` on `auth/popup-blocked` or `auth/operation-not-supported-in-this-environment`, plus `getRedirectResult` on mount).
- Client-side `VITE_ALLOWED_EMAILS` check shows a clean `"Access restricted"` state with `Sign out` for non-allowlisted accounts; authoritative enforcement happens inside `firestore.rules`.
- Initialize Firestore with `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` (fallback to `getFirestore(app)` in restricted contexts).
- **Local preview mode:** When `VITE_FIREBASE_API_KEY` is empty, `isCloudMode` is `false`, `uid = 'local-preview'`, and `storage.ts` transparently reads/writes `localStorage` (`weather_locations_v1`, `weather_settings_v1`, `weather_secrets_v1`). This lets developers/LLMs run `VITE_FIREBASE_API_KEY="" npx vite build --outDir dist-verify` to inspect the full UI in a browser without Google OAuth.

### 10.3 Firestore Collections & Security Rules Contract
> **Implementation Note:** When creating `firestore.rules`, if you are using Antigravity with the `firestore-rules-author` subagent available, **delegate authoring `firestore.rules` to `firestore-rules-author`** using this contract.

- **Global default deny:** `match /{document=**} { allow read, write: if false; }` (no fallback wildcards).
- **Helpers:**
  - `isAllowedUser()`: `request.auth != null`, `email_verified == true`, `email.lower() in ['bakyelli@gmail.com']` *(sync with `VITE_ALLOWED_EMAILS` in `.env.local`; optionally include a second household email matching `../Commuter/firestore.rules`)*.
  - `isAdmin()`: `email_verified == true && email.lower() == 'bakyelli@gmail.com'`.
  - `isAllowedOwner(uid)`: `isAllowedUser() && request.auth.uid == uid`.
- **Collections:**
  1. **`/appConfig/{docId}`** (`docId == 'secrets'` only):
     - `allow get: if isAllowedUser();` (`allow list: if false;`)
     - `allow create, update: if isAdmin() && isValidSecrets(request.resource.data);`
     - `allow delete: if isAdmin();`
     - Allowed keys (`hasOnly`): `googleMapsApiKey`, `googleWeatherApiKey`, `openWeatherApiKey`, `pirateWeatherApiKey`, `tomorrowApiKey`, `weatherApiKey`, `mapTilerApiKey` (each optional `string`, `0..250` chars), `updatedAt` (required `number > 0`).
  2. **`/users/{uid}/profile/{docId}`** (`docId == 'settings'` only):
     - `allow get: if isAllowedOwner(uid);` (`allow list: if false;`)
     - `allow create, update: if isAllowedOwner(uid) && isValidSettings(request.resource.data);`
     - `allow delete: if isAllowedOwner(uid);`
     - `hasOnly` + `hasAll` exact **8** keys matching `UserSettings`: `units`, `defaultProvider`, `useMyLocation`, `defaultForecastMode`, `lastActiveLocationId`, `notificationsEnabled`, `dailySummaryTime`, `updatedAt`. Validate `units` map (`hasOnly` + `hasAll` exact **6** keys: `temperature` in `['C','F']`, `wind` in `['kmh','mph','ms','kt','bft']`, `precipitation` in `['mm','in']`, `pressure` in `['hPa','mbar','inHg','mmHg']`, `distance` in `['km','mi']`, `timeFormat` in `['24h','12h','auto']`), `defaultProvider` in allowed provider ID list, `defaultForecastMode` in `['conditions','precipitation','wind']`, booleans (`useMyLocation`, `notificationsEnabled`), `dailySummaryTime` regex `^([01][0-9]|2[0-3]):[0-5][0-9]$`, `lastActiveLocationId` `0..100` chars, `updatedAt > 0`.
  3. **`/users/{uid}/private/{docId}`** (`docId == 'secrets'` only):
     - `allow get: if isAllowedOwner(uid);` (`allow list: if false;`)
     - `allow create, update: if isAllowedOwner(uid) && isValidSecrets(request.resource.data);`
     - `allow delete: if isAllowedOwner(uid);`
  4. **`/users/{uid}/locations/{locationId}`**:
     - `allow read: if isAllowedOwner(uid);`
     - `allow create: if isAllowedOwner(uid) && isValidLocation(request.resource.data) && locationId.size() >= 1 && locationId.size() <= 80;`
     - `allow update: if isAllowedOwner(uid) && isValidLocation(request.resource.data) && request.resource.data.createdAt == resource.data.createdAt;` (`createdAt` immutable!)
     - `allow delete: if isAllowedOwner(uid);`
     - Validate exact **15** keys (`hasOnly` + `hasAll`): `id` (`1..80`, must equal `locationId`), `name` (`1..120`), `admin1` (`0..120`), `country` (`0..120`), `countryCode` (`0..4`), `lat` (`-90..90`), `lon` (`-180..180`), `timezone` (`1..80`), `featureCode` (`0..20`), `order` (int `0..100`), `providerOverride` (`null` or valid provider enum), `notifyAlerts` (bool), `notifyRain` (bool), `createdAt` (`> 0`), `updatedAt` (`> 0`).
  5. **Phase 2 server-only root collections (default-denied to all clients):** `push_subscriptions`, `weather_cache`, `alert_dispatches`.

### 10.4 `.env.example` & `.gitignore`
```ini
# Copy to .env.local (never commit .env.local!)
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=

# Comma-separated lowercase emails for client-side UX feedback.
# Authoritative gate is firestore.rules -> isAllowedUser().
VITE_ALLOWED_EMAILS=bakyelli@gmail.com
```
Ensure `.gitignore` ignores: `node_modules`, `dist`, `dist-verify`, `dist-ssr`, `*.local`, `.firebase`, `firebase-debug.log*`, `.DS_Store`, `*.tsbuildinfo`, `functions/lib`.

---

## 11. Testing, Verification & Visual QA Checklist

### 11.1 Required Vitest Unit Tests (`npm test`)
1. `units.test.ts`: `°C ↔ °F` rounding (incl. `-0°` → `0°`), all 5 wind units + Beaufort thresholds, `mm ↔ in`, `0.05 mm → 0 mm`, `0.7 mm → 1 mm`, `31.5 mm → 32 mm`, nearest-5% rounding, `pressure` & `distance` conversions.
2. `time.test.ts`: `getLocalParts` across positive/negative timezones (`Europe/Istanbul`, `America/Los_Angeles`, `Europe/Zurich`) without drifting to host timezone; `24h` vs `12h` formatting; relative `"Updated Xm ago"`.
3. `wmo.test.ts`: every WMO code `0..99` maps cleanly; `isDay` toggles `Sunny`/`Clear`; cloud cover distinguishes `Mostly Cloudy` vs `Cloudy`; unknown codes degrade gracefully.
4. `sunMoon.test.ts`: `dawn`/`day`/`dusk`/`night` window edges; sunrise/sunset splicing into hourly array (including none, sunrise only, sunset only, both across midnight); lunar phase against known full/new/first-quarter dates.
5. `forecastCharts.test.ts`: global absolute temp bar positions & clamping (`min === max`, `currentTemp > dayHigh`, `currentTemp < dayLow`); 12 two-hour precipitation bucket sums with `past_days=1` on `Today`, daylight vs night flag, current bucket index in foreign timezone; wind sparkline shared 10-day `scaleMax`, `gust >= speed` clamping, `nowPct` split, non-linear piecewise precipitation bar heights.
6. `stitch.test.ts`: `icon_seamless` (7.5d) + `ecmwf_ifs` (10d); `meteoswiss` (5d) + `ecmwf_ifs` (10d) and out-of-domain all-null fallback; `hybrid_tr_eu` 0–48h seam; `ecmwf_ifs` null UV supplemented from `best_match`.
7. `openMeteo.test.ts`: single-object vs batched-array response normalization; API error payload handling; `null` safety on optional fields.
8. `skyTheme.test.ts`: every `(skyCondition, timeOfDay)` produces valid hex `themeColor`, 3 gradient stops, and `--card-tint`.
9. `backNavigation.test.ts` & `usePullToRefresh.test.ts`: copied/adapted from `../Commuter`.

### 11.2 Visual & Functional QA Checklist (Before Final Deploy)
Build local preview (`VITE_FIREBASE_API_KEY="" npx vite build --outDir dist-verify && npx vite preview --outDir dist-verify --port 4173`) and visually compare against `./Photos-1-001 (6)/` at **`428×926`**, **`412×915`**, **`360×800`**, **`744×1133`** (iPad mini portrait), and **`1133×744`** (iPad mini landscape):
- [ ] **City List (`IMG_0087`):** Slate `#48505B` canvas, `124px` cards with live individual skies, `My Location` + live local times across timezones, warning triangle + headline rendered cleanly on alert cities, floating bottom glass search pill, zero horizontal overflow.
- [ ] **Overflow Menu (`IMG_0092`):** `252px` wide, `32px` radius Liquid Glass popover anchored top-right, all 4 groups separated by hairlines, instant `°C ↔ °F` switch with checkmark, `Data Source` row opens sheet.
- [ ] **Detail Conditions (`IMG_0088`, `IMG_0089`):** Optically centered `6°` with overhanging `°`, yellow sun on active `cloud.sun.fill` switcher icon, `Sunset`/`Sunrise` spliced cleanly, `62px` daily rows, global absolute temp bar colors, `Today` white dot with dark ring, collapsed header `6° | Cloudy` with soft fade mask.
- [ ] **Detail Precipitation (`IMG_0090`):** Active cyan droplet, `44×72px` tracks with 2 internal dashed lines + continuous dotted baseline, `50px` daily rows, 12 two-hour capsules with bright day / dark night shading & crisp white outline on `Today`'s current bucket, trace rain slivers, droplet omitted on `0%`, `Today`'s past hours populated.
- [ ] **Detail Wind (`IMG_0091`, `IMG_0093`, `IMG_0094`):** Full-height vertical dashed dividers, `Sunrise`/`Sunset` pill cleanly masking the wind line, dashed past line + white/black `Now` dot + solid future line + translucent gust band + color ramp (cyan → green → yellow-green), `50px` daily rows with night/day band sparklines & `min - max unit`.
- [ ] **Sticky Hourly Header (`IMG_0094`):** Scrolling past Hourly card pins `🕒 HOURLY FORECAST` on the left while keeping the 3-segment switcher pill stationary on the right and clipping rows underneath.
- [ ] **Maps (`IMG_0089`, `IMG_0094`):** Embedded card switches between `PRECIPITATION` (RainViewer radar) and `WIND MAP` (animated streamlines + heatmap + readable labels above wind), lazy-loads only when scrolled into view, opens fullscreen interactive map with timeline scrubber & city temperature pills.
- [ ] **Data Source Switching:** Switching between `ECMWF IFS`, `Hybrid: ICON-EU + ECMWF`, `DWD ICON`, `MeteoSwiss` (on Herrliberg), and `GFS` updates data cleanly, shows `fallbackNote` where stitched, and `Compare Models` renders side-by-side values.
- [ ] **Gestures & Chrome:** Scrolling `.hourly-strip` horizontally does NOT accidentally swipe to the next city; pull-to-refresh refreshes in-app without reloading; Android Back steps smoothly through menu → map → sheet → search → list → detail → exit; `dist-verify/` is deleted after testing.

---

## 12. Phased Implementation Roadmap

*(**Release Phase 1 — Spark Plan, free** covers Milestones 1–8, including Phase 1b BYOK adapters and the below-map bento grid. **Release Phase 2 — Optional Blaze Plan** covers Milestone 9.)*

- **Milestone 1 — Scaffold & Firebase Core:** Init Vite 8 + React 19 + TS + Tailwind v4 + `vite-plugin-pwa` + Vitest, `index.html`, `src/index.css` (Liquid Glass & scroll/safe-area guardrails), `src/lib/firebase.ts`, `AuthContext.tsx`, `LoginScreen.tsx`, `storage.ts` (Firestore + `localStorage` fallback), `firestore.rules` (delegated to `firestore-rules-author` if available), `firebase.json`, `.firebaserc`, `.env.example`, and app icons (`icon.svg` + PNGs).
- **Milestone 2 — Data Layer & Pure Utils:** Implement `types.ts`, `units.ts`, `time.ts`, `wmo.ts`, `sunMoon.ts`, `skyTheme.ts`, `forecastCharts.ts`, `stitch.ts`, `cache.ts`, `openMeteo.ts` (all 8 models + UV supplement + batching + multi-model suffix helper), `geocoding.ts`, `alerts.ts`, `airQuality.ts`, `useForecasts.ts`, and `useUserLocation.ts`.
- **Milestone 3 — Icons & Dynamic Sky Engine:** Build `WeatherIcons.tsx` (custom SF-style multicolor SVGs) and `SkyBackground.tsx` (FBM drifting clouds, photorealistic real-phase moon, sun flare, twinkling stars, rain/snow/thunder canvas) + lightweight `CityCardSky.tsx`.
- **Milestone 4 — City Detail View:** Build `DetailPage.tsx` (windowed horizontal snap pager, rAF `--sy` collapsing hero as sibling overlay above masked scroll pane), `WarningBanner.tsx`, `ModeSwitcher.tsx`, `HourlyCard.tsx` (sticky collapsing header + all 3 modes), `DailyCard.tsx` (`TempRangeBar`, `PrecipDayBars`, `WindSparkline` synced across all 3 modes), `BentoGrid.tsx`, attribution footer, and `BottomToolbar.tsx` (with overflowing page indicator).
- **Milestone 5 — City List, Search & Overflow Menu:** Build `ListPage.tsx`, `CityCard.tsx` (live mini-sky, warning row, swipe-to-delete, edit-mode drag reorder), `SearchOverlay.tsx` (top-pinned active search, voice input, Open-Meteo geocoding), `CityPreviewSheet.tsx` (`Cancel`/`Add`), `ListMenu.tsx` (`IMG_0092` popover), and `Toast.tsx`.
- **Milestone 6 — Interactive Maps:** Build lazy-loaded `WeatherMap.tsx` (Leaflet + Carto basemaps + optional Google Maps + RainViewer past-2h radar + city temp pills), `WindCanvasLayer.ts` (Open-Meteo snapped grid heatmap + particle streamlines), `MapPreviewCard.tsx`, and `MapModal.tsx`.
- **Milestone 7 — Modal Sheets, BYOK Providers & Tablet Polish:** Build `Sheet.tsx`, `DayDetailSheet.tsx`, `UnitsSheet.tsx`, `DataSourceSheet.tsx`, `CompareSourcesSheet.tsx`, `NotificationsSheet.tsx`, `ReportIssueSheet.tsx`, `WarningSheet.tsx`; wire optional BYOK adapters (`googleWeather.ts`, `owmOneCall.ts`, `pirateWeather.ts`, `tomorrowIo.ts`, `weatherApi.ts`); polish `min-[720px]:` (2-col list) & `min-[1024px]:` (persistent split-view sidebar), `backNavigation.ts`, `usePullToRefresh.ts`, and `usePwaUpdate.ts`.
- **Milestone 8 — Verify, Document & Deploy:** Write all Vitest unit tests, run `npm test && npm run build`, visually verify `dist-verify` against `IMG_0087`–`IMG_0094`, delete `dist-verify/`, create `AGENTS.md`, `CLAUDE.md`, and `README.md`, and deploy to Firebase (`firestore:rules,firestore:indexes` + `hosting`).
- **Milestone 9 — Optional Release Phase 2 (Blaze Plan — Cloud Functions v2, `europe-west1`):** Add `functions/` mirroring `../Life/functions/` with:
  - `/api/weather/**` authenticated proxy (with allowlist verification + 15–60 min Firestore/memory cache) for `mgm_turkey` (`servis.mgm.gov.tr`), `met_norway` (custom `User-Agent`), and optional `apple_weatherkit` (ES256 JWT).
  - `/api/alerts/**` proxy for MGM official Turkey warnings & MeteoAlarm CAP/EDR European alerts.
  - `/api/push/**` + scheduled `pushAlertScheduler` (`*/15 * * * *`) + `public/push-sw.js` (VAPID keys in Firebase Secret Manager) for severe weather & morning summary push notifications.

---

## 13. Step-by-Step Firebase Setup & Deployment Guide

Follow these exact steps (matching `../Commuter` and `../Life`) from `/Volumes/bakyelli/Documents/Code/Weather`:

### 13.1 One-Time Firebase Project Provisioning
1. **Verify Firebase CLI login** (if running locally on macOS):
   ```bash
   npx -y firebase-tools@latest login:list
   # If not logged in:
   npx -y firebase-tools@latest login
   ```
   *(If running headless with `FIREBASE_TOKEN` / `GOOGLE_APPLICATION_CREDENTIALS`, pass `--non-interactive` instead.)*
2. **Create the project** (or create via [Firebase Console](https://console.firebase.google.com/) on the free **Spark** plan):
   ```bash
   npx -y firebase-tools@latest projects:create weather-app-bakyelli --display-name "Weather"
   npx -y firebase-tools@latest use weather-app-bakyelli
   ```
3. **Create Cloud Firestore database** in `eur3` (Europe multi-region, Standard edition, Production mode — our `firestore.rules` will lock it down):
   ```bash
   npx -y firebase-tools@latest firestore:databases:create "(default)" --project weather-app-bakyelli --location eur3
   ```
4. **Enable Google Sign-In** (Firebase Console → **Authentication** → **Get started** → **Sign-in method** → enable **Google**, set support email `bakyelli@gmail.com`, Save). Verify **Authentication → Settings → Authorized domains** includes `weather-app-bakyelli.web.app`, `weather-app-bakyelli.firebaseapp.com`, and `localhost`.
5. **Register the Web App & copy config to `.env.local`:**
   ```bash
   npx -y firebase-tools@latest apps:create WEB "Weather Web" --project weather-app-bakyelli
   npx -y firebase-tools@latest apps:sdkconfig WEB --project weather-app-bakyelli
   ```
   Copy `.env.example` to `.env.local` and fill in the 6 `VITE_FIREBASE_*` fields plus `VITE_ALLOWED_EMAILS=bakyelli@gmail.com`. *(Never commit `.env.local`!)*

### 13.2 Build, Test & Deploy
```bash
# 1. Install dependencies
npm install

# 2. Run unit tests
npm test

# 3. Typecheck and build production PWA (outputs to dist/)
npm run build

# 4. Deploy Firestore rules & indexes first
npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes --project weather-app-bakyelli

# 5. Deploy Firebase Hosting
npx -y firebase-tools@latest deploy --only hosting --project weather-app-bakyelli
```
Open **`https://weather-app-bakyelli.web.app`**, sign in with Google, and verify!

### 13.3 Installing on Your Devices
- **Samsung Galaxy S26 Ultra (Android Chrome):** Open `https://weather-app-bakyelli.web.app` → Chrome menu `⋮` → **Add to Home screen** → **Install** (installs as a signed WebAPK; no sideloading).
- **iPhone (iOS Safari):** Open URL → Share icon → **Add to Home Screen** → **Add** (required for fullscreen edge-to-edge sky & Phase 2 Web Push).
- **iPad mini (iPadOS Safari):** Open URL → Share icon → **Add to Home Screen** → **Add** (verify both portrait `744×1133` and landscape `1133×744` split-view).

### 13.4 Adding Another Authorized User (e.g., matching `Commuter`)
Keep these places in sync (all lowercase):
1. `firestore.rules` → `allowedEmails` inside `isAllowedUser()`.
2. `.env.local` → `VITE_ALLOWED_EMAILS` (comma-separated).
3. *(Phase 2 only)* `functions/src/index.ts` → `ALLOWED_EMAILS` `Set`.
Then rebuild and redeploy `firestore:rules`, `hosting` (and `functions` if used).

### 13.5 Optional: Adding Third-Party API Keys Safely
Open **Weather → `...` → Data Source**, tap a BYOK provider (e.g., **Google Weather API** or **OpenWeatherMap**), paste your key, tap **Test**, and **Save** (stored in Firestore `/appConfig/secrets` for your allowlisted account, never in the JS bundle).
- **Key & billing safety tips:** Always set a hard daily/monthly quota cap inside the provider's console (e.g., Google Cloud Console → *Google Maps Platform → Quotas* ≤ free tier; OWM → *Billing plans → Calls per day = 1,000*) so you can never be unexpectedly charged. For browser-called Google keys (Maps JS & Weather API), also restrict the key by **HTTP referrer** (`https://weather-app-bakyelli.web.app/*`, `https://weather-app-bakyelli.firebaseapp.com/*`, and `http://localhost:*/*`) and restrict APIs to only the enabled API(s).

---

## 14. Appendix: Starter Prompt & Default Decisions

### 14.1 Copy-Paste Prompt to Build This App
> Read `SPEC.md` in this workspace thoroughly, and inspect all 8 reference screenshots inside `./Photos-1-001 (6)/` (`IMG_0087.PNG` through `IMG_0094.PNG`). Also inspect `../Commuter` (and `../Life` for reference) so our Firebase, Auth, PWA, `backNavigation.ts`, `usePwaUpdate.ts`, `usePullToRefresh.ts`, `useUserLocation.ts`, and `AGENTS.md` conventions match seamlessly (do **not** copy any real API keys or `.env.local` values).
>
> Build **Milestones 1 through 8** (all of Release Phase 1, including Phase 1b BYOK adapters and the below-map bento grid) of `SPEC.md` cleanly — leave optional Milestone 9 / Phase 2 Cloud Functions out unless I ask. Match the 8 screenshots faithfully — especially the Liquid Glass chrome, dynamic sky backgrounds with real moon phase, synced 3-mode Conditions / Precipitation / Wind hourly and 10-day forecast cards, collapsing hero and sticky `HOURLY FORECAST` headers, adaptive `PRECIPITATION` and animated `WIND MAP` previews + fullscreen map, City List with live mini-skies & floating search pill, and the `...` overflow menu with `Data Source` switching (defaulting to free keyless Open-Meteo `ecmwf_ifs` with UV supplemented from `best_match`).
>
> Write and pass all Vitest unit tests (`npm test`), run `npm run build`, visually verify the local preview (`VITE_FIREBASE_API_KEY=""`) across phone and iPad mini sizes (and delete `dist-verify/` afterward), write `AGENTS.md` / `CLAUDE.md` / `README.md`, and then guide me through (or execute) the Firebase setup & deployment steps in Section 13.

### 14.2 Default Decisions (Easy to Tweak Before Building)
| Topic | Default Chosen in This Spec | Easy Alternative |
| :--- | :--- | :--- |
| **Access model** | Private behind Google Sign-In allowlist (exact match to `Commuter` & `Life`) — syncs saved cities, units, & optional `/appConfig/secrets` API keys across devices. | Public read-only app using `localStorage`, with optional Google Sign-In button only to sync cities/keys. |
| **Allowed emails** | `bakyelli@gmail.com` (matches `Life`). | Add a second household email matching `Commuter/firestore.rules` (see Section 13.4). |
| **First-login city list** | Starts with `My Location` (if granted) + empty-state hint to search or 1-tap add a starter city (so it never forces unwanted cities). | Pre-seed `Herrliberg`, `Izmir`, `Istanbul`, `New York`, `Barcelona`, `Mountain View`, `San Francisco` (matching `IMG_0087`) on very first login. |
| **Default data source** | `Open-Meteo: ECMWF IFS (9 km)` (free, keyless, best verified 10-day Turkey match). | `Hybrid: ICON-EU + ECMWF` or `Open-Meteo: Best Match` (1 tap to switch anytime). |
| **Firebase plan** | **Spark (free)** for Phase 1 (Hosting + Auth + Firestore `eur3`, zero Functions). | **Blaze** immediately if you want MGM Turkey official warnings & background Web Push on day 1 (Phase 2). |
