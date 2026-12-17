import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { DailyPoint, WeatherIconId } from '../types';
import { useApp } from '../state/AppContext';
import { compareModels, type CompareModelId } from '../services/weather';
import { formatPrecipTotal, roundTo5, toDisplayTemp, toDisplayWind, windUnitLabel } from '../utils/units';
import { formatLongDate, localDateIso, weekdayShort } from '../utils/time';
import { WeatherIcon } from './icons/WeatherIcons';
import { Sheet } from './Sheet';
import { GlassButton } from './sheetUi';

type CompareResult = Array<{ model: CompareModelId; label: string; days: DailyPoint[] }>;

const SHORT_LABEL: Record<CompareModelId, string> = {
  ecmwf_ifs: 'ECMWF',
  icon_seamless: 'ICON',
  gfs_seamless: 'GFS',
};

/** Compare Sources sheet (SPEC §5.4.3): ECMWF IFS vs DWD ICON vs NOAA GFS, Today + 4 days. */
export function CompareSourcesSheet() {
  const { sheet, closeSheet, locations, settings, nowMs } = useApp();
  const open = sheet?.kind === 'compare';
  const locationId = sheet?.kind === 'compare' ? sheet.locationId : '';
  const location = locations.find((l) => l.id === locationId);
  const [data, setData] = useState<CompareResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const lat = location?.lat;
  const lon = location?.lon;

  useEffect(() => {
    if (!open || lat == null || lon == null) return;
    const ctrl = new AbortController();
    setData(null);
    setLoading(true);
    setError(null);
    compareModels(lat, lon, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setData(res);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setError((err as Error)?.message || 'Could not load model comparison');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [open, lat, lon, reloadKey]);

  const retry = useCallback(() => setReloadKey((k) => k + 1), []);

  const u = settings.units;
  const models = data ?? [];
  const today = location ? localDateIso(nowMs, location.timezone) : null;
  // Dates come from the first model with data, starting from city-local today when present.
  const allDates = (models.find((m) => m.days.length > 0)?.days ?? []).map((d) => d.date);
  const dates = (today ? allDates.filter((d) => d >= today) : allDates).slice(0, 5);

  return (
    <Sheet
      open={open}
      onClose={closeSheet}
      title="Compare Models"
      subtitle={location ? `${location.name} · Today + 4 days` : undefined}
    >
      {!location ? (
        <p className="py-8 text-center text-[15px] text-white/70">Location not found.</p>
      ) : loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-12 text-white/70" role="status">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Loading 3 models…
        </div>
      ) : error && !data ? (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-[15px] text-white/80">{error}</p>
          <GlassButton onClick={retry}>
            <RefreshCw size={16} aria-hidden="true" /> Retry
          </GlassButton>
        </div>
      ) : (
        <div className="mt-1 flex flex-col gap-3">
          {dates.map((date) => (
            <section key={date} className="rounded-[16px] border border-white/[0.06] bg-white/[0.08] p-3" aria-label={formatLongDate(date)}>
              <h3 className="mb-2 flex items-baseline gap-2">
                <span className="text-[17px] font-semibold text-white">{date === today ? 'Today' : weekdayShort(date)}</span>
                <span className="text-[13px] text-white/65">{formatLongDate(date).split(', ')[1]}</span>
              </h3>
              <table className="w-full table-fixed border-collapse text-right tabular-nums">
                <thead>
                  <tr className="text-[12px] font-semibold tracking-[0.02em] text-white/65 uppercase">
                    <th scope="col" className="w-[26%] pb-1.5 text-left font-semibold">
                      <span className="sr-only">Metric</span>
                    </th>
                    {models.map((m) => (
                      <th key={m.model} scope="col" className="pb-1.5 font-semibold" title={m.label}>
                        {SHORT_LABEL[m.model] ?? m.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="text-[14px] text-white">
                  <tr>
                    <th scope="row" className="py-1 text-left text-[13px] font-medium text-white/65">
                      <span className="sr-only">Condition</span>
                    </th>
                    {models.map((m) => {
                      const d = m.days.find((x) => x.date === date);
                      return (
                        <td key={m.model} className="py-1">
                          {d ? (
                            <span className="inline-flex justify-end">
                              <WeatherIcon id={d.iconId as WeatherIconId} size={24} label={d.conditionLabel} />
                            </span>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                  <tr className="border-t border-white/8">
                    <th scope="row" className="py-1.5 text-left text-[13px] font-medium text-white/62">H / L</th>
                    {models.map((m) => {
                      const d = m.days.find((x) => x.date === date);
                      return (
                        <td key={m.model} className="py-1.5 whitespace-nowrap">
                          {d ? (
                            <>
                              {toDisplayTemp(d.tempMaxC, u.temperature)}°
                              <span className="text-white/65">/{toDisplayTemp(d.tempMinC, u.temperature)}°</span>
                            </>
                          ) : (
                            <span className="text-white/50">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  <tr className="border-t border-white/8">
                    <th scope="row" className="py-1.5 text-left text-[13px] font-medium text-white/62">Rain</th>
                    {models.map((m) => {
                      const d = m.days.find((x) => x.date === date);
                      const txt = d ? formatPrecipTotal(d.precipSumMm, u.precipitation) : null;
                      return (
                        <td key={m.model} className={`py-1.5 whitespace-nowrap ${d && d.precipSumMm < 0.2 ? 'text-white/62' : ''}`}>
                          {txt ?? <span className="text-white/40">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                  <tr className="border-t border-white/8">
                    <th scope="row" className="py-1.5 text-left text-[13px] font-medium text-white/62">Rain %</th>
                    {models.map((m) => {
                      const d = m.days.find((x) => x.date === date);
                      const pct = d?.precipProbMaxPct;
                      return (
                        <td key={m.model} className={`py-1.5 whitespace-nowrap ${pct ? 'text-[#54DFFF]' : 'text-white/62'}`}>
                          {pct == null ? '—' : `${roundTo5(pct)}%`}
                        </td>
                      );
                    })}
                  </tr>
                  <tr className="border-t border-white/8">
                    <th scope="row" className="py-1.5 text-left text-[13px] font-medium text-white/62">
                      Max Wind
                      <span className="block text-[12px] font-normal text-white/62">{windUnitLabel(u.wind)}</span>
                    </th>
                    {models.map((m) => {
                      const d = m.days.find((x) => x.date === date);
                      return (
                        <td key={m.model} className="py-1.5">
                          {d ? toDisplayWind(d.windSpeedMaxKmh, u.wind) : <span className="text-white/40">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </section>
          ))}
          <p className="px-1 text-[12px] leading-snug text-white/62">
            {models.map((m) => m.label).join(' · ')} — fetched in one Open-Meteo request (CC BY 4.0). Pick a favourite
            under Data Source.
          </p>
        </div>
      )}
    </Sheet>
  );
}
