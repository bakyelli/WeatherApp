/**
 * Animated mini-sky for City List cards (spec §4.5, IMG_0087).
 * Pure CSS/SVG compositor-only animations (transform + opacity) — zero canvases, zero per-card
 * rAF loops — so 15+ cards scroll at 60/120 FPS. A single shared IntersectionObserver +
 * visibilitychange listener toggles `.wx-card-paused` directly on the DOM node (zero React
 * re-renders while scrolling) to pause offscreen or backgrounded cards, and
 * `prefers-reduced-motion: reduce` freezes every card into a clean static scene.
 */
import { memo, useEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { SkyTheme } from '../../types';
import {
  cloudPalette,
  hashString,
  maskStyle,
  sameSkyTheme,
  sampleSky,
  seededRandom,
  skyGradient,
  useCloudTextures,
} from './SkyBackground';

export interface CityCardSkyProps {
  theme: SkyTheme;
  /** Optional per-city seed (e.g. location.id) so neighbouring cards don't share identical clouds/stars/phases. */
  seed?: string;
}

/* ------------------------------------------------------------------ */
/* Shared CSS keyframes (injected once)                                */
/* ------------------------------------------------------------------ */

const STYLE_ID = 'wx-card-sky-styles';
const CARD_SKY_CSS = `
@keyframes wx-card-drift-560 { from { transform: translate3d(0,0,0); } to { transform: translate3d(-560px,0,0); } }
@keyframes wx-card-drift-620 { from { transform: translate3d(0,0,0); } to { transform: translate3d(-620px,0,0); } }
@keyframes wx-card-drift-620-r { from { transform: translate3d(-620px,0,0); } to { transform: translate3d(0,0,0); } }
@keyframes wx-card-fall-160 { from { transform: translate3d(0,-160px,0); } to { transform: translate3d(0,0,0); } }
@keyframes wx-card-fall-200 { from { transform: translate3d(0,-200px,0); } to { transform: translate3d(0,0,0); } }
@keyframes wx-card-fall-128 { from { transform: translate3d(0,-128px,0); } to { transform: translate3d(0,0,0); } }
@keyframes wx-card-fall-144 { from { transform: translate3d(0,-144px,0); } to { transform: translate3d(0,0,0); } }
@keyframes wx-card-sway-a { from { transform: translate3d(-10px,0,0); } to { transform: translate3d(10px,0,0); } }
@keyframes wx-card-sway-b { from { transform: translate3d(8px,0,0); } to { transform: translate3d(-8px,0,0); } }
@keyframes wx-card-twinkle { from { opacity: 0.35; } to { opacity: 1; } }
@keyframes wx-card-fog { from { transform: translate3d(-6%,0,0); } to { transform: translate3d(6%,0,0); } }
@keyframes wx-card-sun { from { opacity: 0.84; transform: scale(0.98); } to { opacity: 1; transform: scale(1.04); } }
@keyframes wx-card-lightning {
  0%, 84%, 100% { opacity: 0; }
  85.2% { opacity: 0.88; }
  86.2% { opacity: 0.14; }
  87.2% { opacity: 0.62; }
  89% { opacity: 0; }
}
.wx-card-paused .wx-card-anim { animation-play-state: paused !important; }
@media (prefers-reduced-motion: reduce) {
  .wx-card-anim { animation: none !important; }
  .wx-card-twinkle { opacity: 0.72 !important; }
  .wx-card-lightning { display: none !important; }
}
`;

export function ensureCardSkyStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = CARD_SKY_CSS;
  document.head.appendChild(el);
}

/* ------------------------------------------------------------------ */
/* Shared offscreen + background-tab pausing (zero React re-renders)   */
/* ------------------------------------------------------------------ */

const observedCards = new Map<Element, boolean>();
let sharedIO: IntersectionObserver | null = null;
let visBound = false;

function syncCardPaused(el: Element): void {
  const visible = observedCards.get(el) !== false;
  const hidden = typeof document !== 'undefined' && document.hidden;
  el.classList.toggle('wx-card-paused', !visible || hidden);
}

function onDocumentVisibilityChange(): void {
  observedCards.forEach((_, el) => syncCardPaused(el));
}

function observeCardVisibility(el: Element): () => void {
  observedCards.set(el, true);
  syncCardPaused(el);

  if (typeof document !== 'undefined' && !visBound) {
    document.addEventListener('visibilitychange', onDocumentVisibilityChange);
    visBound = true;
  }

  if (typeof IntersectionObserver !== 'undefined') {
    if (!sharedIO) {
      sharedIO = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!observedCards.has(entry.target)) continue;
            observedCards.set(entry.target, entry.isIntersecting);
            syncCardPaused(entry.target);
          }
        },
        { rootMargin: '48px 0px' },
      );
    }
    sharedIO.observe(el);
  }

  return () => {
    sharedIO?.unobserve(el);
    observedCards.delete(el);
    if (observedCards.size === 0) {
      if (visBound && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onDocumentVisibilityChange);
        visBound = false;
      }
      sharedIO?.disconnect();
      sharedIO = null;
    }
  };
}

/* ------------------------------------------------------------------ */
/* Seamless SVG precipitation & star tiles                             */
/* ------------------------------------------------------------------ */

function svgUrl(svg: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * Seamlessly tiling vertical rain streaks. Rendered inside an 8°-rotated container and
 * translated straight down by `h` so streaks move strictly along their own axis with zero
 * seam jump and 100% GPU compositing.
 */
export function rainTile(
  w: number,
  h: number,
  n: number,
  seed: number,
  alpha: number,
  minLen: number,
  maxLen: number,
  strokeWidth: number,
): string {
  const rnd = seededRandom(seed);
  let lines = '';
  for (let i = 0; i < n; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const len = minLen + rnd() * (maxLen - minLen);
    const a = (alpha * (0.55 + rnd() * 0.45)).toFixed(2);
    const xf = x.toFixed(1);
    const draw = (y0: number) =>
      `<line x1='${xf}' y1='${y0.toFixed(1)}' x2='${xf}' y2='${(y0 + len).toFixed(1)}' stroke='rgba(215,232,255,${a})'/>`;
    lines += draw(y);
    if (y + len + strokeWidth > h) lines += draw(y - h);
    if (y - strokeWidth < 0) lines += draw(y + h);
  }
  return svgUrl(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><g stroke-width='${strokeWidth}' stroke-linecap='round'>${lines}</g></svg>`,
  );
}

/**
 * Seamlessly tiling soft radial-gradient snowflakes. Wraps across all 4 edges so diffuse
 * flake halos never clip at tile boundaries.
 */
export function snowTile(
  w: number,
  h: number,
  n: number,
  seed: number,
  minR: number,
  maxR: number,
  alpha: number,
): string {
  const rnd = seededRandom(seed);
  let dots = '';
  for (let i = 0; i < n; i++) {
    const cx = rnd() * w;
    const cy = rnd() * h;
    const r = minR + rnd() * (maxR - minR);
    const a = (alpha * (0.55 + rnd() * 0.45)).toFixed(2);
    const xs = [cx];
    if (cx < r) xs.push(cx + w);
    else if (cx > w - r) xs.push(cx - w);
    const ys = [cy];
    if (cy < r) ys.push(cy + h);
    else if (cy > h - r) ys.push(cy - h);
    for (const x of xs) {
      for (const y of ys) {
        dots += `<circle cx='${x.toFixed(1)}' cy='${y.toFixed(1)}' r='${r.toFixed(2)}' fill='url(#f)' fill-opacity='${a}'/>`;
      }
    }
  }
  return svgUrl(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><defs><radialGradient id='f'><stop offset='0%' stop-color='#fff' stop-opacity='1'/><stop offset='50%' stop-color='#fff' stop-opacity='0.65'/><stop offset='100%' stop-color='#fff' stop-opacity='0'/></radialGradient></defs>${dots}</svg>`,
  );
}

export function starsSvg(seed: number, count: number): string {
  const rnd = seededRandom(seed);
  let c = '';
  for (let i = 0; i < count; i++) {
    const big = rnd() < 0.22;
    c += `<circle cx='${(rnd() * 100).toFixed(2)}%' cy='${(rnd() * 92).toFixed(2)}%' r='${big ? 0.95 : 0.6}' fill='#fff' fill-opacity='${(0.38 + rnd() * 0.54).toFixed(2)}'/>`;
  }
  return svgUrl(`<svg xmlns='http://www.w3.org/2000/svg' width='100%' height='100%'>${c}</svg>`);
}

// Pre-generated rain & snow tile pairs (foreground + background parallax) per intensity tier.
const RAIN_TILES: Record<'light' | 'moderate' | 'heavy', readonly [string, string]> = {
  light: [
    rainTile(120, 160, 16, 3, 0.34, 10, 20, 1.05),
    rainTile(152, 200, 14, 5, 0.22, 7, 14, 0.85),
  ],
  moderate: [
    rainTile(120, 160, 22, 11, 0.38, 11, 22, 1.1),
    rainTile(152, 200, 20, 13, 0.25, 8, 16, 0.9),
  ],
  heavy: [
    rainTile(120, 160, 32, 19, 0.44, 13, 25, 1.15),
    rainTile(152, 200, 28, 23, 0.28, 9, 18, 0.95),
  ],
};

const SNOW_TILES: Record<'light' | 'moderate' | 'heavy', readonly [string, string]> = {
  light: [
    snowTile(128, 128, 10, 31, 2.0, 3.4, 0.72),
    snowTile(160, 144, 12, 37, 1.3, 2.3, 0.48),
  ],
  moderate: [
    snowTile(128, 128, 15, 41, 2.2, 3.8, 0.82),
    snowTile(160, 144, 18, 43, 1.4, 2.5, 0.56),
  ],
  heavy: [
    snowTile(128, 128, 22, 47, 2.4, 4.2, 0.9),
    snowTile(160, 144, 26, 53, 1.6, 2.7, 0.64),
  ],
};

/* ------------------------------------------------------------------ */
/* Pure animation timing config (tested in cityCardSky.test.ts)        */
/* ------------------------------------------------------------------ */

export interface CardAnimConfig {
  tier: 'light' | 'moderate' | 'heavy';
  billowDurSec: number;
  wispDurSec: number;
  rainDurSec: readonly [number, number];
  snowFallDurSec: readonly [number, number];
  snowSwayDurSec: readonly [number, number];
  lightningDurSec: number;
  lightningXPercent: number;
  phaseFraction: number;
}

export function cardAnimConfig(theme: SkyTheme, seedHash: number): CardAnimConfig {
  const tier: 'light' | 'moderate' | 'heavy' = theme.storm ? 'heavy' : theme.intensity;
  const phaseFraction = (seedHash % 1000) / 1000;
  const billowDurSec = theme.storm ? 38 : theme.precip !== 'none' ? 52 : 68;
  const wispDurSec = theme.storm ? 24 : theme.precip !== 'none' ? 34 : 44;
  const rainDurSec: readonly [number, number] =
    tier === 'heavy' ? [0.24, 0.4] : tier === 'moderate' ? [0.33, 0.54] : [0.44, 0.72];
  const snowFallDurSec: readonly [number, number] =
    tier === 'heavy' ? [2.4, 3.7] : tier === 'moderate' ? [3.4, 5.2] : [4.6, 6.8];
  const snowSwayDurSec: readonly [number, number] = [4.2, 5.8];
  const lightningDurSec = 11.5 + ((seedHash >>> 4) % 45) / 10; // 11.5s .. 15.9s
  const lightningXPercent = 24 + ((seedHash >>> 12) % 52); // 24% .. 75%
  return {
    tier,
    billowDurSec,
    wispDurSec,
    rainDurSec,
    snowFallDurSec,
    snowSwayDurSec,
    lightningDurSec,
    lightningXPercent,
    phaseFraction,
  };
}

function negDelay(durSec: number, frac: number): string {
  return `${-(durSec * ((frac % 1 + 1) % 1)).toFixed(2)}s`;
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

const fill: CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' };

function CityCardSkyImpl({ theme, seed = '' }: CityCardSkyProps) {
  ensureCardSkyStyles();
  const rootRef = useRef<HTMLDivElement>(null);
  const tex = useCloudTextures();

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    return observeCardVisibility(el);
  }, []);

  const h = useMemo(() => hashString(seed || theme.key), [seed, theme.key]);
  const starLayers = useMemo(
    () => (theme.stars ? ([starsSvg(h, 17), starsSvg(h ^ 0x9e3779b9, 17)] as const) : null),
    [theme.stars, h],
  );
  const anim = useMemo(() => cardAnimConfig(theme, h), [theme, h]);

  const density = Math.max(0, Math.min(1, theme.cloudDensity));
  const ox = (h % 560) | 0;
  const oy = ((h >>> 10) % 260) | 0;
  const night = theme.timeOfDay === 'night';
  const pal = cloudPalette(theme);
  // Cards are short, so only a gentle fade (MTV/SF cards show clouds edge to edge).
  const fadeMask =
    theme.sky === 'partly_cloudy' || theme.sky === 'clear'
      ? 'linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.85) 55%, rgba(0,0,0,0.55) 100%)'
      : undefined;

  const isRain = theme.precip === 'rain' || theme.storm;
  const isSnow = !isRain && theme.precip === 'snow';
  const rainTiles = isRain ? RAIN_TILES[anim.tier] : null;
  const snowTiles = isSnow ? SNOW_TILES[anim.tier] : null;

  return (
    <div
      ref={rootRef}
      aria-hidden
      style={{
        ...fill,
        overflow: 'hidden',
        borderRadius: 'inherit',
        background: theme.top,
        contain: 'strict',
        isolation: 'isolate',
      }}
    >
      {/* Cards show the middle band of the sky; at night that keeps the post-sunset warm
          residual out of the card (IMG_0087 Izmir/Istanbul are flat indigo). */}
      <div
        style={{
          ...fill,
          background: night ? `linear-gradient(180deg, ${sampleSky(theme, 0.4)}, ${sampleSky(theme, 0.62)})` : skyGradient(theme),
        }}
      />

      {theme.timeOfDay === 'dawn' || theme.timeOfDay === 'dusk' ? (
        <div
          style={{
            ...fill,
            background:
              'radial-gradient(ellipse 120% 70% at 60% 120%, rgba(255,190,160,0.22) 0%, rgba(255,190,160,0) 70%)',
          }}
        />
      ) : null}

      {starLayers ? (
        <div style={{ ...fill, opacity: 1 - Math.min(0.7, density * 0.8) }}>
          <div
            className="wx-card-anim wx-card-twinkle"
            style={{
              ...fill,
              backgroundImage: starLayers[0],
              animation: `wx-card-twinkle 3.8s ease-in-out ${negDelay(3.8, anim.phaseFraction)} infinite alternate`,
            }}
          />
          <div
            className="wx-card-anim wx-card-twinkle"
            style={{
              ...fill,
              backgroundImage: starLayers[1],
              animation: `wx-card-twinkle 5.3s ease-in-out ${negDelay(5.3, anim.phaseFraction + 0.43)} infinite alternate`,
            }}
          />
        </div>
      ) : null}

      {theme.sunGlow ? (
        <>
          {/* Warm glow just above the top edge + lens flare (IMG_0087 New York). */}
          <div
            className="wx-card-anim"
            style={{
              ...fill,
              transformOrigin: '36% 0%',
              background:
                'radial-gradient(circle at 36% -6%, rgba(255,248,224,0.5) 0%, rgba(255,246,220,0.22) 16%, rgba(255,244,216,0.06) 34%, rgba(255,244,216,0) 52%)',
              animation: `wx-card-sun 9s ease-in-out ${negDelay(9, anim.phaseFraction)} infinite alternate`,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: '39%',
              top: '18%',
              width: 46,
              height: 14,
              borderRadius: '50%',
              background:
                'radial-gradient(ellipse, rgba(196,184,255,0.32) 0%, rgba(150,170,255,0.12) 50%, rgba(150,170,255,0) 75%)',
              transform: 'rotate(-8deg)',
            }}
          />
          <div
            className="wx-card-anim"
            style={{
              position: 'absolute',
              left: 'calc(47% - 21px)',
              top: 'calc(68% - 21px)',
              width: 42,
              height: 42,
              borderRadius: '50%',
              background:
                'radial-gradient(circle, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.11) 62%, rgba(255,255,255,0) 72%)',
              animation: `wx-card-sun 11s ease-in-out ${negDelay(11, anim.phaseFraction + 0.35)} infinite alternate`,
            }}
          />
        </>
      ) : null}

      {tex?.billow && density >= 0.04 ? (
        <>
          <div
            className="wx-card-anim"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              width: 'calc(100% + 560px)',
              pointerEvents: 'none',
              animation: `wx-card-drift-560 ${anim.billowDurSec}s linear ${negDelay(anim.billowDurSec, anim.phaseFraction)} infinite`,
            }}
          >
            <div
              style={{
                ...fill,
                background: pal.shadow,
                opacity: pal.shadowOpacity,
                transform: 'translate3d(0, 10px, 0)',
                ...maskStyle(tex.billow, '560px 336px', `-${ox}px -${oy}px`, fadeMask),
              }}
            />
            <div
              style={{
                ...fill,
                background: pal.base,
                opacity: pal.baseOpacity,
                ...maskStyle(tex.billow, '560px 336px', `-${ox}px -${oy}px`, fadeMask),
              }}
            />
          </div>
          <div
            className="wx-card-anim"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              width: 'calc(100% + 620px)',
              opacity: pal.wispOpacity,
              pointerEvents: 'none',
              animation: `wx-card-drift-620 ${anim.wispDurSec}s linear ${negDelay(anim.wispDurSec, anim.phaseFraction + 0.37)} infinite`,
            }}
          >
            <div
              style={{
                ...fill,
                background: pal.wisp,
                ...maskStyle(tex.wisp, '620px 260px', `-${(ox * 7) % 620}px -${(oy * 3) % 260}px`, fadeMask),
              }}
            />
          </div>
        </>
      ) : null}

      {theme.fog ? (
        <>
          <div
            className="wx-card-anim"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: '-12%',
              width: '124%',
              pointerEvents: 'none',
              background: night
                ? 'linear-gradient(to bottom, rgba(200,210,226,0) 10%, rgba(200,210,226,0.14) 45%, rgba(200,210,226,0.04) 70%, rgba(200,210,226,0.18) 100%)'
                : 'linear-gradient(to bottom, rgba(236,240,246,0) 10%, rgba(236,240,246,0.18) 45%, rgba(236,240,246,0.06) 70%, rgba(236,240,246,0.22) 100%)',
              animation: `wx-card-fog 26s ease-in-out ${negDelay(26, anim.phaseFraction)} infinite alternate`,
            }}
          />
          {tex?.wisp ? (
            <div
              className="wx-card-anim"
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: 0,
                width: 'calc(100% + 620px)',
                pointerEvents: 'none',
                opacity: night ? 0.2 : 0.28,
                background: night ? 'rgba(200,210,226,1)' : 'rgba(236,240,246,1)',
                animation: `wx-card-drift-620-r 56s linear ${negDelay(56, anim.phaseFraction + 0.5)} infinite`,
                ...maskStyle(tex.wisp, '620px 220px', `-${ox}px 28px`),
              }}
            />
          ) : null}
        </>
      ) : null}

      {theme.storm ? (
        <>
          <div style={{ ...fill, background: 'linear-gradient(to bottom, rgba(8,10,18,0.25), rgba(8,10,18,0) 70%)' }} />
          <div
            className="wx-card-anim wx-card-lightning"
            style={{
              ...fill,
              opacity: 0,
              background: `radial-gradient(ellipse 85% 95% at ${anim.lightningXPercent}% 18%, rgba(225,236,255,0.44) 0%, rgba(205,220,255,0.18) 52%, rgba(200,215,255,0) 100%)`,
              animation: `wx-card-lightning ${anim.lightningDurSec.toFixed(1)}s linear ${negDelay(anim.lightningDurSec, anim.phaseFraction + 0.27)} infinite`,
            }}
          />
        </>
      ) : null}

      {rainTiles ? (
        <div
          style={{
            position: 'absolute',
            top: -64,
            bottom: -64,
            left: -32,
            right: -32,
            pointerEvents: 'none',
            transform: 'rotate(8deg)',
            opacity: anim.tier === 'light' ? 0.85 : 1,
          }}
        >
          <div
            className="wx-card-anim"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: 'calc(100% + 160px)',
              backgroundImage: rainTiles[0],
              backgroundSize: '120px 160px',
              backgroundPosition: `${ox % 120}px 0`,
              animation: `wx-card-fall-160 ${anim.rainDurSec[0]}s linear ${negDelay(anim.rainDurSec[0], anim.phaseFraction)} infinite`,
            }}
          />
          <div
            className="wx-card-anim"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: 'calc(100% + 200px)',
              backgroundImage: rainTiles[1],
              backgroundSize: '152px 200px',
              backgroundPosition: `${(ox * 3) % 152}px 0`,
              animation: `wx-card-fall-200 ${anim.rainDurSec[1]}s linear ${negDelay(anim.rainDurSec[1], anim.phaseFraction + 0.51)} infinite`,
            }}
          />
        </div>
      ) : null}

      {snowTiles ? (
        <>
          <div
            className="wx-card-anim"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: -18,
              right: -18,
              pointerEvents: 'none',
              animation: `wx-card-sway-a ${anim.snowSwayDurSec[0]}s ease-in-out ${negDelay(anim.snowSwayDurSec[0], anim.phaseFraction)} infinite alternate`,
            }}
          >
            <div
              className="wx-card-anim"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 'calc(100% + 128px)',
                backgroundImage: snowTiles[0],
                backgroundSize: '128px 128px',
                backgroundPosition: `${ox % 128}px 0`,
                animation: `wx-card-fall-128 ${anim.snowFallDurSec[0]}s linear ${negDelay(anim.snowFallDurSec[0], anim.phaseFraction)} infinite`,
              }}
            />
          </div>
          <div
            className="wx-card-anim"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: -18,
              right: -18,
              pointerEvents: 'none',
              animation: `wx-card-sway-b ${anim.snowSwayDurSec[1]}s ease-in-out ${negDelay(anim.snowSwayDurSec[1], anim.phaseFraction + 0.33)} infinite alternate`,
            }}
          >
            <div
              className="wx-card-anim"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 'calc(100% + 144px)',
                backgroundImage: snowTiles[1],
                backgroundSize: '160px 144px',
                backgroundPosition: `${(ox * 3) % 160}px 0`,
                animation: `wx-card-fall-144 ${anim.snowFallDurSec[1]}s linear ${negDelay(anim.snowFallDurSec[1], anim.phaseFraction + 0.61)} infinite`,
              }}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}

export const CityCardSky = memo(CityCardSkyImpl, (a, b) => a.seed === b.seed && sameSkyTheme(a.theme, b.theme));
