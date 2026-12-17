/**
 * Full-bleed atmospheric sky (spec §4.5) — no WebGL.
 *
 *  - Gradient from SkyTheme (top / mid / bottom)
 *  - 2 seamless 256×256 FBM value-noise cloud textures generated ONCE per session on an
 *    offscreen canvas, used as CSS mask-images (tinted via background-color) and drifted
 *    with compositor-only transform animations (70 s / 110 s)
 *  - Photoreal-ish canvas moon with exact lunar phase, analytical terminator + halo
 *  - 65 deterministic twinkling stars, CSS sun glow + bokeh, dawn/dusk horizon glow
 *  - ONE rain / snow / storm canvas (dpr ≤ 1.5), paused while hidden or reduced-motion
 *  - Fog bands, crossfade between themes when `theme.key` changes
 */
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { SkyTheme } from '../../types';
import { lunarPhase } from '../../utils/sunMoon';

/* ------------------------------------------------------------------ */
/* Shared CSS (keyframes) — injected once                              */
/* ------------------------------------------------------------------ */

const STYLE_ID = 'wx-sky-styles';
const SKY_CSS = `
@keyframes wx-drift { from { transform: translate3d(0,0,0); } to { transform: translate3d(-900px,0,0); } }
@keyframes wx-drift-r { from { transform: translate3d(-900px,0,0); } to { transform: translate3d(0,0,0); } }
@keyframes wx-twinkle { 0% { opacity: .25; } 100% { opacity: .85; } }
@keyframes wx-fadein { from { opacity: 0; } to { opacity: 1; } }
@keyframes wx-fog { from { transform: translate3d(-6%,0,0); } to { transform: translate3d(6%,0,0); } }
.wx-drift, .wx-twinkle, .wx-fogband { will-change: transform, opacity; }
.wx-paused .wx-drift, .wx-paused .wx-twinkle, .wx-paused .wx-fogband { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  .wx-drift, .wx-twinkle, .wx-fogband { animation: none !important; }
  .wx-twinkle { opacity: .6; }
  .wx-fade { animation-duration: 80ms !important; }
}
`;

export function ensureSkyStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = SKY_CSS;
  document.head.appendChild(el);
}

/* ------------------------------------------------------------------ */
/* Deterministic noise                                                 */
/* ------------------------------------------------------------------ */

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Value noise on a lattice that wraps every `period` (x) / `periodY` (y) cells (seamless tiling). */
function tileNoise(px: number, py: number, period: number, seed: number, periodY = period): number {
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const fx = fade(px - x0);
  const fy = fade(py - y0);
  const xa = ((x0 % period) + period) % period;
  const ya = ((y0 % periodY) + periodY) % periodY;
  const xb = (xa + 1) % period;
  const yb = (ya + 1) % periodY;
  const a = hash2(xa, ya, seed);
  const b = hash2(xb, ya, seed);
  const c = hash2(xa, yb, seed);
  const d = hash2(xb, yb, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Fractal sum, seamless on the unit square. `aspect` (integer) multiplies the y frequency → horizontal streaks. */
function tileFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  gain: number,
  seed: number,
  aspect = 1,
): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    const py = period * aspect;
    sum += amp * tileNoise(u * period, v * py, period, seed + o * 101, py);
    norm += amp;
    amp *= gain;
    period *= 2;
  }
  return sum / norm;
}

/** Non-tiling value noise (moon surface). */
function noise(px: number, py: number, seed: number): number {
  return tileNoise(px, py, 1 << 16, seed);
}

/** Small deterministic PRNG (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------------------------------ */
/* Cloud textures (generated once, cached for the session)             */
/* ------------------------------------------------------------------ */

export interface CloudTextures {
  /** Dense, billowy cumulus-ish alpha mask (data URL). */
  billow: string;
  /** Thin, streaky wisps (data URL). */
  wisp: string;
}

let cloudCache: CloudTextures | null = null;

interface TexOpts {
  seed: number;
  basePeriod: number;
  octaves: number;
  gain: number;
  threshold: number;
  softness: number;
  warp: number;
  power: number;
  aspect: number;
}

function makeCloudCanvas(size: number, o: TexOpts): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Periodic domain warp keeps the texture seamless while giving billowy, curled edges.
      const wu = tileFbm(u, v, 2, 3, 0.5, o.seed + 7) - 0.5;
      const wv = tileFbm(u, v, 2, 3, 0.5, o.seed + 13) - 0.5;
      const n = tileFbm(u + wu * o.warp, v + wv * o.warp, o.basePeriod, o.octaves, o.gain, o.seed, o.aspect);
      let a = smoothstep(o.threshold, o.threshold + o.softness, n);
      a = Math.pow(a, o.power);
      const i = (y * size + x) * 4;
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Canvas → short `blob:` URL (so the ~60 KB PNG isn't repeated as a data URI in every element's
 * inline mask-image — perf batch 2), falling back to a data URL.
 */
function canvasUrl(canvas: HTMLCanvasElement | null): Promise<string> {
  if (!canvas) return Promise.resolve('');
  return new Promise((resolve) => {
    const fallback = () => {
      try {
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve('');
      }
    };
    if (typeof canvas.toBlob !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      fallback();
      return;
    }
    canvas.toBlob((blob) => (blob ? resolve(URL.createObjectURL(blob)) : fallback()), 'image/png');
  });
}

/**
 * 160 px tiles: the textures are stretched to 900×540 and softly blurred anyway, and 160² is
 * ~2.5× cheaper than 256² (each tile is generated in its own idle callback, no long task).
 */
const TEX_SIZE = 160;
const BILLOW_OPTS: TexOpts = { seed: 11, basePeriod: 3, octaves: 6, gain: 0.5, threshold: 0.45, softness: 0.24, warp: 0.12, power: 1, aspect: 1 };
const WISP_OPTS: TexOpts = { seed: 29, basePeriod: 3, octaves: 5, gain: 0.6, threshold: 0.49, softness: 0.24, warp: 0.2, power: 1.3, aspect: 2 };

/** Returns the cached textures without generating them. */
export function peekCloudTextures(): CloudTextures | null {
  return cloudCache;
}

const texListeners = new Set<(t: CloudTextures | null) => void>();
let texScheduled = false;

type IdleWindow = Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
function idle(fn: () => void, timeout: number): void {
  const w = window as IdleWindow;
  if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(fn, { timeout });
  else window.setTimeout(fn, 32);
}

function scheduleTextures(): void {
  if (texScheduled) return;
  texScheduled = true;
  const done = (t: CloudTextures) => {
    cloudCache = t;
    texListeners.forEach((fn) => fn(t));
    texListeners.clear();
  };
  idle(() => {
    let billowCanvas: HTMLCanvasElement | null = null;
    try {
      billowCanvas = makeCloudCanvas(TEX_SIZE, BILLOW_OPTS);
    } catch {
      /* ignore */
    }
    void canvasUrl(billowCanvas).then((billow) => {
      idle(() => {
        let wispCanvas: HTMLCanvasElement | null = null;
        try {
          wispCanvas = makeCloudCanvas(TEX_SIZE, WISP_OPTS);
        } catch {
          /* ignore */
        }
        void canvasUrl(wispCanvas).then((wisp) => done({ billow, wisp }));
      }, 400);
    });
  }, 250);
}

/**
 * Shared cloud textures for components: returns null on the first paint, then generates them once
 * (two idle callbacks) and re-renders every subscriber.
 */
export function useCloudTextures(): CloudTextures | null {
  const [tex, setTex] = useState<CloudTextures | null>(() => cloudCache);
  useEffect(() => {
    if (tex) return;
    if (cloudCache) {
      setTex(cloudCache);
      return;
    }
    texListeners.add(setTex);
    scheduleTextures();
    return () => {
      texListeners.delete(setTex);
    };
  }, [tex]);
  return tex;
}

/** CSS mask declarations for a texture tile (+ optional vertical fade intersected). */
export function maskStyle(url: string, size: string, position = '0 0', verticalFade?: string): CSSProperties {
  const images = verticalFade ? `url(${url}), ${verticalFade}` : `url(${url})`;
  const sizes = verticalFade ? `${size}, 100% 100%` : size;
  const repeats = verticalFade ? 'repeat, no-repeat' : 'repeat';
  const positions = verticalFade ? `${position}, 0 0` : position;
  const s: Record<string, string> = {
    maskImage: images,
    WebkitMaskImage: images,
    maskSize: sizes,
    WebkitMaskSize: sizes,
    maskRepeat: repeats,
    WebkitMaskRepeat: repeats,
    maskPosition: positions,
    WebkitMaskPosition: positions,
  };
  if (verticalFade) {
    s.maskComposite = 'intersect';
    s.WebkitMaskComposite = 'source-in';
  }
  return s as CSSProperties;
}

/* ------------------------------------------------------------------ */
/* Color helpers                                                       */
/* ------------------------------------------------------------------ */

type RGBA = [number, number, number, number];

export function parseColor(c: string): RGBA | null {
  const s = c.trim();
  if (s.startsWith('#')) {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = [...h].map((ch) => ch + ch).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = parseInt(h, 16);
    if (Number.isNaN(n)) return null;
    if (h.length === 6) return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
    return [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, (n & 255) / 255];
  }
  const m = s.match(/rgba?\(([^)]+)\)/i);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length >= 3 && p.slice(0, 3).every((x) => !Number.isNaN(x))) {
      return [p[0], p[1], p[2], p.length > 3 && !Number.isNaN(p[3]) ? p[3] : 1];
    }
  }
  return null;
}

/** Mix `c` toward `target` by t (0..1); falls back to `c` when unparsable. */
export function mixColor(c: string, target: string, t: number, alpha?: number): string {
  const a = parseColor(c);
  const b = parseColor(target);
  if (!a || !b) return c;
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgba(${r}, ${g}, ${bl}, ${alpha ?? a[3]})`;
}

/** Colour of the sky gradient at t ∈ [0, 1] (top → mid → bottom). */
export function sampleSky(theme: SkyTheme, t: number): string {
  const u = Math.min(1, Math.max(0, t));
  return u < 0.5 ? mixColor(theme.top, theme.mid, u * 2) : mixColor(theme.mid, theme.bottom, (u - 0.5) * 2);
}

export function skyGradient(theme: SkyTheme): string {
  return `linear-gradient(180deg, ${theme.top} 0%, ${theme.mid} 50%, ${theme.bottom} 100%)`;
}

/* ------------------------------------------------------------------ */
/* Moon                                                                */
/* ------------------------------------------------------------------ */

const MOON_LIGHT: RGBA = [0xd6, 0xd1, 0xd4, 1];
const MOON_MARE: RGBA = [0x9c, 0x9a, 0xa4, 1];
const MOON_DARK: RGBA = [0x3a, 0x42, 0x58, 1];

const ROT_C = Math.cos(0.64);
const ROT_S = Math.sin(0.64);

/** Non-tiling fbm with a rotation per octave → no axis-aligned/blocky value-noise artefacts. */
function fbmRot(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = x;
  let py = y;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(px + 17.3 * o, py + 9.1 * o, seed + o * 31);
    norm += amp;
    const nx = (px * ROT_C - py * ROT_S) * 2.03;
    py = (px * ROT_S + py * ROT_C) * 2.03;
    px = nx;
    amp *= 0.5;
  }
  return sum / norm;
}

function drawMoon(canvas: HTMLCanvasElement, phase: number, cssSize: number): void {
  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
  const px = Math.round(cssSize * Math.max(2, dpr));
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(px, px);
  const d = img.data;
  const c = px / 2;
  const R = px / 2 - 0.75;
  // Light direction in view space (x → right, z → viewer). 0 = new, .25 = first quarter (right lit),
  // .5 = full, .75 = last quarter (left lit). Northern-hemisphere orientation.
  const th = phase * Math.PI * 2;
  const lx = Math.sin(th);
  const lz = -Math.cos(th);
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const nx = (x + 0.5 - c) / R;
      const ny = (y + 0.5 - c) / R;
      const d2 = nx * nx + ny * ny;
      if (d2 > 1.02) continue;
      const dist = Math.sqrt(d2);
      // Crisp, anti-aliased limb (≈1 device px).
      const edge = Math.min(1, Math.max(0, (1 - dist) * R + 0.5));
      if (edge <= 0) continue;
      const nz = Math.sqrt(Math.max(0, 1 - d2));
      // Surface coords: wrap features around the sphere a little for depth.
      const sx = nx / (0.6 + 0.4 * nz);
      const sy = ny / (0.6 + 0.4 * nz);
      // Maria: large, smooth, low-contrast grey regions.
      const mare = smoothstep(0.44, 0.7, fbmRot(sx * 1.15 + 3.1, sy * 1.15 + 1.7, 5, 5));
      // Fine-grained regolith / crater texture.
      const fine = fbmRot(sx * 7 + 20, sy * 7 + 7, 9, 4) - 0.5;
      const albedo = Math.min(1.06, Math.max(0.75, 1 + fine * 0.16));
      const mm = mare * 0.45;
      let r = MOON_LIGHT[0] + (MOON_MARE[0] - MOON_LIGHT[0]) * mm;
      let g = MOON_LIGHT[1] + (MOON_MARE[1] - MOON_LIGHT[1]) * mm;
      let b = MOON_LIGHT[2] + (MOON_MARE[2] - MOON_LIGHT[2]) * mm;
      const limb = 0.84 + 0.16 * Math.sqrt(nz);
      r *= albedo * limb;
      g *= albedo * limb;
      b *= albedo * limb;
      // Analytical terminator (sphere · light) with a softly graded edge.
      const ndl = nx * lx + nz * lz;
      const lit = smoothstep(-0.07, 0.16, ndl);
      const i = (y * px + x) * 4;
      d[i] = Math.min(255, MOON_DARK[0] + (r - MOON_DARK[0]) * lit);
      d[i + 1] = Math.min(255, MOON_DARK[1] + (g - MOON_DARK[1]) * lit);
      d[i + 2] = Math.min(255, MOON_DARK[2] + (b - MOON_DARK[2]) * lit);
      d[i + 3] = Math.round(255 * edge * (0.06 + 0.94 * lit));
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Matches IMG_0090/0091: ~52px disc up-left of the city name, with clearance from top edge / iPhone status bar (F7.2). */
const MOON_SIZE = 52;
const MOON_TOP = 'max(16px, calc(var(--safe-top-pad, 12px) - 6px))';
const MOON_LEFT = 'calc(50% - 110px)';

function Moon({ phase }: { phase: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawMoon(ref.current, phase, MOON_SIZE);
  }, [phase]);
  const illum = (1 - Math.cos(phase * Math.PI * 2)) / 2;
  const halo = MOON_SIZE * 3;
  const off = (halo - MOON_SIZE) / 2;
  return (
    <>
      <div
        style={{
          position: 'absolute',
          top: `calc(${MOON_TOP} - ${off}px)`,
          left: `calc(${MOON_LEFT} - ${off}px)`,
          width: halo,
          height: halo,
          borderRadius: '50%',
          background: `radial-gradient(circle, rgba(214,220,238,${(0.02 + 0.12 * illum).toFixed(3)}) 0%, rgba(190,200,226,${(0.01 + 0.05 * illum).toFixed(3)}) 28%, rgba(170,184,214,0) 60%)`,
          pointerEvents: 'none',
          zIndex: 1,
        }}
      />
      <canvas
        ref={ref}
        style={{
          position: 'absolute',
          top: MOON_TOP,
          left: MOON_LEFT,
          width: MOON_SIZE,
          height: MOON_SIZE,
          zIndex: 1,
          opacity: 0.93,
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Stars                                                               */
/* ------------------------------------------------------------------ */

interface Star {
  left: number;
  top: number;
  size: number;
  delay: number;
  dur: number;
}

const STARS: Star[] = (() => {
  const rnd = seededRandom(20260617);
  const out: Star[] = [];
  for (let i = 0; i < 65; i++) {
    out.push({
      left: rnd() * 100,
      top: rnd() * 70,
      size: rnd() < 0.7 ? 1 : rnd() < 0.6 ? 1.5 : 2,
      delay: -rnd() * 6,
      dur: 2.6 + rnd() * 3.6,
    });
  }
  return out;
})();

/**
 * Stars in 3 twinkle groups: each group is ONE svg layer whose opacity animates on the
 * compositor, so the sky costs 3 animations instead of 65 (65 per-star CSS animations forced a
 * style recalc + animationiteration events every frame — perf batch 1).
 */
const STAR_GROUPS = [
  { dur: 3.4, delay: 0 },
  { dur: 4.9, delay: -1.7 },
  { dur: 6.3, delay: -3.9 },
];

function Stars({ count }: { count: number }) {
  const stars = STARS.slice(0, count);
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {STAR_GROUPS.map((g, gi) => (
        <svg
          key={gi}
          className="wx-twinkle"
          width="100%"
          height="100%"
          style={{
            position: 'absolute',
            inset: 0,
            overflow: 'visible',
            opacity: 0.55,
            animation: `wx-twinkle ${g.dur}s ease-in-out ${g.delay}s infinite alternate`,
          }}
        >
          {stars.map((s, i) =>
            i % 3 === gi ? (
              <circle
                key={i}
                cx={`${s.left.toFixed(2)}%`}
                cy={`${s.top.toFixed(2)}%`}
                r={s.size / 2}
                fill="#fff"
                fillOpacity={s.size > 1 ? 1 : 0.85}
              />
            ) : null,
          )}
        </svg>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Clouds                                                              */
/* ------------------------------------------------------------------ */

function cloudFade(theme: SkyTheme): string | undefined {
  if (theme.sky === 'partly_cloudy') return 'linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.9) 30%, rgba(0,0,0,0.35) 62%, transparent 88%)';
  if (theme.sky === 'clear') return 'linear-gradient(to bottom, #000 0%, transparent 60%)';
  return undefined; // full coverage (overcast, rain, snow, storm, fog)
}

export interface CloudPalette {
  base: string;
  baseOpacity: number;
  shadow: string;
  shadowOpacity: number;
  wisp: string;
  wispOpacity: number;
}

/**
 * Cloud colours per theme. Overcast skies get low-contrast clouds pulled toward the gradient
 * (IMG_0088 Herrliberg), rain/storm get dark moody undersides (IMG_0087 Barcelona), dawn/dusk
 * keep their lavender/rose tint (IMG_0093 SF) and fair-weather clouds stay bright.
 */
export function cloudPalette(theme: SkyTheme): CloudPalette {
  const density = Math.max(0, Math.min(1, theme.cloudDensity));
  const tint = theme.cloudTint;
  const mid = theme.mid;
  const tod = theme.timeOfDay;
  const night = tod === 'night';
  const twilight = tod === 'dawn' || tod === 'dusk';
  const sky = theme.sky;
  const overcast = sky !== 'clear' && sky !== 'partly_cloudy';
  let k: number; // how far the cloud colour is pulled toward the sky gradient
  if (night) k = 0.15;
  else if (twilight) k = overcast ? 0.22 : 0.12;
  else if (sky === 'cloudy') k = 0.68;
  else if (sky === 'rain') k = 0.74;
  else if (sky === 'storm') k = 0.82;
  else if (sky === 'snow') k = 0.5;
  else if (sky === 'fog') k = 0.55;
  else k = 0.06;
  const darkness = sky === 'storm' ? 0.5 : sky === 'rain' ? 0.42 : night ? 0.45 : overcast ? 0.3 : 0.32;
  // Fair-weather twilight clouds are bright lavender (IMG_0087 Mountain View card, fidelity F1).
  const brightTwilight = twilight && !overcast;
  return {
    base: brightTwilight ? (tod === 'dawn' ? '#C9B6E4' : '#CDB2D8') : mixColor(tint, mid, k),
    baseOpacity: brightTwilight ? Math.min(0.85, 0.6 + 0.3 * density) : overcast ? 0.72 + 0.2 * density : 0.45 + 0.6 * density,
    shadow: mixColor(mid, night ? '#05070d' : '#141a2a', darkness),
    shadowOpacity: sky === 'rain' || sky === 'storm' ? 0.8 : overcast ? 0.5 : twilight ? 0.42 : 0.32,
    wisp: mixColor(tint, mid, overcast && !twilight && !night ? Math.max(0.4, k - 0.2) : k * 0.6),
    wispOpacity: overcast ? 0.42 : 0.3 + 0.45 * density,
  };
}

function Clouds({ theme, tex }: { theme: SkyTheme; tex: CloudTextures }) {
  const density = Math.max(0, Math.min(1, theme.cloudDensity));
  if (density < 0.04 || !tex.billow) return null;
  const fadeMask = cloudFade(theme);
  const pal = cloudPalette(theme);
  const back: CSSProperties = {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 'calc(100% + 900px)',
  };
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', animation: 'wx-fadein 600ms ease both' }}>
      {/* Slow, dense layer with a darker underside for volume. */}
      <div className="wx-drift" style={{ ...back, animation: 'wx-drift 110s linear infinite' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: pal.shadow,
            opacity: pal.shadowOpacity,
            transform: 'translate3d(0, 18px, 0)',
            ...maskStyle(tex.billow, '900px 540px', '0 0', fadeMask),
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: pal.base,
            opacity: pal.baseOpacity,
            ...maskStyle(tex.billow, '900px 540px', '0 0', fadeMask),
          }}
        />
      </div>
      {/* Faster wispy layer, offset so the tiles never line up. */}
      <div className="wx-drift" style={{ ...back, opacity: pal.wispOpacity, animation: 'wx-drift 70s linear infinite' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: pal.wisp,
            ...maskStyle(tex.wisp, '900px 540px', '-310px 170px', fadeMask),
          }}
        />
      </div>
    </div>
  );
}

function FogBands({ theme, tex }: { theme: SkyTheme; tex: CloudTextures | null }) {
  const light = theme.timeOfDay === 'night' ? 'rgba(200,210,226,' : 'rgba(236,240,246,';
  const bands = [
    { top: '18%', h: '30%', a: 0.16, dur: 38 },
    { top: '46%', h: '26%', a: 0.2, dur: 52 },
    { top: '70%', h: '34%', a: 0.24, dur: 44 },
  ];
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {bands.map((b, i) => (
        <div
          key={i}
          className="wx-fogband"
          style={{
            position: 'absolute',
            left: '-12%',
            width: '124%',
            top: b.top,
            height: b.h,
            background: `linear-gradient(to bottom, ${light}0) 0%, ${light}${b.a}) 50%, ${light}0) 100%)`,
            animation: `wx-fog ${b.dur}s ease-in-out ${-i * 9}s infinite alternate`,
          }}
        />
      ))}
      {tex?.wisp ? (
        <div
          className="wx-drift"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            width: 'calc(100% + 900px)',
            background: `${light}0.32)`,
            animation: 'wx-drift-r 140s linear infinite',
            ...maskStyle(tex.wisp, '900px 300px', '0 80px'),
          }}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Glows                                                               */
/* ------------------------------------------------------------------ */

function SunGlow({ dim }: { dim: boolean }) {
  const k = dim ? 0.55 : 1;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(circle at 28% 8%, rgba(255,248,224,${0.42 * k}) 0%, rgba(255,246,220,${0.2 * k}) 14%, rgba(255,244,216,${0.07 * k}) 32%, rgba(255,244,216,0) 52%)`,
        }}
      />
      {[
        { left: '44%', top: '24%', size: 42, a: 0.14 },
        { left: '57%', top: '36%', size: 26, a: 0.1 },
      ].map((b, i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            left: b.left,
            top: b.top,
            width: b.size,
            height: b.size,
            borderRadius: '50%',
            background: `radial-gradient(circle, rgba(255,255,255,${b.a * k}) 0%, rgba(255,255,255,${b.a * 0.8 * k}) 62%, rgba(255,255,255,0) 72%)`,
          }}
        />
      ))}
    </div>
  );
}

function HorizonGlow({ theme }: { theme: SkyTheme }) {
  const warm = theme.timeOfDay === 'dawn' ? '255,196,150' : '255,170,130';
  const a = theme.sky === 'clear' ? 0.3 : 0.18;
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        background: `radial-gradient(ellipse 130% 38% at 50% 100%, rgba(${warm},${a}) 0%, rgba(${warm},${a * 0.4}) 45%, rgba(${warm},0) 75%)`,
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Scene (one crossfadable layer)                                      */
/* ------------------------------------------------------------------ */

function SkyScene({ theme, moonPhase, tex }: { theme: SkyTheme; moonPhase: number; tex: CloudTextures | null }) {
  const showMoon = theme.moon && moonPhase >= 0.04 && moonPhase <= 0.96;
  const starCount = theme.stars ? Math.round(65 * (1 - Math.min(0.75, theme.cloudDensity * 0.8))) : 0;
  const horizon =
    (theme.timeOfDay === 'dawn' || theme.timeOfDay === 'dusk') &&
    (theme.sky === 'clear' || theme.sky === 'partly_cloudy');
  return (
    <>
      <div style={{ position: 'absolute', inset: 0, background: skyGradient(theme) }} />
      {horizon ? <HorizonGlow theme={theme} /> : null}
      {starCount > 0 ? <Stars count={starCount} /> : null}
      {theme.sunGlow ? <SunGlow dim={theme.sky !== 'clear'} /> : null}
      {showMoon ? <Moon phase={moonPhase} /> : null}
      {tex ? <Clouds theme={theme} tex={tex} /> : null}
      {theme.fog ? <FogBands theme={theme} tex={tex} /> : null}
      {theme.timeOfDay === 'day' && (theme.sky === 'partly_cloudy' || theme.sky === 'snow' || theme.sky === 'fog' || theme.sky === 'cloudy') ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(to bottom, rgba(16,22,34,0.16), rgba(16,22,34,0) 28%)',
          }}
        />
      ) : null}
      {theme.storm ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(to bottom, rgba(8,10,18,0.28), rgba(8,10,18,0) 60%)',
          }}
        />
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Precipitation canvas                                                */
/* ------------------------------------------------------------------ */

function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

interface Particle {
  x: number;
  y: number;
  len: number;
  speed: number;
  r: number;
  phase: number;
  sway: number;
  layer: number;
}

const RAIN_COUNT = { light: 45, moderate: 75, heavy: 110 } as const;
const SNOW_COUNT = { light: 45, moderate: 60, heavy: 75 } as const;
const RAIN_SLANT = Math.tan((8 * Math.PI) / 180);

function PrecipCanvas({
  precip,
  intensity,
  storm,
  reduced,
  running,
}: {
  precip: SkyTheme['precip'];
  intensity: SkyTheme['intensity'];
  storm: boolean;
  reduced: boolean;
  running: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const mode: 'rain' | 'snow' = precip === 'snow' ? 'snow' : 'rain';
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let w = 0;
    let h = 0;
    const count =
      mode === 'snow' ? SNOW_COUNT[intensity] : storm ? RAIN_COUNT.heavy : RAIN_COUNT[intensity];
    const rnd = seededRandom(7 + count);
    const parts: Particle[] = [];

    const spawn = (p: Particle, initial: boolean) => {
      p.layer = rnd() < 0.35 ? 0 : rnd() < 0.6 ? 1 : 2;
      p.x = rnd() * (w + 80) - 40;
      p.y = initial ? rnd() * h : -30 - rnd() * 60;
      if (mode === 'rain') {
        p.len = 12 + rnd() * 12 + p.layer * 3;
        p.speed = (storm ? 1250 : 900) + rnd() * 350 + p.layer * 120;
      } else {
        p.r = 1 + rnd() * 1.6 + p.layer * 0.5;
        p.speed = 24 + rnd() * 26 + p.layer * 10;
        p.phase = rnd() * Math.PI * 2;
        p.sway = 8 + rnd() * 18;
      }
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    for (let i = 0; i < count; i++) {
      const p: Particle = { x: 0, y: 0, len: 0, speed: 0, r: 0, phase: 0, sway: 0, layer: 0 };
      spawn(p, true);
      parts.push(p);
    }

    // Pre-rendered soft flake sprite.
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 32;
    const sctx = sprite.getContext('2d');
    if (sctx) {
      const g = sctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      sctx.fillStyle = g;
      sctx.fillRect(0, 0, 32, 32);
    }

    const rainAlpha = [0.16, 0.24, 0.32];
    let flash = 0;
    let nextFlash = 6 + rnd() * 10;
    let t = 0;

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      if (mode === 'rain') {
        for (let layer = 0; layer < 3; layer++) {
          ctx.strokeStyle = `rgba(215, 232, 255, ${rainAlpha[layer] * (intensity === 'light' ? 0.85 : 1)})`;
          ctx.lineWidth = layer === 2 ? 1.2 : 1;
          ctx.beginPath();
          for (const p of parts) {
            if (p.layer !== layer) continue;
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.len * RAIN_SLANT, p.y + p.len);
          }
          ctx.stroke();
        }
      } else {
        for (const p of parts) {
          const x = p.x + Math.sin(t * 0.9 + p.phase) * p.sway;
          const s = p.r * 4;
          ctx.globalAlpha = 0.45 + p.layer * 0.2;
          ctx.drawImage(sprite, x - s / 2, p.y - s / 2, s, s);
        }
        ctx.globalAlpha = 1;
      }
      if (flash > 0.001) {
        ctx.fillStyle = `rgba(225, 232, 255, ${flash})`;
        ctx.fillRect(0, 0, w, h);
      }
    };

    const step = (dt: number) => {
      t += dt;
      for (const p of parts) {
        if (mode === 'rain') {
          p.y += p.speed * dt;
          p.x -= p.speed * dt * RAIN_SLANT;
          if (p.y > h + 10 || p.x < -60) spawn(p, false);
        } else {
          p.y += p.speed * dt;
          if (p.y > h + 10) spawn(p, false);
        }
      }
      if (storm) {
        nextFlash -= dt;
        if (nextFlash <= 0) {
          flash = 0.16 + rnd() * 0.06;
          nextFlash = 8 + rnd() * 14;
        } else if (flash > 0) {
          // Decay with a subtle double flicker.
          flash *= Math.pow(0.0009, dt);
          if (flash < 0.05 && flash > 0.04 && rnd() < 0.5) flash = 0.12;
        }
      }
    };

    let raf = 0;
    let last = 0;
    const loop = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      step(dt);
      draw();
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      if (raf || reduced || !running || document.hidden) return;
      last = 0;
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVis = () => (document.hidden ? stop() : start());

    if (reduced || !running) draw(); // single static frame, no motion
    else start();

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      resize();
      if (!raf) draw();
    }) : null;
    ro?.observe(canvas);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [precip, intensity, storm, reduced, running]);

  return (
    <canvas
      ref={ref}
      aria-hidden
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Public component                                                    */
/* ------------------------------------------------------------------ */

export interface SkyBackgroundProps {
  theme: SkyTheme;
  nowMs: number;
  className?: string;
  /** CSS positioning of the full-bleed root (default `absolute`, inset 0). */
  position?: 'absolute' | 'fixed';
}

interface Layer {
  id: number;
  key: string;
  theme: SkyTheme;
  fade: boolean;
}

const CROSSFADE_MS = 900;

function SkyBackgroundImpl({ theme, nowMs, className, position = 'absolute' }: SkyBackgroundProps) {
  ensureSkyStyles();
  const reduced = usePrefersReducedMotion();
  const tex = useCloudTextures();

  // Crossfade bookkeeping ("adjust state while rendering" pattern).
  const [layers, setLayers] = useState<Layer[]>(() => [{ id: 0, key: theme.key, theme, fade: false }]);
  const topKey = layers[layers.length - 1].key;
  if (topKey !== theme.key) {
    setLayers((prev) => {
      const last = prev[prev.length - 1];
      if (last.key === theme.key) return prev;
      return [...prev, { id: last.id + 1, key: theme.key, theme, fade: true }].slice(-3);
    });
  }
  useEffect(() => {
    if (layers.length < 2) return;
    const id = window.setTimeout(() => setLayers((prev) => prev.slice(-1)), CROSSFADE_MS + 150);
    return () => window.clearTimeout(id);
  }, [layers.length, topKey]);

  // Phase changes ~0.034/day; quantize so the moon canvas only redraws a few times a day.
  const moonPhase = useMemo(() => Math.round(safePhase(nowMs) * 400) / 400, [nowMs]);

  // Pause every animation while the sky is off-screen (e.g. neighbouring pager slides).
  const rootRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      if (e) setVisible(e.isIntersecting);
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={rootRef}
      aria-hidden
      className={[visible ? '' : 'wx-paused', className ?? ''].join(' ').trim() || undefined}
      style={{
        position,
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        background: theme.top,
        contain: 'strict',
      }}
    >
      {layers.map((l, i) => {
        const isTop = i === layers.length - 1;
        return (
          <div
            key={l.id}
            className={l.fade ? 'wx-fade' : undefined}
            style={{
              position: 'absolute',
              inset: 0,
              animation: l.fade ? `wx-fadein ${CROSSFADE_MS}ms ease both` : undefined,
            }}
          >
            <SkyScene theme={isTop ? theme : l.theme} moonPhase={moonPhase} tex={tex} />
          </div>
        );
      })}
      {theme.precip !== 'none' || theme.storm ? (
        <PrecipCanvas
          key={`${theme.precip}-${theme.storm ? 's' : ''}`}
          precip={theme.precip === 'none' ? 'rain' : theme.precip}
          intensity={theme.intensity}
          storm={theme.storm}
          reduced={reduced}
          running={visible}
        />
      ) : null}
    </div>
  );
}

function safePhase(ms: number): number {
  try {
    const p = lunarPhase(ms);
    if (Number.isFinite(p)) return ((p % 1) + 1) % 1;
  } catch {
    /* fall through */
  }
  const days = (ms - Date.UTC(2000, 0, 6, 18, 14)) / 86400000;
  const p = days / 29.53058867;
  return p - Math.floor(p);
}

/** Same scene (key + intensity + colours) → skip re-render even if the theme object identity changed. */
export function sameSkyTheme(a: SkyTheme, b: SkyTheme): boolean {
  return (
    a === b ||
    (a.key === b.key &&
      a.intensity === b.intensity &&
      a.top === b.top &&
      a.mid === b.mid &&
      a.bottom === b.bottom &&
      a.cloudTint === b.cloudTint &&
      a.cloudDensity === b.cloudDensity &&
      a.precip === b.precip &&
      a.storm === b.storm &&
      a.fog === b.fog &&
      a.moon === b.moon &&
      a.stars === b.stars &&
      a.sunGlow === b.sunGlow)
  );
}

export const SkyBackground = memo(
  SkyBackgroundImpl,
  (a, b) =>
    a.nowMs === b.nowMs && a.className === b.className && a.position === b.position && sameSkyTheme(a.theme, b.theme),
);
