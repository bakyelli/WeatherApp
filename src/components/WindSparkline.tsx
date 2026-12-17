import { useId } from 'react';
import { windToColor, type WindSparklineResult } from '../utils/forecastCharts';

/**
 * Vertical wind-speed color ramp (spec §4.6.3) as an SVG `<linearGradient>` in user space,
 * running from y = height (0 km/h) up to y = 0, so the stroke and gust band shift colour
 * smoothly upward as speed increases.
 */
export function WindGradientDef({
  id,
  height,
  scaleMax,
  bottomPad = 0,
  topPad = 0,
}: {
  id: string;
  height: number;
  scaleMax: number;
  /** px between y = height and the 0 km/h baseline. */
  bottomPad?: number;
  /** px between y = 0 and the scaleMax line. */
  topPad?: number;
}) {
  const steps = 10;
  const usable = Math.max(1, height - bottomPad - topPad);
  const stops = [];
  for (let k = 0; k <= steps; k++) {
    const v = (k / steps) * scaleMax;
    const offset = (bottomPad + (v / scaleMax) * usable) / height;
    stops.push(<stop key={k} offset={Math.min(1, Math.max(0, offset))} stopColor={windToColor(v)} />);
  }
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1={height} x2="0" y2="0">
      {stops}
    </linearGradient>
  );
}

interface WindSparklineProps {
  geo: WindSparklineResult;
  scaleMax: number;
  width?: number;
  height?: number;
  label?: string;
}

const W = 108;
const H = 28;
const PAD_Y = 3;

/**
 * 24-hour wind sparkline (108×28) for the 10-Day card Wind mode (spec §5.1.4 Mode C):
 * night/day/night bands, gust band + sustained line on the wind color ramp, and on Today a
 * dashed elapsed segment, white dot (no ring) and solid future segment.
 */
export function WindSparkline({ geo, scaleMax, width = W, height = H, label }: WindSparklineProps) {
  const gid = `wsg-${useId().replace(/:/g, '')}`;
  const sr = Math.min(1, Math.max(0, geo.sunriseFrac)) * width;
  const ss = Math.min(1, Math.max(0, geo.sunsetFrac)) * width;
  const isToday = geo.nowX != null;
  const nowY = isToday ? geo.nowY : null;
  const yOf = (v: number) => PAD_Y + (1 - Math.min(1, Math.max(0, v / scaleMax))) * (height - 2 * PAD_Y);
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="block shrink-0 overflow-hidden rounded-[4px]"
      style={{ borderRadius: 4 }}
    >
      <defs>
        <WindGradientDef id={gid} height={height} scaleMax={scaleMax} bottomPad={PAD_Y} topPad={PAD_Y} />
        <clipPath id={`${gid}-clip`}>
          <rect x="0" y="0" width={width} height={height} rx="4" ry="4" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${gid}-clip)`}>
        <rect x="0" y="0" width={Math.max(0, sr)} height={height} fill="rgba(0,0,0,0.20)" />
        <rect x={sr} y="0" width={Math.max(0, ss - sr)} height={height} fill="rgba(255,255,255,0.14)" />
        <rect x={ss} y="0" width={Math.max(0, width - ss)} height={height} fill="rgba(0,0,0,0.20)" />
        {!geo.hasHourly && (
          <>
            <rect
              x="0"
              width={width}
              y={yOf(geo.maxKmh)}
              height={Math.max(1, yOf(geo.minKmh) - yOf(geo.maxKmh))}
              fill={`url(#${gid})`}
              fillOpacity={0.36}
            />
            <line
              x1="0"
              x2={width}
              y1={yOf((geo.minKmh + geo.maxKmh) / 2)}
              y2={yOf((geo.minKmh + geo.maxKmh) / 2)}
              stroke={`url(#${gid})`}
              strokeWidth={2.2}
            />
          </>
        )}
        {geo.hasHourly && geo.gustBandPath && (
          <path d={geo.gustBandPath} fill={`url(#${gid})`} fillOpacity={0.36} stroke="none" />
        )}
        {!geo.hasHourly ? null : isToday ? (
          <>
            {geo.pastPath && (
              <path
                d={geo.pastPath}
                fill="none"
                stroke={`url(#${gid})`}
                strokeWidth={2.2}
                strokeDasharray="3.5 3"
                strokeLinecap="round"
              />
            )}
            {geo.futurePath && (
              <path
                d={geo.futurePath}
                fill="none"
                stroke={`url(#${gid})`}
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {nowY != null && <circle cx={geo.nowX as number} cy={nowY} r={2.4} fill="#FFFFFF" />}
          </>
        ) : (
          geo.speedPath && (
            <path
              d={geo.speedPath}
              fill="none"
              stroke={`url(#${gid})`}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )
        )}
      </g>
    </svg>
  );
}
