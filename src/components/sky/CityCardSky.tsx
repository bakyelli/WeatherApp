/**
 * Cheap static mini-sky for City List cards (spec §4.5, IMG_0087).
 * CSS/SVG only — no canvas, no rAF loops, no animations — so 15+ cards scroll at 60 FPS.
 * Reuses the session-cached cloud textures from SkyBackground as static mask-images.
 */
import { memo, useMemo, type CSSProperties } from 'react';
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
  /** Optional per-city seed (e.g. location.id) so neighbouring cards don't share identical clouds/stars. */
  seed?: string;
}

function svgUrl(svg: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** Repeating angled (~8°) rain streak tiles, two scales layered to hide the repeat. */
function rainTile(w: number, h: number, n: number, seed: number, alpha: number): string {
  const rnd = seededRandom(seed);
  const slant = Math.tan((8 * Math.PI) / 180);
  let lines = '';
  for (let i = 0; i < n; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const len = 10 + rnd() * 14;
    const a = (alpha * (0.55 + rnd() * 0.45)).toFixed(2);
    const x2 = (x - len * slant).toFixed(1);
    const y2 = (y + len).toFixed(1);
    lines += `<line x1='${x.toFixed(1)}' y1='${y.toFixed(1)}' x2='${x2}' y2='${y2}' stroke='rgba(215,232,255,${a})'/>`;
    // Wrap streaks that cross the bottom edge so the tile stays seamless.
    if (y + len > h) {
      lines += `<line x1='${x.toFixed(1)}' y1='${(y - h).toFixed(1)}' x2='${x2}' y2='${(y + len - h).toFixed(1)}' stroke='rgba(215,232,255,${a})'/>`;
    }
  }
  return svgUrl(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><g stroke-width='1' stroke-linecap='round'>${lines}</g></svg>`,
  );
}

function snowTile(w: number, h: number, n: number, seed: number): string {
  const rnd = seededRandom(seed);
  let dots = '';
  for (let i = 0; i < n; i++) {
    dots += `<circle cx='${(rnd() * w).toFixed(1)}' cy='${(rnd() * h).toFixed(1)}' r='${(0.8 + rnd() * 1.2).toFixed(2)}' fill='rgba(255,255,255,${(0.45 + rnd() * 0.4).toFixed(2)})'/>`;
  }
  return svgUrl(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${dots}</svg>`);
}

const RAIN_LIGHT = [rainTile(70, 96, 7, 3, 0.3), rainTile(110, 140, 6, 5, 0.22)];
const RAIN_HEAVY = [rainTile(60, 84, 11, 7, 0.36), rainTile(96, 128, 9, 9, 0.26)];
const SNOW = [snowTile(64, 64, 6, 13), snowTile(110, 96, 7, 17)];

function starsSvg(seed: number, count: number): string {
  const rnd = seededRandom(seed);
  let c = '';
  for (let i = 0; i < count; i++) {
    const big = rnd() < 0.2;
    c += `<circle cx='${(rnd() * 100).toFixed(2)}%' cy='${(rnd() * 92).toFixed(2)}%' r='${big ? 0.95 : 0.6}' fill='#fff' fill-opacity='${(0.35 + rnd() * 0.55).toFixed(2)}'/>`;
  }
  return svgUrl(`<svg xmlns='http://www.w3.org/2000/svg' width='100%' height='100%'>${c}</svg>`);
}

const fill: CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' };

function CityCardSkyImpl({ theme, seed = '' }: CityCardSkyProps) {
  const tex = useCloudTextures();

  const h = useMemo(() => hashString(seed || theme.key), [seed, theme.key]);
  const stars = useMemo(() => (theme.stars ? starsSvg(h, 34) : null), [theme.stars, h]);

  const density = Math.max(0, Math.min(1, theme.cloudDensity));
  const ox = (h % 900) | 0;
  const oy = ((h >>> 10) % 300) | 0;
  const night = theme.timeOfDay === 'night';
  const pal = cloudPalette(theme);
  // Cards are short, so only a gentle fade (MTV/SF cards show clouds edge to edge).
  const fadeMask =
    theme.sky === 'partly_cloudy' || theme.sky === 'clear'
      ? 'linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.85) 55%, rgba(0,0,0,0.55) 100%)'
      : undefined;

  const precipTiles =
    theme.precip === 'snow' ? SNOW : theme.precip === 'rain' ? (theme.intensity === 'heavy' || theme.storm ? RAIN_HEAVY : RAIN_LIGHT) : null;

  return (
    <div aria-hidden style={{ ...fill, overflow: 'hidden', borderRadius: 'inherit', background: theme.top }}>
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

      {stars ? (
        <div
          style={{
            ...fill,
            backgroundImage: stars,
            opacity: 1 - Math.min(0.7, density * 0.8),
          }}
        />
      ) : null}

      {theme.sunGlow ? (
        <>
          {/* Warm glow just above the top edge + lens flare (IMG_0087 New York). */}
          <div
            style={{
              ...fill,
              background:
                'radial-gradient(circle at 36% -6%, rgba(255,248,224,0.5) 0%, rgba(255,246,220,0.22) 16%, rgba(255,244,216,0.06) 34%, rgba(255,244,216,0) 52%)',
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
            style={{
              position: 'absolute',
              left: 'calc(47% - 21px)',
              top: 'calc(68% - 21px)',
              width: 42,
              height: 42,
              borderRadius: '50%',
              background:
                'radial-gradient(circle, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.11) 62%, rgba(255,255,255,0) 72%)',
            }}
          />
        </>
      ) : null}

      {tex?.billow && density >= 0.04 ? (
        <>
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
          <div
            style={{
              ...fill,
              background: pal.wisp,
              opacity: pal.wispOpacity,
              ...maskStyle(tex.wisp, '620px 260px', `-${(ox * 7) % 620}px -${(oy * 3) % 260}px`, fadeMask),
            }}
          />
        </>
      ) : null}

      {theme.fog ? (
        <div
          style={{
            ...fill,
            background: night
              ? 'linear-gradient(to bottom, rgba(200,210,226,0) 10%, rgba(200,210,226,0.14) 45%, rgba(200,210,226,0.04) 70%, rgba(200,210,226,0.18) 100%)'
              : 'linear-gradient(to bottom, rgba(236,240,246,0) 10%, rgba(236,240,246,0.18) 45%, rgba(236,240,246,0.06) 70%, rgba(236,240,246,0.22) 100%)',
          }}
        />
      ) : null}

      {theme.storm ? (
        <div style={{ ...fill, background: 'linear-gradient(to bottom, rgba(8,10,18,0.25), rgba(8,10,18,0) 70%)' }} />
      ) : null}

      {precipTiles ? (
        <div
          style={{
            ...fill,
            backgroundImage: precipTiles.join(', '),
            backgroundPosition: `${ox % 70}px ${oy % 96}px, ${(ox * 3) % 110}px ${(oy * 5) % 140}px`,
            opacity: theme.intensity === 'light' && !theme.storm ? 0.8 : 1,
          }}
        />
      ) : null}
    </div>
  );
}

export const CityCardSky = memo(CityCardSkyImpl, (a, b) => a.seed === b.seed && sameSkyTheme(a.theme, b.theme));
