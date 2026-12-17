import { memo, useMemo } from 'react';
import type { ForecastMode, NormalizedForecast, UnitPreferences, WeatherIconId } from '../types';
import {
  dailyRanges,
  globalTempRange,
  precipBuckets,
  windScaleMax10d,
  windSparkline,
} from '../utils/forecastCharts';
import { formatPrecipTotal, roundTo5, toDisplayTemp, toDisplayWind, windUnitLabel } from '../utils/units';
import { weekdayShort } from '../utils/time';
import { WeatherIcon } from './icons/WeatherIcons';
import { TempRangeBar } from './TempRangeBar';
import { PrecipDayBars } from './PrecipDayBars';
import { WindSparkline } from './WindSparkline';

interface DailyCardProps {
  forecast: NormalizedForecast;
  mode: ForecastMode;
  nowMs: number;
  units: UnitPreferences;
  onOpenDay: (dayIndex: number) => void;
}

const HAIRLINE_SCALE = typeof window !== 'undefined' && window.devicePixelRatio >= 2 ? 'scaleY(0.5)' : undefined;

function Droplet() {
  return (
    <svg width="10" height="13" viewBox="0 0 10 13" aria-hidden="true" className="shrink-0">
      <path d="M5 0.6C5 0.6 0.6 5.6 0.6 8.4a4.4 4.4 0 0 0 8.8 0C9.4 5.6 5 0.6 5 0.6Z" fill="#54DFFF" />
    </svg>
  );
}

/**
 * Card 2 — 10-Day Forecast (spec §5.1.4). Starts directly with `Today`; rows are 62px in
 * Conditions mode and 50px in Precipitation & Wind modes.
 */
export const DailyCard = memo(function DailyCard({ forecast, mode, nowMs, units, onOpenDay }: DailyCardProps) {
  const days = forecast.daily.slice(0, 10);
  const ranges = useMemo(() => dailyRanges(forecast), [forecast]);
  const { globalMin, globalMax } = useMemo(() => globalTempRange(forecast), [forecast]);
  const windScale = useMemo(() => windScaleMax10d(forecast), [forecast]);
  const buckets = useMemo(
    () => (mode === 'precipitation' ? days.map((_, i) => precipBuckets(forecast, i, nowMs)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [forecast, nowMs, mode],
  );
  const sparks = useMemo(
    () =>
      mode === 'wind'
        ? days.map((_, i) => windSparkline(forecast, i, nowMs, { width: 108, height: 28, scaleMax: windScale }))
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [forecast, nowMs, mode, windScale],
  );

  const tU = units.temperature;
  const wU = windUnitLabel(units.wind);
  const rowH = mode === 'conditions' ? 62 : 50;
  // High-temp column hugs the widest label (+10px gap) so bars stay aligned and long.
  const highW = useMemo(() => {
    let chars = 1;
    for (const r of ranges.slice(0, 10)) chars = Math.max(chars, String(toDisplayTemp(r.maxC, tU)).length);
    return Math.ceil(10 + 8 + chars * 11.6);
  }, [ranges, tU]);

  return (
    <section className="weather-card overflow-hidden" aria-label="10-day forecast">
      <ul className="m-0 list-none p-0">
        {days.map((d, i) => {
          const label = i === 0 ? 'Today' : weekdayShort(d.date, forecast.timezone);
          const pct = roundTo5(d.precipProbMaxPct ?? 0);
          const r = ranges[i] ?? { minC: d.tempMinC, maxC: d.tempMaxC };
          const lo = toDisplayTemp(r.minC, tU);
          const hi = toDisplayTemp(r.maxC, tU);
          let aria = `${label}: ${d.conditionLabel}, low ${lo}°, high ${hi}°`;
          if (mode === 'precipitation') aria = `${label}: ${formatPrecipTotal(d.precipSumMm, units.precipitation)}, ${pct}% chance`;
          if (mode === 'wind')
            aria = `${label}: wind ${toDisplayWind(d.windSpeedMinKmh, units.wind)} to ${toDisplayWind(d.windSpeedMaxKmh, units.wind)} ${wU}`;
          return (
            <li key={d.date} className="relative">
              {i > 0 && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-4 right-4 top-0 h-px origin-top"
                  style={{ background: 'rgba(255,255,255,0.14)', transform: HAIRLINE_SCALE }}
                />
              )}
              <button
                type="button"
                onClick={() => onOpenDay(i)}
                aria-label={aria}
                className="flex w-full items-center pl-4 text-left outline-none transition-colors focus-visible:bg-white/10 active:bg-white/[0.06]"
                style={{ height: rowH, paddingRight: mode === 'conditions' ? 20 : 18 }}
              >
                {mode === 'conditions' && (
                  <>
                    <span className="w-[72px] shrink-0 truncate text-[20px] font-medium leading-[1.2] tracking-[-0.01em] text-white min-[390px]:w-[100px]">
                      {label}
                    </span>
                    <span className="flex w-[52px] shrink-0 flex-col items-center justify-center gap-[1px]">
                      <WeatherIcon id={d.iconId as WeatherIconId} size={26} />
                      {pct >= 30 && (
                        <span className="text-[13px] font-semibold leading-[1.1] text-[#54DFFF] tabular-nums">{pct}%</span>
                      )}
                    </span>
                    <span className="w-[50px] shrink-0 text-right text-[20px] font-medium leading-[1.2] text-white/[0.52] tabular-nums min-[390px]:w-[57px]">
                      {lo}°
                    </span>
                    <span className="ml-[13px] min-w-[40px] flex-1">
                      <TempRangeBar
                        lowC={r.minC}
                        highC={r.maxC}
                        globalMin={globalMin}
                        globalMax={globalMax}
                        currentC={i === 0 ? forecast.current.tempC : null}
                      />
                    </span>
                    <span
                      className="flex shrink-0 justify-end whitespace-nowrap text-[20px] font-medium leading-[1.2] text-white tabular-nums"
                      style={{ width: highW }}
                    >
                      {hi}°
                    </span>
                  </>
                )}

                {mode === 'precipitation' && buckets && (
                  <>
                    <span className="w-[60px] shrink-0 truncate text-[20px] font-medium leading-[1.2] tracking-[-0.01em] text-white min-[390px]:w-[80px]">
                      {label}
                    </span>
                    <PrecipDayBars buckets={buckets[i]} precipType={d.precipType} />
                    <span
                      className="min-w-0 flex-1 truncate text-right text-[17px] font-medium leading-[1.2] tabular-nums min-[390px]:text-[19px]"
                      style={{ color: d.precipSumMm < 0.2 ? 'rgba(255,255,255,0.45)' : '#FFFFFF' }}
                    >
                      {formatPrecipTotal(d.precipSumMm, units.precipitation)}
                    </span>
                    <span className="flex w-[68px] shrink-0 items-center justify-end gap-[3px] pl-1 min-[390px]:w-[86px]">
                      {pct > 0 && <Droplet />}
                      <span
                        className="text-[17px] font-medium leading-[1.2] tabular-nums min-[390px]:text-[19px]"
                        style={{ color: pct > 0 ? '#FFFFFF' : 'rgba(255,255,255,0.45)' }}
                      >
                        {pct}%
                      </span>
                    </span>
                  </>
                )}

                {mode === 'wind' && sparks && (
                  <>
                    <span className="w-[72px] shrink-0 truncate text-[20px] font-medium leading-[1.2] tracking-[-0.01em] text-white min-[390px]:w-[98px]">
                      {label}
                    </span>
                    <WindSparkline geo={sparks[i]} scaleMax={windScale} label={`${label} wind over 24 hours`} />
                    <span className="min-w-0 flex-1 truncate text-right text-[17px] font-medium leading-[1.2] text-white tabular-nums min-[390px]:text-[19px]">
                      {toDisplayWind(d.windSpeedMinKmh, units.wind)} - {toDisplayWind(d.windSpeedMaxKmh, units.wind)}{' '}
                      <span className="text-white/[0.62]">{wU}</span>
                    </span>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {days.length > 0 && days.length < 10 && (
        <p className="px-4 pb-3 pt-1 text-center text-[13px] text-white/55">
          Showing {days.length}-day horizon from {forecast.providerLabel}
        </p>
      )}
    </section>
  );
});
