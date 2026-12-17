import type { PrecipType } from '../types';
import { precipFillColor, type PrecipBucket } from '../utils/forecastCharts';

interface PrecipDayBarsProps {
  buckets: PrecipBucket[];
  precipType: PrecipType;
  label?: string;
}

/**
 * 12 two-hour precipitation capsules (6×28px, 3px gap = 105px) with daylight shading,
 * white outline on Today's current bucket and bottom-anchored fill (spec §5.1.4 Mode B).
 */
export function PrecipDayBars({ buckets, precipType, label }: PrecipDayBarsProps) {
  return (
    <div
      className="flex h-[28px] w-[105px] shrink-0 items-end gap-[3px]"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {buckets.slice(0, 12).map((b, k) => (
        <div
          key={k}
          className="relative h-[28px] w-[6px] overflow-hidden rounded-[3px]"
          style={{
            background: b.isDay ? 'rgba(255, 255, 255, 0.24)' : 'rgba(8, 12, 28, 0.28)',
            boxShadow: b.isCurrent ? 'inset 0 0 0 1.25px #FFFFFF' : undefined,
          }}
        >
          {b.heightPx > 0 && (
            <div
              className="absolute bottom-0 left-0 right-0"
              style={{
                height: `${Math.min(28, b.heightPx)}px`,
                background: precipFillColor(b.sumMm / 2, precipType === 'none' ? 'rain' : precipType),
                borderTopLeftRadius: 1.5,
                borderTopRightRadius: 1.5,
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
}
