/**
 * Embedded map preview card (spec §5.1.5, IMG_0089 / IMG_0094).
 *
 * Leaflet + its CSS + tiles are only requested once the card is within 300px of
 * the viewport. The map itself is non-interactive (pointer-events: none) so it
 * never traps vertical scrolling or the horizontal city pager; the whole card is
 * a button that opens the fullscreen map preset to the matching layer.
 */
import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Umbrella, Wind } from 'lucide-react';
import type { AppLocation, ForecastMode, NormalizedForecast } from '../types';
import { useApp } from '../state/AppContext';
import { toDisplayTemp } from '../utils/units';

const WeatherMap = lazy(() => import('./map/WeatherMap'));

export interface MapPreviewCardProps {
  location: AppLocation;
  forecast: NormalizedForecast | null;
  mode: ForecastMode;
  /** Omit for a non-interactive card (e.g. City Preview sheet). */
  onOpen?: () => void;
}

function MapPreviewCardImpl({ location, forecast, mode, onOpen: onOpenProp }: MapPreviewCardProps) {
  const { settings } = useApp();
  // Latest onOpen without making the callback identity a re-render trigger.
  const onOpenRef = useRef(onOpenProp);
  onOpenRef.current = onOpenProp;
  const onOpen = useCallback(() => onOpenRef.current?.(), []);
  const interactive = !!onOpenProp;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const layer = mode === 'wind' ? 'wind' : 'precipitation';

  // Mount gate: within 300px of the viewport (sticky once true).
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      setOnScreen(true);
      return;
    }
    const nearObs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          nearObs.disconnect();
        }
      },
      { rootMargin: '300px 0px 300px 0px' },
    );
    // Animation gate: actually visible (pauses wind particles when scrolled away).
    const visObs = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      if (e) setOnScreen(e.isIntersecting);
    });
    nearObs.observe(el);
    visObs.observe(el);
    return () => {
      nearObs.disconnect();
      visObs.disconnect();
    };
  }, []);

  const tempC = forecast?.current.tempC;
  const tempLabel =
    typeof tempC === 'number' ? `${toDisplayTemp(tempC, settings.units.temperature)}°` : '--';
  const title = layer === 'wind' ? 'WIND MAP' : 'PRECIPITATION';
  const Icon = layer === 'wind' ? Wind : Umbrella;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen();
    }
  };

  return (
    <div
      ref={rootRef}
      {...(interactive
        ? {
            role: 'button',
            tabIndex: 0,
            onClick: onOpen,
            onKeyDown,
            'aria-label': `Open ${layer === 'wind' ? 'wind' : 'precipitation'} map for ${location.name}`,
          }
        : {})}
      className={`weather-card block w-full select-none text-left outline-none ${
        interactive ? 'cursor-pointer focus-visible:ring-2 focus-visible:ring-white/60 active:opacity-90' : ''
      }`}
    >
      <div
        className="flex items-center gap-[6px] px-4 pb-[10px] pt-3 uppercase"
        style={{
          fontSize: 13,
          fontWeight: 600,
          lineHeight: 1.2,
          letterSpacing: '0.03em',
          color: 'rgba(255,255,255,0.62)',
        }}
      >
        <Icon size={14} strokeWidth={2.4} aria-hidden="true" />
        <span>{title}</span>
      </div>
      <div
        className="relative mx-3 mb-3 overflow-hidden"
        style={{
          height: 248,
          borderRadius: 14,
          pointerEvents: 'none',
          background: layer === 'wind' ? '#1b4f7a' : '#dde2e7',
          isolation: 'isolate',
        }}
        aria-hidden="true"
      >
        {near && (
          <Suspense fallback={null}>
            <WeatherMap
              layer={layer}
              lat={location.lat}
              lon={location.lon}
              zoom={layer === 'wind' ? 6 : 5}
              variant="preview"
              animate={onScreen}
            />
          </Suspense>
        )}
        {/* Centered glowing temperature pill marker */}
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-[1000] -translate-x-1/2 -translate-y-1/2">
          <div
            className="flex h-[30px] min-w-[42px] items-center justify-center rounded-full px-[10px] text-white"
            style={{
              fontSize: 16,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              background: 'rgba(20,120,255,0.92)',
              border: '1px solid rgba(255,255,255,0.6)',
              boxShadow:
                '0 0 0 4px rgba(20,120,255,0.22), 0 0 18px rgba(80,160,255,0.75), 0 2px 10px rgba(0,0,0,0.3)',
            }}
          >
            {tempLabel}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Memoized: parent re-renders (e.g. per-frame pull-to-refresh offsets) never touch the
 * map unless the city, its forecast object or the mode actually change. `onOpen`
 * identity is ignored (the latest callback is always used via a ref).
 */
export const MapPreviewCard = memo(
  MapPreviewCardImpl,
  (a, b) =>
    a.mode === b.mode &&
    !!a.onOpen === !!b.onOpen &&
    a.forecast === b.forecast &&
    a.location.id === b.location.id &&
    a.location.lat === b.location.lat &&
    a.location.lon === b.location.lon &&
    a.location.name === b.location.name,
);
