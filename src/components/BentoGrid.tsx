import { memo, useId, useMemo, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Droplets, Equal, Eye, Gauge, Leaf, Sun, Sunrise, Sunset, Thermometer, Wind } from 'lucide-react';
import type { NormalizedForecast, UnitPreferences } from '../types';
import { currentHourIndex } from '../utils/sunMoon';
import { formatLocalIsoTime, localNowIso, minutesOfDay } from '../utils/time';
import {
  compassLabel,
  distanceUnitLabel,
  pressureUnitLabel,
  toDisplayDistance,
  toDisplayPressure,
  toDisplayTemp,
  toDisplayWind,
  windUnitLabel,
} from '../utils/units';

interface BentoGridProps {
  forecast: NormalizedForecast;
  units: UnitPreferences;
  nowMs: number;
  countryCode?: string;
}

function Tile({ icon, title, children, label }: { icon: ReactNode; title: string; children: ReactNode; label?: string }) {
  return (
    <section className="weather-card flex min-h-[152px] min-w-0 flex-col px-4 py-3.5" aria-label={label ?? title}>
      <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase leading-[1.2] tracking-[0.03em] text-white/[0.62]">
        <span className="flex h-[14px] w-[14px] items-center justify-center" aria-hidden="true">
          {icon}
        </span>
        <span className="truncate">{title}</span>
      </div>
      <div className="mt-2 flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

const BigValue = ({ children }: { children: ReactNode }) => (
  <div className="text-[32px] font-medium leading-[1.1] tracking-[-0.01em] text-white tabular-nums">{children}</div>
);
const Caption = ({ children }: { children: ReactNode }) => (
  <p className="mt-auto pt-2 text-[13px] font-normal leading-[1.3] text-white/[0.86]">{children}</p>
);

function GradientBar({ gradient, pct }: { gradient: string; pct: number }) {
  return (
    <div className="relative mt-2 h-[5px] w-full rounded-full" style={{ background: gradient }} aria-hidden="true">
      <span
        className="absolute top-1/2 h-[9px] w-[9px] rounded-full bg-white"
        style={{
          left: `${Math.min(100, Math.max(0, pct))}%`,
          transform: 'translate(-50%, -50%)',
          boxShadow: '0 0 0 2px rgba(20, 26, 40, 0.55)',
        }}
      />
    </div>
  );
}

function uvLevel(uv: number): string {
  if (uv < 3) return 'Low';
  if (uv < 6) return 'Moderate';
  if (uv < 8) return 'High';
  if (uv < 11) return 'Very High';
  return 'Extreme';
}

function euAqiCategory(v: number): string {
  if (v <= 20) return 'Good';
  if (v <= 40) return 'Fair';
  if (v <= 60) return 'Moderate';
  if (v <= 80) return 'Poor';
  if (v <= 100) return 'Very Poor';
  return 'Extremely Poor';
}

function usAqiCategory(v: number): string {
  if (v <= 50) return 'Good';
  if (v <= 100) return 'Moderate';
  if (v <= 150) return 'Unhealthy for Sensitive Groups';
  if (v <= 200) return 'Unhealthy';
  if (v <= 300) return 'Very Unhealthy';
  return 'Hazardous';
}

/** Sun elevation proxy curve for the Sunrise/Sunset tile. */
function SunCurve({ sunriseMin, sunsetMin, nowMin }: { sunriseMin: number; sunsetMin: number; nowMin: number }) {
  const gid = `sun-${useId().replace(/:/g, '')}`;
  const W = 140;
  const H = 52;
  const horizon = 32;
  const amp = 22;
  const noon = (sunriseMin + sunsetMin) / 2;
  const base = Math.cos((2 * Math.PI * (sunriseMin - noon)) / 1440);
  const elev = (m: number) => Math.cos((2 * Math.PI * (m - noon)) / 1440) - base;
  const norm = Math.max(0.05, 1 - base);
  const yOf = (m: number) => horizon - (elev(m) / norm) * amp;
  const pts: string[] = [];
  for (let i = 0; i <= 48; i++) {
    const m = (i / 48) * 1440;
    pts.push(`${i === 0 ? 'M' : 'L'}${((m / 1440) * W).toFixed(2)} ${yOf(m).toFixed(2)}`);
  }
  const d = pts.join(' ');
  const sx = (nowMin / 1440) * W;
  const sy = yOf(nowMin);
  const up = sy <= horizon;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 h-[52px] w-full" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <clipPath id={`${gid}-above`}>
          <rect x="0" y="0" width={W} height={horizon} />
        </clipPath>
        <radialGradient id={`${gid}-glow`}>
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={d} fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="1.6" />
      <path d={d} fill="none" stroke="rgba(255,255,255,0.9)" strokeWidth="1.8" clipPath={`url(#${gid}-above)`} />
      <line x1="0" x2={W} y1={horizon} y2={horizon} stroke="rgba(255,255,255,0.4)" strokeWidth="0.8" />
      {up && <circle cx={sx} cy={sy} r="8" fill={`url(#${gid}-glow)`} />}
      <circle cx={sx} cy={sy} r="3.2" fill={up ? '#FFFFFF' : 'rgba(255,255,255,0.55)'} />
    </svg>
  );
}

function PressureGauge({ hPa, trend, display, unit }: { hPa: number; trend: 'rising' | 'steady' | 'falling' | null; display: string; unit: string }) {
  const C = 60;
  const R = 50;
  const ticks = 41;
  const frac = Math.min(1, Math.max(0, (hPa - 960) / 100));
  const valIdx = Math.round(frac * (ticks - 1));
  const lines: ReactNode[] = [];
  for (let t = 0; t < ticks; t++) {
    const a = ((150 + (t / (ticks - 1)) * 240) * Math.PI) / 180;
    const isVal = t === valIdx;
    const r0 = isVal ? R - 14 : R - 8;
    lines.push(
      <line
        key={t}
        x1={C + Math.cos(a) * r0}
        y1={C + Math.sin(a) * r0}
        x2={C + Math.cos(a) * R}
        y2={C + Math.sin(a) * R}
        stroke={isVal ? '#FFFFFF' : 'rgba(255,255,255,0.32)'}
        strokeWidth={isVal ? 3.2 : 1.4}
        strokeLinecap="round"
      />,
    );
  }
  const TrendIcon = trend === 'rising' ? ArrowUp : trend === 'falling' ? ArrowDown : Equal;
  return (
    <div className="relative mx-auto -mb-1 aspect-square w-full max-w-[124px]">
      <svg viewBox="0 0 120 120" className="h-full w-full" aria-hidden="true">
        {lines}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pt-1">
        <TrendIcon size={16} className="text-white/80" aria-hidden="true" />
        <span className="text-[20px] font-semibold leading-none text-white tabular-nums">{display}</span>
        <span className="text-[12px] font-medium text-white/70">{unit}</span>
      </div>
      <span className="absolute bottom-[10%] left-[14%] text-[12px] font-medium text-white/70">Low</span>
      <span className="absolute bottom-[10%] right-[12%] text-[12px] font-medium text-white/70">High</span>
    </div>
  );
}

function Compass({ dirDeg, speed, unit }: { dirDeg: number | null; speed: number; unit: string }) {
  const C = 60;
  const R = 52;
  const ticks: ReactNode[] = [];
  for (let d = 0; d < 360; d += 6) {
    const a = ((d - 90) * Math.PI) / 180;
    const major = d % 30 === 0;
    const r0 = major ? R - 6 : R - 4;
    if (d % 90 === 0) continue;
    ticks.push(
      <line
        key={d}
        x1={C + Math.cos(a) * r0}
        y1={C + Math.sin(a) * r0}
        x2={C + Math.cos(a) * R}
        y2={C + Math.sin(a) * R}
        stroke={major ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.28)'}
        strokeWidth={major ? 1.4 : 1}
      />,
    );
  }
  const letters: Array<[string, number]> = [
    ['N', 0],
    ['E', 90],
    ['S', 180],
    ['W', 270],
  ];
  // Arrow points downwind (tail at the direction the wind comes from).
  const rot = dirDeg == null ? null : (dirDeg + 180) % 360;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[124px]">
      <svg viewBox="0 0 120 120" className="h-full w-full" aria-hidden="true">
        {ticks}
        {letters.map(([l, d]) => {
          const a = ((d - 90) * Math.PI) / 180;
          return (
            <text
              key={l}
              x={C + Math.cos(a) * (R - 3)}
              y={C + Math.sin(a) * (R - 3)}
              fill={l === 'N' ? '#FFFFFF' : 'rgba(255,255,255,0.7)'}
              fontSize="12.5"
              fontWeight="600"
              textAnchor="middle"
              dominantBaseline="central"
            >
              {l}
            </text>
          );
        })}
        {rot != null && (
          <g transform={`rotate(${rot} ${C} ${C})`}>
            <line x1={C} y1={C + 40} x2={C} y2={C + 24} stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
            <line x1={C} y1={C - 24} x2={C} y2={C - 36} stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
            <path d={`M${C - 6} ${C - 30} L${C} ${C - 42} L${C + 6} ${C - 30} Z`} fill="#FFFFFF" />
            <circle cx={C} cy={C + 40} r="3.4" fill="none" stroke="#FFFFFF" strokeWidth="2" />
          </g>
        )}
        <circle cx={C} cy={C} r="21" fill="rgba(20, 26, 40, 0.55)" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[19px] font-semibold leading-none text-white tabular-nums">{speed}</span>
        <span className="text-[12px] font-medium leading-tight text-white/75">{unit}</span>
      </div>
    </div>
  );
}

/**
 * Below-the-map detail bento grid (spec §5.1.6): 2 cols phone / 3 cols tablet portrait /
 * 4 cols ≥1024px.
 */
export const BentoGrid = memo(function BentoGrid({ forecast, units, nowMs, countryCode }: BentoGridProps) {
  const tz = forecast.timezone;
  const tf = units.timeFormat;
  const cur = forecast.current;
  const nowIso = localNowIso(nowMs, tz);
  const ci = currentHourIndex(forecast, nowMs);
  const hourNow = ci >= 0 ? forecast.hourly[ci] : undefined;

  // --- UV
  const uvInfo = useMemo(() => {
    const raw = cur.uvIndex ?? hourNow?.uvIndex ?? null;
    if (raw == null) return null;
    const uv = Math.max(0, Math.round(raw));
    const today = nowIso.slice(0, 10);
    const nowHour = nowIso.slice(0, 13);
    let peak = uv;
    let peakTime: string | null = null;
    for (const h of forecast.hourly) {
      if (h.time.slice(0, 10) !== today || h.time.slice(0, 13) < nowHour || h.uvIndex == null) continue;
      const v = Math.round(h.uvIndex);
      if (v > peak) {
        peak = v;
        peakTime = h.time;
      }
    }
    let caption: string;
    if (peak < 3) caption = 'Low for the rest of the day.';
    else if (peakTime) caption = `Peak ${peak} at ${formatLocalIsoTime(peakTime, tf)}.`;
    else if (uv >= 3) caption = 'Decreasing for the rest of the day.';
    else caption = `${uvLevel(uv)} for the rest of the day.`;
    return { uv, caption };
  }, [cur.uvIndex, hourNow, nowIso, forecast.hourly, tf]);

  // --- Sunrise / sunset
  const sun = useMemo(() => {
    const d0 = forecast.daily[0];
    const d1 = forecast.daily[1];
    if (!d0 || !d0.sunrise || !d0.sunset) return null;
    let next: { kind: 'sunrise' | 'sunset'; iso: string };
    let other: { kind: 'sunrise' | 'sunset'; iso: string | null };
    if (nowIso < d0.sunrise) {
      next = { kind: 'sunrise', iso: d0.sunrise };
      other = { kind: 'sunset', iso: d0.sunset };
    } else if (nowIso < d0.sunset) {
      next = { kind: 'sunset', iso: d0.sunset };
      other = { kind: 'sunrise', iso: d1?.sunrise ?? null };
    } else {
      next = { kind: 'sunrise', iso: d1?.sunrise ?? d0.sunrise };
      other = { kind: 'sunset', iso: d1?.sunset ?? null };
    }
    return {
      next,
      other,
      sunriseMin: minutesOfDay(d0.sunrise),
      sunsetMin: minutesOfDay(d0.sunset),
      nowMin: minutesOfDay(nowIso),
    };
  }, [forecast.daily, nowIso]);

  // --- Feels like
  const feels = toDisplayTemp(cur.feelsLikeC, units.temperature);
  const feelsDiff = cur.feelsLikeC - cur.tempC;
  let feelsCaption = 'Similar to the actual temperature.';
  if (Math.abs(feelsDiff) >= 1.5) {
    if (feelsDiff < 0) feelsCaption = cur.windSpeedKmh >= 10 ? 'Wind is making it feel cooler.' : 'Feels cooler than the actual temperature.';
    else feelsCaption = (cur.humidityPct ?? 0) >= 55 ? 'Humidity is making it feel warmer.' : 'Feels warmer than the actual temperature.';
  }

  // --- Humidity
  const humidity = cur.humidityPct ?? hourNow?.humidityPct ?? null;
  const dew = cur.dewPointC ?? hourNow?.dewPointC ?? null;

  // --- Visibility
  const visKm = cur.visibilityKm ?? hourNow?.visibilityKm ?? null;
  let visCaption = 'Reduced visibility.';
  if (visKm != null) {
    if (visKm >= 30) visCaption = 'Perfectly clear view.';
    else if (visKm >= 10) visCaption = 'Clear view.';
    else if (visKm >= 4) visCaption = 'Light haze.';
  }

  // --- Pressure
  const hPa = cur.pressureHpa ?? hourNow?.pressureHpa ?? null;

  // --- Wind
  const wUnit = windUnitLabel(units.wind);
  const windDir = cur.windDirDeg ?? hourNow?.windDirDeg ?? null;

  // --- Air quality
  const aq = forecast.airQuality;
  const useUs = (countryCode ?? '').toUpperCase() === 'US';
  let aqi: { value: number; scale: 'US' | 'EU' } | null = null;
  if (aq) {
    if (useUs && aq.usAqi != null) aqi = { value: aq.usAqi, scale: 'US' };
    else if (aq.europeanAqi != null) aqi = { value: aq.europeanAqi, scale: 'EU' };
    else if (aq.usAqi != null) aqi = { value: aq.usAqi, scale: 'US' };
  }

  return (
    <div className="grid grid-cols-2 gap-[10px] min-[720px]:grid-cols-3 min-[1024px]:grid-cols-4">
      <Tile icon={<Sun size={14} strokeWidth={2.4} />} title="UV Index">
        {uvInfo ? (
          <>
            <BigValue>{uvInfo.uv}</BigValue>
            <div className="text-[20px] font-semibold leading-tight text-white">{uvLevel(uvInfo.uv)}</div>
            <GradientBar
              gradient="linear-gradient(90deg, #3EC14B 0%, #B5D334 25%, #F5D22B 40%, #F5A623 60%, #F25C3D 80%, #B04CE0 100%)"
              pct={(Math.min(11, uvInfo.uv) / 11) * 100}
            />
            <Caption>{uvInfo.caption}</Caption>
          </>
        ) : (
          <BigValue>—</BigValue>
        )}
      </Tile>

      <Tile
        icon={sun?.next.kind === 'sunrise' ? <Sunrise size={14} strokeWidth={2.4} /> : <Sunset size={14} strokeWidth={2.4} />}
        title={sun?.next.kind === 'sunrise' ? 'Sunrise' : 'Sunset'}
      >
        {sun ? (
          <>
            <BigValue>{formatLocalIsoTime(sun.next.iso, tf)}</BigValue>
            <SunCurve sunriseMin={sun.sunriseMin} sunsetMin={sun.sunsetMin} nowMin={sun.nowMin} />
            {sun.other.iso && (
              <Caption>
                {sun.other.kind === 'sunrise' ? 'Sunrise' : 'Sunset'}: {formatLocalIsoTime(sun.other.iso, tf)}
              </Caption>
            )}
          </>
        ) : (
          <>
            <BigValue>—</BigValue>
            <Caption>No sunrise or sunset today.</Caption>
          </>
        )}
      </Tile>

      <Tile icon={<Thermometer size={14} strokeWidth={2.4} />} title="Feels Like">
        <BigValue>{feels}°</BigValue>
        <Caption>{feelsCaption}</Caption>
      </Tile>

      <Tile icon={<Droplets size={14} strokeWidth={2.4} />} title="Humidity">
        <BigValue>{humidity != null ? `${Math.round(humidity)}%` : '—'}</BigValue>
        {dew != null && <Caption>The dew point is {toDisplayTemp(dew, units.temperature)}° right now.</Caption>}
      </Tile>

      <Tile icon={<Eye size={14} strokeWidth={2.4} />} title="Visibility">
        <BigValue>
          {visKm != null ? (
            <>
              {toDisplayDistance(visKm, units.distance)} <span className="text-[24px]">{distanceUnitLabel(units.distance)}</span>
            </>
          ) : (
            '—'
          )}
        </BigValue>
        {visKm != null && <Caption>{visCaption}</Caption>}
      </Tile>

      <Tile icon={<Gauge size={14} strokeWidth={2.4} />} title="Pressure">
        {hPa != null ? (
          <PressureGauge
            hPa={hPa}
            trend={cur.pressureTrend}
            display={String(toDisplayPressure(hPa, units.pressure))}
            unit={pressureUnitLabel(units.pressure)}
          />
        ) : (
          <BigValue>—</BigValue>
        )}
      </Tile>

      <Tile
        icon={<Wind size={14} strokeWidth={2.4} />}
        title="Wind"
        label={`Wind ${toDisplayWind(cur.windSpeedKmh, units.wind)} ${wUnit}${windDir != null ? ` from ${compassLabel(windDir)}` : ''}`}
      >
        <Compass dirDeg={windDir} speed={toDisplayWind(cur.windSpeedKmh, units.wind)} unit={wUnit} />
        <p className="mt-1 text-center text-[13px] text-white/[0.86] tabular-nums">
          Gusts: {toDisplayWind(Math.max(cur.windGustKmh, cur.windSpeedKmh), units.wind)} {wUnit}
        </p>
      </Tile>

      {aqi && (
        <Tile icon={<Leaf size={14} strokeWidth={2.4} />} title="Air Quality">
          <BigValue>{Math.round(aqi.value)}</BigValue>
          <div className="text-[17px] font-semibold leading-tight text-white">
            {aqi.scale === 'US' ? usAqiCategory(aqi.value) : euAqiCategory(aqi.value)}
          </div>
          <GradientBar
            gradient={
              aqi.scale === 'US'
                ? 'linear-gradient(90deg, #00E400 0%, #FFFF00 17%, #FF7E00 33%, #FF0000 50%, #8F3F97 67%, #7E0023 100%)'
                : 'linear-gradient(90deg, #50F0E6 0%, #50CCAA 20%, #F0E641 40%, #FF5050 60%, #960032 80%, #7D2181 100%)'
            }
            pct={(aqi.value / (aqi.scale === 'US' ? 300 : 120)) * 100}
          />
          <Caption>
            {aq?.pm25 != null ? `PM2.5: ${Math.round(aq.pm25)} µg/m³` : aqi.scale === 'US' ? 'US AQI' : 'European AQI'}
          </Caption>
        </Tile>
      )}
    </div>
  );
});
