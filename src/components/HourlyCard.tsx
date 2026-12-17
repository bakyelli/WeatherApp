import { memo, useId, useMemo, type Ref } from 'react';
import { Clock } from 'lucide-react';
import type { ForecastMode, NormalizedForecast, TimelineItem, UnitPreferences, WeatherIconId } from '../types';
import { buildHourlyTimeline, pastPoint } from '../utils/sunMoon';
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
        className="sticky z-20 flex h-16 items-center justify-between gap-2 rounded-t-[20px] border-[0.5px] border-b-0 border-white/[0.08] pb-2 pl-4 pr-4 pt-[14px] max-[389px]:pb-1 max-[389px]:pt-2"
        style={{ ...glass, top: 'var(--sticky-top, var(--collapsed-hero-h, 0px))' }}
      >
        <div className="relative h-full min-w-0 flex-1">
          <div
            className="absolute inset-0 flex flex-col justify-center"
            style={{ opacity: 'calc(1 - var(--hourly-stuck, 0))' }}
          >
            <h2 className="truncate text-[20px] font-semibold leading-[1.2] tracking-[-0.01em] text-white">{title}</h2>
            <p className="truncate text-[14px] font-normal leading-[1.25] text-white/[0.78] max-[389px]:line-clamp-2 max-[389px]:whitespace-normal max-[389px]:text-[13px] max-[389px]:leading-[1.15]">{subtitle}</p>
          </div>
          <div
            className="pointer-events-none absolute inset-0 flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold uppercase leading-[1.2] tracking-[0.03em] text-white/[0.62] max-[389px]:text-[12px] max-[389px]:tracking-[0.01em]"
            style={{ opacity: 'var(--hourly-stuck, 0)' }}
            aria-hidden="true"
          >
            <Clock size={14} strokeWidth={2.2} className="shrink-0" />
            <span className="min-w-0 truncate">Hourly Forecast</span>
          </div>
        </div>
        <ModeSwitcher mode={mode} onChange={onModeChange} />
      </header>

      <div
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
          style={{
            scrollbarWidth: 'none',
            overscrollBehaviorX: 'contain',
            touchAction: 'pan-x pan-y',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          {mode === 'conditions' && <ConditionsStrip items={withSun} units={units} onOpen={onOpenDay} />}
          {mode === 'precipitation' && <PrecipStrip items={plain} onOpen={onOpenDay} precipUnit={units.precipitation} />}
          {mode === 'wind' && <WindStrip items={withSun} forecast={forecast} nowMs={nowMs} units={units} onOpen={onOpenDay} />}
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

function TimeLabel({ text }: { text: string; now?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="absolute inset-x-0 top-2 h-5 whitespace-nowrap text-center text-[17px] font-semibold leading-5 text-white tabular-nums"
    >
      {text}
    </div>
  );
}

function ConditionsStrip({ items, units, onOpen }: { items: TimelineItem[]; units: UnitPreferences; onOpen: () => void }) {
  const pitch = useHourlyPitch();
  if (!items.length) return null;
  return (
    <div className="relative flex h-full" style={{ width: items.length * pitch }}>
      {items.map((it) => {
        const p = it.point;
        const isSun = it.kind !== 'hour';
        const pct = roundTo5(p.precipProbPct ?? 0);
        const showPct = !isSun && pct >= 30;
        const value = isSun ? (it.kind === 'sunrise' ? 'Sunrise' : 'Sunset') : `${toDisplayTemp(p.tempC, units.temperature)}°`;
        return (
          <button
            key={it.key}
            type="button"
            onClick={onOpen}
            className="relative h-full shrink-0 outline-none focus-visible:bg-white/10"
            style={{ width: pitch }}
            aria-label={`${it.label}: ${value}${showPct ? `, ${pct}% chance of precipitation` : ''}`}
          >
            <TimeLabel text={it.label} now={it.isNow} />
            <div
              className="absolute inset-x-0 flex flex-col items-center"
              style={{ top: showPct ? 50 : 57 }}
              aria-hidden="true"
            >
              {it.kind === 'sunrise' ? (
                <SunriseIcon size={28} />
              ) : it.kind === 'sunset' ? (
                <SunsetIcon size={28} />
              ) : (
                <WeatherIcon id={p.iconId as WeatherIconId} size={28} />
              )}
              {showPct && (
                <span className="mt-[1px] text-[12px] font-bold leading-[14px] text-[#54DFFF] tabular-nums">{pct}%</span>
              )}
            </div>
            <div
              className={`absolute inset-x-0 top-[116px] whitespace-nowrap text-center font-medium leading-[25px] text-white tabular-nums ${
                isSun ? 'text-[20px]' : 'text-[21px]'
              }`}
              aria-hidden="true"
            >
              {value}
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
}: {
  items: TimelineItem[];
  onOpen: () => void;
  precipUnit: UnitPreferences['precipitation'];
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
      {items.map((it) => {
        const p = it.point;
        const pct = roundTo5(p.precipProbPct ?? 0);
        const fill = precipHourlyFillPct(p.precipMm);
        const color = precipFillColor(p.precipMm, p.precipType === 'none' ? 'rain' : p.precipType);
        return (
          <button
            key={it.key}
            type="button"
            onClick={onOpen}
            className="relative h-full shrink-0 outline-none focus-visible:bg-white/10"
            style={{ width: pitch }}
            aria-label={`${it.label}: ${formatPrecipRate(p.precipMm, precipUnit)}, ${pct}% chance`}
          >
            <TimeLabel text={it.label} now={it.isNow} />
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
              aria-hidden="true"
              className="absolute inset-x-0 top-[123px] text-center text-[15px] font-medium leading-[18px] tabular-nums"
              style={{ color: pct > 0 ? '#54DFFF' : 'rgba(255,255,255,0.45)' }}
            >
              {pct}%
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
}: {
  items: TimelineItem[];
  forecast: NormalizedForecast;
  nowMs: number;
  units: UnitPreferences;
  onOpen: () => void;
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
        role="img"
        aria-label={`Wind speed and gusts for the next ${HOURS} hours`}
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
          <button
            key={it.key}
            type="button"
            onClick={onOpen}
            className="relative z-[1] h-full shrink-0 outline-none focus-visible:bg-white/10"
            style={{ width: pitch }}
            aria-label={
              isSun
                ? `${it.kind === 'sunrise' ? 'Sunrise' : 'Sunset'} at ${it.label}`
                : `${it.label}: ${speed} ${unit}, gusts ${gust} ${unit}`
            }
          >
            <span
              aria-hidden="true"
              className="absolute bottom-0 right-0 top-2 w-0"
              style={{ borderRight: '1px dashed rgba(255,255,255,0.24)' }}
            />
            <TimeLabel text={it.label} now={it.isNow} />
            {isSun ? (
              <>
                <div className="absolute inset-x-0 top-[58px] flex justify-center" aria-hidden="true">
                  {it.kind === 'sunrise' ? <SunriseIcon size={28} /> : <SunsetIcon size={28} />}
                </div>
                <span
                  aria-hidden="true"
                  className="absolute left-1/2 whitespace-nowrap rounded-[6px] px-[6px] py-[2px] text-[16px] font-medium leading-5 text-white"
                  style={{
                    top: pillY,
                    transform: 'translate(-50%, -50%)',
                    background: 'var(--card-tint-solid, #4A5568)',
                  }}
                >
                  {it.kind === 'sunrise' ? 'Sunrise' : 'Sunset'}
                </span>
              </>
            ) : (
              <>
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 top-[60px] text-center text-[21px] font-medium leading-[25px] text-white tabular-nums"
                >
                  {speed}
                </div>
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 top-[87px] whitespace-nowrap text-center text-[15px] font-medium leading-[18px] text-white/[0.76]"
                >
                  {unit}
                </div>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
