/**
 * Hand-crafted multicolor weather glyphs in the spirit of Apple SF Symbols
 * (spec §4.7). Every glyph is drawn on a `0 0 28 28` grid.
 *
 * Exports:
 *  - WeatherIcon({ id, size?, className?, label? })
 *  - SwitcherCloudSun({ active, size? }), SwitcherDrop({ active, size? }), SwitcherWind({ active, size? })
 *  - SunriseIcon({ size?, className? }), SunsetIcon({ size?, className? })
 *  - WarningTriangleIcon({ size?, color?, className? }), DropletIcon({ size?, color?, className? })
 *  - WEATHER_ICON_IDS (every WeatherIconId, handy for demos/tests)
 */
import { useId, type ReactNode } from 'react';
import type { WeatherIconId } from '../../types';

const SUN = '#FFCC00';
const RAIN = '#54DFFF';
const BOLT = '#FFD60A';
const WHITE = '#FFFFFF';
const MOON = '#FBF8EE';
const ACTIVE_DROP = '#00C0E8';

export const WEATHER_ICON_IDS: WeatherIconId[] = [
  'sun-fill',
  'moon-stars-fill',
  'cloud-sun-fill',
  'cloud-moon-fill',
  'cloud-fill',
  'cloud-fog-fill',
  'cloud-drizzle-fill',
  'cloud-rain-fill',
  'cloud-heavyrain-fill',
  'cloud-sleet-fill',
  'cloud-snow-fill',
  'snowflake',
  'cloud-bolt-fill',
  'cloud-bolt-rain-fill',
];

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

function useSvgId(): string {
  // React ids contain characters (":", "«", "»") that are awkward inside url(#…).
  return 'wx' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
}

interface CloudProps {
  /** Horizontal center of the cloud. */
  cx?: number;
  /** Y of the top of the big bump. */
  top?: number;
  /** Uniform scale (1 = 20 × 15.5 units). */
  s?: number;
  color?: string;
  /** When set, the cloud is grown by `gap` units (used to cut knockout gaps in masks). */
  gap?: number;
}

/**
 * Base cloud: SF Symbols `cloud.fill` proportions (aspect ≈ 1.55; small left lobe, big
 * centre-left dome, medium right lobe, flat bottom) — occupies x 2..26, y 5..20.5 at scale 1
 * (mapped so `(14.5, 5)` sits at `(cx, top)`). Shared by every cloud glyph and the switcher.
 */
function Cloud({ cx = 14, top = 5, s = 1, color = WHITE, gap }: CloudProps) {
  const grow = gap
    ? { stroke: color, strokeWidth: (gap * 2) / s, strokeLinejoin: 'round' as const }
    : undefined;
  return (
    <g transform={`translate(${cx} ${top}) scale(${s}) translate(-14.5 -5)`} fill={color} {...grow}>
      <circle cx={7} cy={16} r={4.5} />
      <circle cx={13.5} cy={12} r={7} />
      <circle cx={21.5} cy={15.5} r={5} />
      <rect x={7} y={15} width={14.5} height={5.5} />
    </g>
  );
}

/** Cloud placement used by every precipitation glyph (x 2.5..25.5, y 2..16.9). */
const PRECIP_CLOUD = { cx: 14, top: 2, s: 0.96 } as const;

/** Renders `children` with `cut` (drawn in black) knocked out of it. */
function Knockout({ id, cut, children }: { id: string; cut: ReactNode; children: ReactNode }) {
  return (
    <>
      <mask id={id} maskUnits="userSpaceOnUse" x={-2} y={-2} width={32} height={32}>
        <rect x={-2} y={-2} width={32} height={32} fill="#fff" />
        {cut}
      </mask>
      <g mask={`url(#${id})`}>{children}</g>
    </>
  );
}

function Rays({
  cx,
  cy,
  r1,
  r2,
  n = 8,
  startDeg = 0,
  color = SUN,
  width = 1.8,
  skip = [],
}: {
  cx: number;
  cy: number;
  r1: number;
  r2: number;
  n?: number;
  startDeg?: number;
  color?: string;
  width?: number;
  /** Ray indices to omit (e.g. rays hidden behind a cloud). */
  skip?: number[];
}) {
  const lines: ReactNode[] = [];
  for (let i = 0; i < n; i++) {
    if (skip.includes(i)) continue;
    const a = ((startDeg + (360 / n) * i) * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    lines.push(
      <line
        key={i}
        x1={round(cx + c * r1)}
        y1={round(cy + s * r1)}
        x2={round(cx + c * r2)}
        y2={round(cy + s * r2)}
      />,
    );
  }
  return (
    <g stroke={color} strokeWidth={width} strokeLinecap="round">
      {lines}
    </g>
  );
}

function Crescent({
  id,
  cx,
  cy,
  r,
  ox,
  oy,
  or,
  color = MOON,
}: {
  id: string;
  cx: number;
  cy: number;
  r: number;
  ox: number;
  oy: number;
  or: number;
  color?: string;
}) {
  return (
    <>
      <mask id={id} maskUnits="userSpaceOnUse" x={-2} y={-2} width={32} height={32}>
        <rect x={-2} y={-2} width={32} height={32} fill="#fff" />
        <circle cx={ox} cy={oy} r={or} fill="#000" />
      </mask>
      <circle cx={cx} cy={cy} r={r} fill={color} mask={`url(#${id})`} />
    </>
  );
}

/** Concave four-point sparkle. */
function Sparkle({ x, y, s, color = MOON }: { x: number; y: number; s: number; color?: string }) {
  const k = s * 0.18;
  const d = `M${x} ${y - s}Q${x + k} ${y - k} ${x + s} ${y}Q${x + k} ${y + k} ${x} ${y + s}Q${x - k} ${y + k} ${x - s} ${y}Q${x - k} ${y - k} ${x} ${y - s}Z`;
  return <path d={d} fill={color} />;
}

/** Short slanted raindrop starting at (x, y). */
function Drop({ x, y, len = 3.2, width = 1.3 }: { x: number; y: number; len?: number; width?: number }) {
  return (
    <line
      x1={x}
      y1={y}
      x2={round(x - len * 0.47)}
      y2={round(y + len)}
      stroke={RAIN}
      strokeWidth={width}
      strokeLinecap="round"
    />
  );
}

/** Tiny six-armed asterisk flake. */
function TinyFlake({ x, y, r = 2, width = 1.25 }: { x: number; y: number; r?: number; width?: number }) {
  const lines: ReactNode[] = [];
  for (let i = 0; i < 3; i++) {
    const a = ((90 + i * 60) * Math.PI) / 180;
    const dx = Math.cos(a) * r;
    const dy = Math.sin(a) * r;
    lines.push(<line key={i} x1={round(x - dx)} y1={round(y - dy)} x2={round(x + dx)} y2={round(y + dy)} />);
  }
  return (
    <g stroke={WHITE} strokeWidth={width} strokeLinecap="round">
      {lines}
    </g>
  );
}

/** Crisp six-arm snowflake with V branches (IMG_0089 Wed/Thu). */
function BigFlake({ cx = 14, cy = 14, r = 10.2 }: { cx?: number; cy?: number; r?: number }) {
  const parts: ReactNode[] = [];
  for (let i = 0; i < 6; i++) {
    const a = ((90 + i * 60) * Math.PI) / 180;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    parts.push(<line key={`a${i}`} x1={cx} y1={cy} x2={round(cx + ux * r)} y2={round(cy + uy * r)} />);
    const bx = cx + ux * r * 0.6;
    const by = cy + uy * r * 0.6;
    const bl = r * 0.34;
    for (const side of [-1, 1]) {
      const b = a + side * ((48 * Math.PI) / 180);
      parts.push(
        <line
          key={`b${i}${side}`}
          x1={round(bx)}
          y1={round(by)}
          x2={round(bx + Math.cos(b) * bl)}
          y2={round(by + Math.sin(b) * bl)}
        />,
      );
    }
  }
  return (
    <g stroke={WHITE} strokeWidth={1.05} strokeLinecap="round">
      {parts}
    </g>
  );
}

const BOLT_PATH = 'M16.4 14.2L10.9 21.4H14.5L12.5 27.4L19 19.3H15.3L17.8 14.2Z';

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* Glyph bodies                                                        */
/* ------------------------------------------------------------------ */

function glyph(id: WeatherIconId, uid: string): ReactNode {
  switch (id) {
    case 'sun-fill':
      return (
        <>
          <circle cx={14} cy={14} r={6} fill={SUN} />
          <Rays cx={14} cy={14} r1={8.9} r2={12.1} width={2.1} />
        </>
      );
    case 'moon-stars-fill':
      return (
        <>
          <Crescent id={uid} cx={12.4} cy={15.6} r={9.9} ox={18.6} oy={10.6} or={8.4} />
          <Sparkle x={21.8} y={4.4} s={2.9} />
          <Sparkle x={25.4} y={11.4} s={2} />
        </>
      );
    case 'cloud-sun-fill':
      return (
        <>
          <Knockout id={uid} cut={<Cloud cx={15.8} top={10.8} s={0.86} color="#000" gap={1.5} />}>
            <circle cx={9.4} cy={10} r={4.5} fill={SUN} />
            <Rays cx={9.4} cy={10} r1={6.6} r2={8.7} width={1.75} skip={[0, 1, 2]} />
          </Knockout>
          <Cloud cx={15.8} top={10.8} s={0.86} />
        </>
      );
    case 'cloud-moon-fill':
      return (
        <>
          <Knockout id={uid} cut={<Cloud cx={12} top={11.4} s={0.86} color="#000" gap={1.6} />}>
            <Crescent id={`${uid}m`} cx={20.2} cy={8} r={6.1} ox={15.8} oy={6.6} or={5.2} />
          </Knockout>
          <Cloud cx={12} top={11.4} s={0.86} />
        </>
      );
    case 'cloud-fill':
      return <Cloud cx={14} top={5.4} s={1.06} />;
    case 'cloud-fog-fill':
      return (
        <>
          <Cloud cx={14} top={3} s={0.98} />
          <g stroke={WHITE} strokeWidth={2} strokeLinecap="round">
            <line x1={3.2} y1={21.4} x2={24.8} y2={21.4} />
            <line x1={6.2} y1={25.4} x2={21.8} y2={25.4} />
          </g>
        </>
      );
    case 'cloud-drizzle-fill':
      return (
        <>
          <Cloud {...PRECIP_CLOUD} />
          <Drop x={9.8} y={21} len={1.3} width={1.4} />
          <Drop x={14.4} y={21} len={1.3} width={1.4} />
          <Drop x={19} y={21} len={1.3} width={1.4} />
          <Drop x={12.1} y={24.8} len={1.3} width={1.4} />
          <Drop x={16.7} y={24.8} len={1.3} width={1.4} />
        </>
      );
    case 'cloud-rain-fill':
      return (
        <>
          <Cloud {...PRECIP_CLOUD} />
          <Drop x={10.2} y={20.6} />
          <Drop x={14.8} y={20.6} />
          <Drop x={19.4} y={20.6} />
          <Drop x={12.6} y={24.6} />
          <Drop x={17.2} y={24.6} />
        </>
      );
    case 'cloud-heavyrain-fill':
      return (
        <>
          <Cloud {...PRECIP_CLOUD} />
          <Drop x={8.6} y={20.4} len={6.4} width={1.4} />
          <Drop x={12.6} y={20.4} len={6.4} width={1.4} />
          <Drop x={16.6} y={20.4} len={6.4} width={1.4} />
          <Drop x={20.6} y={20.4} len={6.4} width={1.4} />
        </>
      );
    case 'cloud-sleet-fill':
      return (
        <>
          <Cloud {...PRECIP_CLOUD} />
          <Drop x={9.6} y={20.5} len={2.2} />
          <TinyFlake x={14.2} y={21.8} r={1.7} width={1.2} />
          <Drop x={19.4} y={20.5} len={2.2} />
          <TinyFlake x={9.4} y={25.6} r={1.7} width={1.2} />
          <Drop x={15} y={24.3} len={2.2} />
          <TinyFlake x={19.6} y={25.6} r={1.7} width={1.2} />
        </>
      );
    case 'cloud-snow-fill':
      return (
        <>
          <Cloud {...PRECIP_CLOUD} />
          <TinyFlake x={9.4} y={22.2} r={1.9} />
          <TinyFlake x={18.6} y={22.2} r={1.9} />
          <TinyFlake x={14} y={25.4} r={1.9} />
        </>
      );
    case 'snowflake':
      return <BigFlake />;
    case 'cloud-bolt-fill':
      return (
        <>
          <Knockout
            id={uid}
            cut={<path d={BOLT_PATH} fill="#000" stroke="#000" strokeWidth={2.4} strokeLinejoin="round" />}
          >
            <Cloud {...PRECIP_CLOUD} />
          </Knockout>
          <path d={BOLT_PATH} fill={BOLT} stroke={BOLT} strokeWidth={0.6} strokeLinejoin="round" />
        </>
      );
    case 'cloud-bolt-rain-fill':
      return (
        <>
          <Knockout
            id={uid}
            cut={<path d={BOLT_PATH} fill="#000" stroke="#000" strokeWidth={2.4} strokeLinejoin="round" />}
          >
            <Cloud {...PRECIP_CLOUD} />
          </Knockout>
          <path d={BOLT_PATH} fill={BOLT} stroke={BOLT} strokeWidth={0.6} strokeLinejoin="round" />
          <Drop x={7.8} y={20.6} len={2.3} />
          <Drop x={6.8} y={24.4} len={2.3} />
          <Drop x={22.2} y={20.6} len={2.3} />
          <Drop x={21.2} y={24.4} len={2.3} />
        </>
      );
    default:
      return <Cloud cx={14} top={5.4} s={1.06} />;
  }
}

/* ------------------------------------------------------------------ */
/* Public components                                                   */
/* ------------------------------------------------------------------ */

interface SvgShellProps {
  size: number;
  className?: string;
  label?: string;
  children: ReactNode;
}

function SvgShell({ size, className, label, children }: SvgShellProps) {
  return (
    <svg
      viewBox="0 0 28 28"
      width={size}
      height={size}
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      style={{ flexShrink: 0, overflow: 'visible' }}
    >
      {children}
    </svg>
  );
}

export interface WeatherIconProps {
  id: WeatherIconId;
  size?: number;
  className?: string;
  /** Accessible label; when omitted the icon is decorative (aria-hidden). */
  label?: string;
}

export function WeatherIcon({ id, size = 28, className, label }: WeatherIconProps) {
  const uid = useSvgId();
  return (
    <SvgShell size={size} className={className} label={label}>
      {glyph(id, uid)}
    </SvgShell>
  );
}

interface SwitcherProps {
  active: boolean;
  size?: number;
  className?: string;
}

/** Conditions segment: yellow sun + white cloud when active, all-white with knockout gap when inactive. */
export function SwitcherCloudSun({ active, size = 26, className }: SwitcherProps) {
  const uid = useSvgId();
  return (
    <SvgShell size={size} className={className}>
      <Knockout id={uid} cut={<Cloud cx={11.8} top={10.2} s={0.9} color="#000" gap={1.5} />}>
        <circle cx={20.2} cy={8.8} r={4.8} fill={active ? SUN : WHITE} />
      </Knockout>
      <Cloud cx={11.8} top={10.2} s={0.9} />
    </SvgShell>
  );
}

const DROP_PATH = 'M14 3.6C12.1 6.9 7.5 11.8 7.5 16.8A6.5 6.5 0 0 0 20.5 16.8C20.5 11.8 15.9 6.9 14 3.6Z';

/** Precipitation segment: #00C0E8 when active, white otherwise. */
export function SwitcherDrop({ active, size = 26, className }: SwitcherProps) {
  return (
    <SvgShell size={size} className={className}>
      <path d={DROP_PATH} fill={active ? ACTIVE_DROP : WHITE} transform="translate(14 15) scale(1.18) translate(-14 -15)" />
    </SvgShell>
  );
}

/** Wind segment: three curled strokes, white in both states. */
export function SwitcherWind({ size = 26, className }: SwitcherProps) {
  return (
    <SvgShell size={size} className={className}>
      <g fill="none" stroke={WHITE} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 10.6H18.6A3 3 0 1 0 15.6 7.6" />
        <path d="M3 14.6H22.2A2.6 2.6 0 1 0 19.6 12" />
        <path d="M5.5 18.6H17.6A3 3 0 1 1 14.6 21.6" />
      </g>
    </SvgShell>
  );
}

interface PlainIconProps {
  size?: number;
  className?: string;
  label?: string;
}

function SunEvent({ up, size, className, label }: PlainIconProps & { up: boolean; size: number }) {
  const shaft = 'M14 4.4V13.4';
  const head = up ? 'M10.9 7.5L14 4.4L17.1 7.5' : 'M10.9 10.3L14 13.4L17.1 10.3';
  // SF sunrise/sunset.fill: two level side rays at the top of the half-sun + two diagonals.
  const rays: ReactNode[] = [
    <line key="l" x1={4.4} y1={17.6} x2={6.8} y2={17.6} />,
    <line key="r" x1={21.2} y1={17.6} x2={23.6} y2={17.6} />,
  ];
  for (const deg of [135, 45]) {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    rays.push(
      <line
        key={deg}
        x1={round(14 + c * 7.2)}
        y1={round(22.4 - sn * 7.2)}
        x2={round(14 + c * 9.5)}
        y2={round(22.4 - sn * 9.5)}
      />,
    );
  }
  return (
    <SvgShell size={size} className={className} label={label}>
      <g transform="translate(14 14.4) scale(1.24) translate(-14 -14.4)">
        <path d="M8.8 22.4A5.2 5.2 0 0 1 19.2 22.4Z" fill={SUN} />
        <g stroke={SUN} strokeWidth={1.5} strokeLinecap="round">
          {rays}
        </g>
        <line x1={2.2} y1={24.6} x2={25.8} y2={24.6} stroke={WHITE} strokeWidth={1.5} strokeLinecap="round" />
        <g fill="none" stroke={WHITE} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
          <path d={shaft} />
          <path d={head} />
        </g>
      </g>
    </SvgShell>
  );
}

export function SunriseIcon({ size = 28, className, label }: PlainIconProps) {
  return <SunEvent up size={size} className={className} label={label} />;
}

export function SunsetIcon({ size = 28, className, label }: PlainIconProps) {
  return <SunEvent up={false} size={size} className={className} label={label} />;
}

interface ColorIconProps extends PlainIconProps {
  color?: string;
}

/** Solid rounded triangle with a cut-out "!" (IMG_0087 Barcelona). */
export function WarningTriangleIcon({ size = 16, color = WHITE, className, label }: ColorIconProps) {
  const uid = useSvgId();
  return (
    <SvgShell size={size} className={className} label={label}>
      <mask id={uid} maskUnits="userSpaceOnUse" x={-2} y={-2} width={32} height={32}>
        <rect x={-2} y={-2} width={32} height={32} fill="#fff" />
        <rect x={12.75} y={9.6} width={2.5} height={8} rx={1.25} fill="#000" />
        <circle cx={14} cy={20.6} r={1.45} fill="#000" />
      </mask>
      <path
        d="M14 4.6L24.6 23.2H3.4Z"
        fill={color}
        stroke={color}
        strokeWidth={3}
        strokeLinejoin="round"
        mask={`url(#${uid})`}
      />
    </SvgShell>
  );
}

/**
 * SVG path of the lit part of a moon disc (centre `c`, radius `r`) for phase 0..1
 * (0 new, .25 first quarter, .5 full, .75 last quarter); northern-hemisphere view
 * (waxing = right side lit). Returns '' at new moon. Exported for tests.
 */
export function moonLitPath(phase: number, c: number, r: number): string {
  const p = ((phase % 1) + 1) % 1;
  const illum = (1 - Math.cos(p * 2 * Math.PI)) / 2;
  if (illum < 0.005) return '';
  const f = (n: number) => n.toFixed(3);
  if (illum > 0.995) return `M${f(c)} ${f(c - r)}A${f(r)} ${f(r)} 0 1 1 ${f(c)} ${f(c + r)}A${f(r)} ${f(r)} 0 1 1 ${f(c)} ${f(c - r)}Z`;
  const waxing = p < 0.5;
  const rx = Math.abs(Math.cos(p * 2 * Math.PI)) * r;
  // Outer limb: top → bottom along the lit side.
  const limbSweep = waxing ? 1 : 0;
  // Terminator: bottom → top; crescents bulge toward the lit side, gibbous toward the dark side.
  const crescent = illum < 0.5;
  const termSweep = waxing ? (crescent ? 0 : 1) : crescent ? 1 : 0;
  return `M${f(c)} ${f(c - r)}A${f(r)} ${f(r)} 0 0 ${limbSweep} ${f(c)} ${f(c + r)}A${f(rx)} ${f(r)} 0 0 ${termSweep} ${f(c)} ${f(c - r)}Z`;
}

/** Moon phase glyph: dim full disc + lit portion with a soft glow (mirrored in the southern hemisphere). */
export function MoonPhaseGlyph({
  phase,
  size = 56,
  southern = false,
  className,
  label,
}: {
  phase: number;
  size?: number;
  southern?: boolean;
  className?: string;
  label?: string;
}) {
  const uid = useSvgId();
  const d = moonLitPath(phase, 14, 12);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <radialGradient id={`${uid}-lit`} cx="42%" cy="38%" r="70%">
          <stop offset="0%" stopColor="#FFFDF4" />
          <stop offset="100%" stopColor="#D9D6CC" />
        </radialGradient>
      </defs>
      <circle cx={14} cy={14} r={12} fill="rgba(255,255,255,0.13)" />
      <circle cx={14} cy={14} r={12} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth={0.5} />
      {d && (
        <path
          d={d}
          fill={`url(#${uid}-lit)`}
          transform={southern ? 'translate(28 0) scale(-1 1)' : undefined}
          style={{ filter: 'drop-shadow(0 0 1.6px rgba(255,250,230,0.45))' }}
        />
      )}
    </svg>
  );
}

/** Teardrop used in precipitation rows / labels. */
export function DropletIcon({ size = 14, color = RAIN, className, label }: ColorIconProps) {
  return (
    <SvgShell size={size} className={className} label={label}>
      <path d={DROP_PATH} fill={color} />
    </SvgShell>
  );
}
