import { memo, useCallback, useEffect, useId, useMemo, useState, type KeyboardEvent, type Ref } from 'react';
import { Clock } from 'lucide-react';
import type { ForecastMode, NormalizedForecast, TimelineItem, UnitPreferences, WeatherIconId } from '../types';
import { buildHourlyTimeline, pastPoint } from '../utils/sunMoon';
import { describeWeather } from '../utils/wmo';
import { hourlyWindChart, precipFillColor, precipHourlyFillPct } from '../utils/forecastCharts';
import { formatPrecipRate, roundTo5, toDisplayTemp, toDisplayWind, windUnitLabel } from '../utils/units';
import { SunriseIcon, SunsetIcon, WeatherIcon } from './icons/WeatherIcons';
import { ModeSwitcher } from './ModeSwitcher';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { WindGradientDef } from './WindSparkline';

/** Column pitch on the 428px reference viewport (spec §4.2). */
export const HOURLY_PITCH = 73;
/** Compact phones (< 390px) tighten the slot to 68px (spec §3.1). */
export const HOURLY_PITCH_COMPACT = 68;

function useHourlyPitch(): number {
  return useMediaQuery('(max-width: 389.98px)') ? HOURLY_PITCH_COMPACT : HOURLY_PITCH;
}
/** Hourly glyph box: SF-proportioned cloud lands at ≈31×20 css like IMG_0088 (fidelity F2). */
const HOURLY_ICON = 34;
const BODY_H = 156; // header 64 + body 156 = 220px, identical in all 3 modes
const CHART_H = 70;
const CHART_TOP_PAD = 6;
const HOURS = 24;

interface HourlyCardProps {
  forecast: NormalizedForecast;
  mode: ForecastMode;
  onModeChange: (m: ForecastMode) => void;
  nowMs: number;
  units: UnitPreferences;
  onOpenDay: () => void;
  cardRef?: Ref<HTMLElement>;
}

const glass = {
  background: 'var(--card-tint, rgba(40, 52, 72, 0.38))',
  WebkitBackdropFilter: 'blur(28px) saturate(135%)',
  backdropFilter: 'blur(28px) saturate(135%)',
} as const;

function precipSubtitle(items: TimelineItem[]): string {
  let rain = 0;
  let snow = 0;
  let mixed = 0;
  for (const it of items) {
    const p = it.point;
    if (!(p.precipMm > 0) && !((p.precipProbPct ?? 0) >= 30)) continue;
    if (p.precipType === 'snow') snow++;
    else if (p.precipType === 'mixed') mixed++;
    else if (p.precipType === 'rain') rain++;
  }
  if (snow > rain && snow >= mixed) return 'Intensity • Chance of Snow';
  if (mixed > rain && mixed > snow) return 'Intensity • Chance of Precipitation';
  return 'Intensity • Chance of Rain';
}

/**
 * Card 1 — Hourly Forecast (spec §5.1.3): sticky collapsing header with the 3-segment switcher
 * and a horizontally scrollable strip in Conditions / Precipitation / Wind modes.
 */
export const HourlyCard = memo(function HourlyCard({
  forecast,
  mode,
  onModeChange,
  nowMs,
  units,
  onOpenDay,
  cardRef,
}: HourlyCardProps) {
  const tf = units.timeFormat;
  const withSun = useMemo(
    () => buildHourlyTimeline(forecast, nowMs, { spliceSunEvents: true, hours: HOURS, timeFormat: tf }),
    [forecast, nowMs, tf],
  );
  const plain = useMemo(
    () => buildHourlyTimeline(forecast, nowMs, { spliceSunEvents: false, hours: HOURS, timeFormat: tf }),
    [forecast, nowMs, tf],
  );

  let title = 'Conditions';
  let subtitle = `Temperature (°${units.temperature})`;
  if (mode === 'precipitation') {
    title = 'Precipitation';
    subtitle = precipSubtitle(plain);
  } else if (mode === 'wind') {
    title = 'Wind';
    subtitle = `Speed (${windUnitLabel(units.wind)}) • Gusts`;
  }

  // Keyboard: the strip is ONE tab stop (roving tabindex); ←/→/Home/End move between hours,
  // Enter/Space open the day sheet. Focus scrolls the column into view.
  const [focusIdx, setFocusIdx] = useState(0);
  useEffect(() => setFocusIdx(0), [mode]);
  const roving = useMemo(() => ({ focusIdx, setFocusIdx }), [focusIdx]);
  const onStripKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    const btns = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-col]'));
    const cur = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (cur < 0) return;
    const next = rovingNext(e.key, cur, btns.length);
    if (next == null) return;
    e.preventDefault();
    e.stopPropagation();
    setFocusIdx(next);
    btns[next]?.focus();
    btns[next]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, []);

  return (
    <section
      ref={cardRef}
      className="relative rounded-[20px]"
      // overflow: clip (not a scroll container, so the sticky header keeps working) clips the
      // pinned header to the card's rounded rect as the card leaves under the collapsed hero.
      style={{ overflow: 'clip' }}
      aria-label="Hourly forecast"
    >
      <header
        data-glass="sticky"
        className="sticky z-20 flex h-16 items-center justify-between gap-2 rounded-t-[20px] border-[0.5px] border-b-0 border-white/[0.08] pb-2 pl-4 pr-4 pt-[14px] max-[389px]:gap-1.5 max-[389px]:px-3 max-[389px]:pb-1 max-[389px]:pt-2"
        style={{ ...glass, top: 'var(--sticky-top, var(--collapsed-hero-h, 0px))', opacity: 'var(--hourly-exit-o, 1)' }}
      >
        <div className="relative h-full min-w-0 flex-1">
          <div
            className="absolute inset-0 flex flex-col justify-center"
            style={{ opacity: 'clamp(0, calc(1 - var(--hourly-stuck, 0) * 2), 1)' }}
          >
            <h2 className="truncate text-[21px] font-semibold leading-[1.2] tracking-[-0.01em] text-white max-[389px]:text-[19px]">{title}</h2>
            <p className="truncate text-[12px] font-normal leading-[1.25] text-white/[0.78] min-[390px]:text-[13px] min-[412px]:text-[14.5px] min-[428px]:text-[16px]">{subtitle}</p>
          </div>
          <div
            className="pointer-events-none absolute inset-0 flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold uppercase leading-[1.2] tracking-[0.03em] text-white/[0.62] max-[389px]:text-[12px] max-[389px]:tracking-[0.01em]"
            style={{ opacity: 'clamp(0, calc(var(--hourly-stuck, 0) * 2 - 1), 1)' }}
            aria-hidden="true"
          >
            <Clock size={14} strokeWidth={2.2} className="shrink-0" />
            <span className="min-w-0 truncate">Hourly Forecast</span>
          </div>
        </div>
        <ModeSwitcher mode={mode} onChange={onModeChange} />
      </header>

      <div
        data-glass="hourly-body"
        className="relative overflow-hidden rounded-b-[20px] border-[0.5px] border-t-0 border-white/[0.08]"
        style={{
          ...glass,
          height: BODY_H,
          // While the header is stuck, clip the strip where it slides beneath the header so
          // hourly numbers never show through it (IMG_0094).
          clipPath: `inset(min(var(--hourly-clip, 0px), ${BODY_H}px) 0 0 0 round 0 0 20px 20px)`,
        }}
      >
        <div
          className="hourly-strip h-full overflow-x-auto overflow-y-hidden [&::-webkit-scrollbar]:hidden"
          data-no-pager="true"
          data-no-ptr="true"
          role="group"
          aria-label={`${title}, next ${HOURS} hours. Use the arrow keys to move between hours.`}
          onKeyDown={onStripKeyDown}
          style={{
            scrollbarWidth: 'none',
            overscrollBehaviorX: 'contain',
            touchAction: 'pan-x pan-y',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          {mode === 'conditions' && <ConditionsStrip items={withSun} units={units} onOpen={onOpenDay} roving={roving} />}
          {mode === 'precipitation' && <PrecipStrip items={plain} onOpen={onOpenDay} precipUnit={units.precipitation} roving={roving} />}
          {mode === 'wind' && <WindStrip items={withSun} forecast={forecast} nowMs={nowMs} units={units} onOpen={onOpenDay} roving={roving} />}
          {withSun.length === 0 && (
            <div className="flex h-full items-center justify-center px-4 text-[15px] text-white/60">
              Hourly forecast unavailable
            </div>
          )}
        </div>
      </div>
    </section>
  );
});

interface Roving {
  focusIdx: number;
  setFocusIdx: (i: number) => void;
}

/** Pure: next column index for a roving-tabindex key, or null when the key isn't handled. */
export function rovingNext(key: string, cur: number, n: number): number | null {
  if (n <= 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return Math.min(n - 1, cur + 1);
  if (key === 'ArrowLeft' || key === 'ArrowUp') return Math.max(0, cur - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return null;
}

/** Column button props shared by the three strips (roving tabindex + visible focus ring). */
function colProps(i: number, n: number, roving: Roving, pitch: number | undefined, onOpen: () => void) {
  const active = Math.min(roving.focusIdx, n - 1);
  return {
    type: 'button' as const,
    'data-col': i,
    tabIndex: i === active ? 0 : -1,
    onFocus: () => roving.setFocusIdx(i),
    onClick: onOpen,
    style: pitch != null ? { width: pitch } : undefined,
  };
}

const COL_CLASS =
  'relative h-full shrink-0 rounded-[14px] outline-none focus-visible:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70';

const Sr = ({ children }: { children: string }) => <span className="sr-only">{children}</span>;

/** Hourly time label: 21px/600 like IMG_0088; long 12-hour sun times (`4:36 PM`) step down to fit the column. */
export function timeLabelClass(text: string): string {
  if (text.length > 5) return 'text-[16px] max-[389px]:text-[15px]';
  return 'text-[21px] max-[389px]:text-[19px]';
}

function TimeLabel({ text }: { text: string; now?: boolean }) {
  return (
    <div
      className={`absolute inset-x-0 top-[7px] flex h-6 items-center justify-center whitespace-nowrap font-semibold leading-6 text-white tabular-nums ${timeLabelClass(text)}`}
    >
      {text}
    </div>
  );
}

function ConditionsStrip({ items, units, onOpen, roving }: { items: TimelineItem[]; units: UnitPreferences; onOpen: () => void; roving: Roving }) {
  if (!items.length) return null;
  // Frame an integer number of even columns (5 on phones, 9 on tablet portrait, 10 on wide) so
  // column N+1 (e.g. "Sunset" / "16:35") is never sliced mid-character at the right edge (F4.2).
  const condCol = 'w-1/5 min-w-[64px] min-[560px]:w-[12.5%] min-[720px]:w-[calc(100%/9)] min-[1024px]:w-[10%]';
  return (
    <div className="relative flex h-full w-full">
      {items.map((it, i) => {
        const p = it.point;
        const isSun = it.kind !== 'hour';
        const pct = roundTo5(p.precipProbPct ?? 0);
        const showPct = !isSun && pct >= 30;
        const value = isSun ? (it.kind === 'sunrise' ? 'Sunrise' : 'Sunset') : `${toDisplayTemp(p.tempC, units.temperature)}°`;
        return (
          <button key={it.key} className={`${COL_CLASS} ${condCol}`} {...colProps(i, items.length, roving, undefined, onOpen)}>
            <TimeLabel text={it.label} now={it.isNow} />
            {!isSun && <Sr>{`, ${describeWeather(p.weatherCode, p.isDay, p.cloudCoverPct).label}, `}</Sr>}
            <div className="absolute inset-x-0 flex flex-col items-center" style={{ top: showPct ? 46 : 53 }}>
              {it.kind === 'sunrise' ? (
                <SunriseIcon size={HOURLY_ICON} />
              ) : it.kind === 'sunset' ? (
                <SunsetIcon size={HOURLY_ICON} />
              ) : (
                <WeatherIcon id={p.iconId as WeatherIconId} size={HOURLY_ICON} />
              )}
              {showPct && (
                <span className="mt-[1px] text-[12px] font-bold leading-[14px] text-[#54DFFF] tabular-nums">
                  {pct}%<Sr>{' chance of precipitation, '}</Sr>
                </span>
              )}
            </div>
            <div
              className={`absolute inset-x-0 top-[116px] whitespace-nowrap text-center font-medium leading-[25px] text-white tabular-nums ${
                isSun ? 'text-[19px] max-[389px]:text-[17px]' : 'text-[21px] max-[389px]:text-[19px]'
              }`}
            >
              {isSun ? ` ${value}` : value}
            </div>
          </button>
        );
      })}
    </div>
  );
}

function PrecipStrip({
  items,
  onOpen,
  precipUnit,
  roving,
}: {
  items: TimelineItem[];
  onOpen: () => void;
  precipUnit: UnitPreferences['precipitation'];
  roving: Roving;
}) {
  const pitch = useHourlyPitch();
  if (!items.length) return null;
  return (
    <div className="relative flex h-full" style={{ width: items.length * pitch }}>
      {/* full-width dotted baseline right below the tracks */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-[116px] h-0"
        style={{ borderTop: '1px dotted rgba(255,255,255,0.34)' }}
      />
      {items.map((it, i) => {
        const p = it.point;
        const pct = roundTo5(p.precipProbPct ?? 0);
        const fill = precipHourlyFillPct(p.precipMm);
        const color = precipFillColor(p.precipMm, p.precipType === 'none' ? 'rain' : p.precipType);
        return (
          <button key={it.key} className={COL_CLASS} {...colProps(i, items.length, roving, pitch, onOpen)}>
            <TimeLabel text={it.label} now={it.isNow} />
            <Sr>{`, ${formatPrecipRate(p.precipMm, precipUnit)}, `}</Sr>
            <div
              aria-hidden="true"
              className="absolute left-1/2 top-[36px] h-[72px] w-[44px] -translate-x-1/2 overflow-hidden rounded-[7px]"
              style={{ background: 'rgba(8, 12, 28, 0.22)' }}
            >
              <div className="absolute inset-x-0 top-[33.3%] h-0" style={{ borderTop: '1px dashed rgba(255,255,255,0.28)' }} />
              <div className="absolute inset-x-0 top-[66.6%] h-0" style={{ borderTop: '1px dashed rgba(255,255,255,0.28)' }} />
              {fill > 0 && (
                <div
                  className="absolute inset-x-0 bottom-0 rounded-t-[3px]"
                  style={{ height: `${fill}%`, background: color }}
                />
              )}
            </div>
            <div
              className="absolute inset-x-0 top-[123px] text-center text-[15px] font-medium leading-[18px] tabular-nums"
              style={{ color: pct > 0 ? '#54DFFF' : 'rgba(255,255,255,0.62)' }}
            >
              {pct}%<Sr>{' chance'}</Sr>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function WindStrip({
  items,
  forecast,
  nowMs,
  units,
  onOpen,
  roving,
}: {
  items: TimelineItem[];
  forecast: NormalizedForecast;
  nowMs: number;
  units: UnitPreferences;
  onOpen: () => void;
  roving: Roving;
}) {
  const gid = `hwg-${useId().replace(/:/g, '')}`;
  const pitch = useHourlyPitch();
  const chart = useMemo(
    () => hourlyWindChart(items, pastPoint(forecast, nowMs), { pitch, height: CHART_H, topPad: CHART_TOP_PAD }),
    [items, forecast, nowMs, pitch],
  );
  if (!items.length) return null;
  const unit = windUnitLabel(units.wind);
  const chartTop = BODY_H - CHART_H;
  return (
    <div className="relative flex h-full" style={{ width: items.length * pitch }}>
      <svg
        className="pointer-events-none absolute bottom-0 left-0"
        width={chart.width}
        height={CHART_H}
        viewBox={`0 0 ${chart.width} ${CHART_H}`}
        aria-hidden="true"
      >
        <defs>
          <WindGradientDef
            id={gid}
            height={CHART_H}
            scaleMax={chart.scaleMax}
            bottomPad={CHART_H - chart.gradientY1}
            topPad={chart.gradientY2}
          />
        </defs>
        <path d={chart.areaPath} fill="rgba(0, 185, 205, 0.16)" />
        <path d={chart.gustPath} fill={`url(#${gid})`} fillOpacity={0.36} />
        <path
          d={chart.pastPath}
          fill="none"
          stroke={`url(#${gid})`}
          strokeWidth={3.2}
          strokeDasharray="7 7"
          strokeLinecap="round"
        />
        <path
          d={chart.futurePath}
          fill="none"
          stroke={`url(#${gid})`}
          strokeWidth={3.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={chart.nowX} cy={chart.nowY} r={4.5} fill="#0A0D14" />
        <circle cx={chart.nowX} cy={chart.nowY} r={2.6} fill="#FFFFFF" />
      </svg>
      {items.map((it, i) => {
        const p = it.point;
        const isSun = it.kind !== 'hour';
        const speed = toDisplayWind(p.windSpeedKmh, units.wind);
        const gust = toDisplayWind(p.windGustKmh, units.wind);
        // Pill (24px tall) centred on the line, clamped to stay fully inside the card.
        const pillY = chartTop + Math.min(chart.itemY[i] ?? CHART_H, CHART_H - 12 - 6);
        return (
          <button key={it.key} className={`${COL_CLASS} z-[1]`} {...colProps(i, items.length, roving, pitch, onOpen)}>
            <span
              aria-hidden="true"
              className="absolute bottom-0 right-0 top-2 w-0"
              style={{ borderRight: '1px dashed rgba(255,255,255,0.24)' }}
            />
            <TimeLabel text={it.label} now={it.isNow} />
            {isSun ? (
              <>
                <div className="absolute inset-x-0 top-[56px] flex justify-center" aria-hidden="true">
                  {it.kind === 'sunrise' ? <SunriseIcon size={HOURLY_ICON} /> : <SunsetIcon size={HOURLY_ICON} />}
                </div>
                <span
                  className="absolute left-1/2 whitespace-nowrap rounded-[6px] px-[6px] py-[2px] text-[16px] font-medium leading-5 text-white max-[389px]:px-[4px] max-[389px]:text-[14px]"
                  style={{
                    top: pillY,
                    transform: 'translate(-50%, -50%)',
                    background: 'var(--card-tint-solid, #4A5568)',
                  }}
                >
                  {it.kind === 'sunrise' ? ' Sunrise' : ' Sunset'}
                </span>
              </>
            ) : (
              <>
                <Sr>{', '}</Sr>
                <div className="absolute inset-x-0 top-[60px] text-center text-[21px] font-medium leading-[25px] text-white tabular-nums">
                  {speed}
                </div>
                <div className="absolute inset-x-0 top-[87px] whitespace-nowrap text-center text-[15px] font-medium leading-[18px] text-white/[0.76]">
                  {` ${unit}`}
                </div>
                <Sr>{`, gusts ${gust} ${unit}`}</Sr>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
