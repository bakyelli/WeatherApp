import { memo, useCallback, useMemo, type KeyboardEvent } from 'react';
import type { ForecastMode, NormalizedForecast, UnitPreferences, WeatherIconId } from '../types';
import {
  dailyRanges,
  globalTempRange,
  precipBuckets,
  windScaleMax10d,
  windSparkline,
} from '../utils/forecastCharts';
import { formatPrecipTotal, roundTo5, toDisplayTemp, toDisplayWind, windUnitLabel } from '../utils/units';
import { formatLongDate, weekdayShort } from '../utils/time';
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

/**
 * Right-column font size by label length so long values (`100 - 120 km/h`, `123 mm`,
 * `1.25 in`) shrink a step instead of being ellipsized on 360–390px phones. Exported for tests.
 */
export function fitText(text: string, narrow = false): string {
  const n = text.length;
  if (n >= 15) return 'text-[14px] min-[390px]:text-[16px]';
  if (n >= 13) return 'text-[15px] min-[390px]:text-[17px]';
  if (narrow && n >= 7) return 'text-[14px] min-[390px]:text-[17px]';
  if (narrow && n >= 6) return 'text-[15px] min-[390px]:text-[18px]';
  return 'text-[17px] min-[390px]:text-[19px]';
}

const Sr = ({ children }: { children: string }) => <span className="sr-only">{children}</span>;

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
  const totalText = (mm: number) => formatPrecipTotal(mm, units.precipitation);
  const rowH = mode === 'conditions' ? 62 : 50;
  // High-temp column hugs the widest label (+10px gap) so bars stay aligned and long.
  const highW = useMemo(() => {
    let chars = 1;
    for (const r of ranges.slice(0, 10)) chars = Math.max(chars, String(toDisplayTemp(r.maxC, tU)).length);
    return Math.ceil(10 + 8 + chars * 11.6);
  }, [ranges, tU]);

  const onListKeyDown = useCallback((e: KeyboardEvent<HTMLUListElement>) => {
    const btns = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-day]'));
    const cur = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (cur < 0) return;
    let next = -1;
    if (e.key === 'ArrowDown') next = Math.min(btns.length - 1, cur + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, cur - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = btns.length - 1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    btns[next]?.focus();
    btns[next]?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  return (
    <section className="weather-card overflow-hidden" aria-label="10-day forecast">
      <ul className="m-0 list-none p-0" onKeyDown={onListKeyDown}>
        {days.map((d, i) => {
          const label = i === 0 ? 'Today' : weekdayShort(d.date, forecast.timezone);
          const pct = roundTo5(d.precipProbMaxPct ?? 0);
          const r = ranges[i] ?? { minC: d.tempMinC, maxC: d.tempMaxC };
          const lo = toDisplayTemp(r.minC, tU);
          const hi = toDisplayTemp(r.maxC, tU);
          const longDay = i === 0 ? 'Today' : formatLongDate(d.date);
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
                tabIndex={0}
                data-day={i}
                onClick={() => onOpenDay(i)}
                className={`flex w-full items-center pl-4 max-[389px]:px-3 text-left outline-none transition-colors focus-visible:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70 active:bg-white/[0.06] ${
                  mode === 'conditions' ? 'pr-5' : 'pr-[18px]'
                }`}
                style={{ height: rowH }}
              >
                {mode === 'conditions' && (
                  <>
                    <span className="w-[72px] shrink-0 truncate text-[21px] font-medium leading-[1.2] tracking-[-0.01em] text-white min-[390px]:w-[100px]">
                      <span aria-hidden="true">{label}</span>
                      <Sr>{`${longDay}, ${d.conditionLabel}`}</Sr>
                    </span>
                    <span className="flex w-[52px] shrink-0 flex-col items-center justify-center gap-[1px]">
                      <WeatherIcon id={d.iconId as WeatherIconId} size={26} />
                      {pct >= 30 && (
                        <span className="text-[15px] font-medium leading-[1.1] text-[#54DFFF] tabular-nums">
                          <Sr>{', '}</Sr>
                          {pct}%<Sr>{' chance of precipitation'}</Sr>
                        </span>
                      )}
                    </span>
                    <span className="w-[50px] shrink-0 text-right text-[20px] font-medium leading-[1.2] text-white/[0.52] tabular-nums min-[390px]:w-[57px]">
                      <Sr>{', low '}</Sr>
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
                      <Sr>{', high '}</Sr>
                      {hi}°
                    </span>
                  </>
                )}

                {mode === 'precipitation' && buckets && (
                  <>
                    <span className="w-[58px] shrink-0 truncate text-[19px] font-medium leading-[1.2] tracking-[-0.01em] text-white min-[390px]:w-[72px] min-[390px]:text-[21px]">
                      <span aria-hidden="true">{label}</span>
                      <Sr>{`${longDay}, precipitation `}</Sr>
                    </span>
                    <PrecipDayBars buckets={buckets[i]} precipType={d.precipType} />
                    <span
                      className={`min-w-0 flex-1 truncate pl-1.5 text-right font-medium leading-[1.2] tabular-nums min-[390px]:pl-2 ${fitText(totalText(d.precipSumMm), true)}`}
                      style={{ color: d.precipSumMm < 0.2 ? 'rgba(255,255,255,0.62)' : '#FFFFFF' }}
                    >
                      {totalText(d.precipSumMm)}
                    </span>
                    <span className="flex w-[60px] shrink-0 items-center justify-end gap-[3px] pl-1 min-[390px]:w-[68px]">
                      {pct > 0 && <Droplet />}
                      <span
                        className="text-[16px] font-medium leading-[1.2] tabular-nums min-[390px]:text-[19px]"
                        style={{ color: pct > 0 ? '#FFFFFF' : 'rgba(255,255,255,0.62)' }}
                      >
                        <Sr>{', '}</Sr>
                        {pct}%<Sr>{' chance'}</Sr>
                      </span>
                    </span>
                  </>
                )}

                {mode === 'wind' && sparks && (
                  <>
                    <span className="w-[64px] shrink-0 truncate text-[21px] font-medium leading-[1.2] tracking-[-0.01em] text-white min-[390px]:w-[72px] min-[412px]:w-[84px]">
                      <span aria-hidden="true">{label}</span>
                      <Sr>{`${longDay}, wind `}</Sr>
                    </span>
                    <WindSparkline geo={sparks[i]} scaleMax={windScale} />
                    <span
                      className={`min-w-0 flex-1 truncate pl-2 text-right font-medium leading-[1.2] text-white tabular-nums ${fitText(
                        `${toDisplayWind(d.windSpeedMinKmh, units.wind)} - ${toDisplayWind(d.windSpeedMaxKmh, units.wind)} ${wU}`,
                      )}`}
                    >
                      {toDisplayWind(d.windSpeedMinKmh, units.wind)} - {toDisplayWind(d.windSpeedMaxKmh, units.wind)}{' '}
                      <span className="text-white/[0.62]">{wU}</span>
                      <Sr>{`, gusts up to ${toDisplayWind(d.windGustMaxKmh, units.wind)} ${wU}`}</Sr>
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
