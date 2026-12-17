import { dotPct, tempBarSlice, tempGradientCss } from '../utils/forecastCharts';

interface TempRangeBarProps {
  lowC: number;
  highC: number;
  globalMin: number;
  globalMax: number;
  /** When set (Today row), renders the white "now" dot at this temperature. */
  currentC?: number | null;
  className?: string;
}

/**
 * 10-Day temperature range capsule on the absolute °C color scale (spec §4.6.1, §5.1.4).
 * Track 6px tall; capsule absolutely positioned by global min/max slicing.
 */
export function TempRangeBar({ lowC, highC, globalMin, globalMax, currentC, className = '' }: TempRangeBarProps) {
  const { leftPct, widthPct } = tempBarSlice(lowC, highC, globalMin, globalMax);
  const showDot = currentC != null && Number.isFinite(currentC);
  const dot = showDot ? dotPct(currentC as number, globalMin, globalMax) : 0;
  return (
    <div
      className={`relative h-[6px] w-full rounded-full ${className}`}
      style={{ background: 'rgba(8, 12, 24, 0.24)' }}
      aria-hidden="true"
    >
      <div
        className="absolute top-0 h-full rounded-full"
        style={{
          left: `${leftPct}%`,
          width: `${widthPct}%`,
          background: tempGradientCss(lowC, highC),
        }}
      />
      {showDot && (
        <div
          className="absolute top-1/2 h-[6px] w-[6px] rounded-full bg-white"
          style={{
            left: `${Math.min(100, Math.max(0, dot))}%`,
            transform: 'translate(-50%, -50%)',
            // A gap in the card colour around the dot (IMG_0088), not a dark target ring.
            boxShadow: '0 0 0 2px var(--card-tint-solid, rgba(42, 52, 68, 0.88))',
          }}
        />
      )}
    </div>
  );
}
