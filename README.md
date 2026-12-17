# Weather — Apple-Weather-style PWA

A fast, private Progressive Web App that recreates the modern iOS Apple Weather experience — Liquid Glass chrome, full-bleed live sky scenes with real moon phases, and synced **Conditions / Precipitation / Wind** hourly and 10-day forecasts — for Android, iPhone and iPad.

**Live:** https://weather-app-bakyelli.web.app

## Key Features
- **City Detail:** Horizontal city pager, collapsing hero header with a soft 26 px card fade, dynamic sky (clouds, rain/snow, stars, sun glow, real-phase moon), Hourly card with a 3-mode switcher and spliced Sunrise/Sunset columns, 10-day card with absolute-color temperature bars, 2-hourly precipitation capsules and 24 h wind sparklines, plus a bento grid with Precipitation (24 h totals & outlook) and Moon (phase, illumination, rise/set, next full moon) tiles.
- **Day Detail:** Interactive hourly chart scrubbing across metrics, single-sentence daily summary, rolling 24 h precipitation totals, and a moon tile with rise/set times (plus polar-night/midnight-sun handling).
- **Maps:** Embedded radar / wind-map preview cards and a fullscreen interactive map with 3 layers — RainViewer radar (512 px tiles), animated Open-Meteo wind streamlines, and a shared-grid Temperature layer — plus tap-anywhere weather popovers and tappable saved-city temperature pills.
- **City List & Search:** Live mini-sky city cards with local times, imminent-rain hints, official alert headlines, swipe-to-delete, drag reorder, Open-Meteo city/airport search with diacritic-insensitive matching, recent searches and preview-before-add, and the Liquid Glass `...` menu.
- **Pluggable Data Sources:** Free & keyless Open-Meteo ECMWF IFS 9 km by default, 8 built-in models/blends with stitched fallbacks, per-city overrides (with a City Overrides overview and one-tap reset), side-by-side model comparison, and optional bring-your-own-key providers (keys stored only in Firestore).
- **Units:** °C/°F, 5 wind units incl. Beaufort, mm/in, 4 pressure units, km/mi, 24h/12h — all converted instantly at render time.
- **Private Cross-Device Sync:** Google Sign-In + Cloud Firestore with a verified-email allowlist and strict schema validation.
- **Device Ready:** Installable PWA, edge-to-edge sky behind the status bar, iPad split view (`≥1024px`), 2-column tablet list (`≥720px`), in-app pull-to-refresh, Android Back support, offline shell caching.

## Local Development

```bash
npm install
cp .env.example .env.local
# Fill in the Firebase Web App config in .env.local (or leave VITE_FIREBASE_API_KEY blank for local-only preview mode)
npm run dev
```

## Testing & Build

```bash
npm test
npm run build
```

## Firebase Deployment

```bash
npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes --project weather-app-bakyelli
npx -y firebase-tools@latest deploy --only hosting --project weather-app-bakyelli
```

## Documentation
- [AGENTS.md](./AGENTS.md) — architecture, device guardrails, Firestore schema and deploy commands.
- [SPEC.md](./SPEC.md) — complete product, visual and engineering specification.
