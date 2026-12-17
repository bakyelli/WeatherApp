import { useCallback, useRef, type KeyboardEvent } from 'react';
import type { ForecastMode } from '../types';
import { SwitcherCloudSun, SwitcherDrop, SwitcherWind } from './icons/WeatherIcons';

const MODES: ForecastMode[] = ['conditions', 'precipitation', 'wind'];
const LABELS: Record<ForecastMode, string> = {
  conditions: 'Conditions',
  precipitation: 'Precipitation',
  wind: 'Wind',
};

/** Segment pitch inside the 148×38 pill (2px padding → 144px inner / 3). */
const SEG = 48;

interface ModeSwitcherProps {
  mode: ForecastMode;
  onChange: (mode: ForecastMode) => void;
  className?: string;
}

/**
 * 3-segment Conditions / Precipitation / Wind switcher (spec §4.2, §5.1.3).
 * Outer 148×38 pill, 2px padding, sliding 46×34 thumb.
 */
export function ModeSwitcher({ mode, onChange, className = '' }: ModeSwitcherProps) {
  const idx = Math.max(0, MODES.indexOf(mode));
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      let next = -1;
      if (e.key === 'ArrowRight') next = (idx + 1) % 3;
      else if (e.key === 'ArrowLeft') next = (idx + 2) % 3;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = 2;
      if (next < 0) return;
      e.preventDefault();
      e.stopPropagation();
      onChange(MODES[next]);
      btnRefs.current[next]?.focus();
    },
    [idx, onChange],
  );

  return (
    <div
      role="tablist"
      aria-label="Forecast mode"
      onKeyDown={onKeyDown}
      data-no-pager="true"
      className={`relative flex h-[38px] w-[148px] shrink-0 items-center rounded-full p-[2px] ${className}`}
      style={{ background: 'rgba(255,255,255,0.09)' }}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-[2px] top-[2px] h-[34px] w-[46px] rounded-full"
        style={{
          background: 'rgba(255,255,255,0.28)',
          transform: `translateX(${idx * SEG + 1}px)`,
          transition: 'transform 260ms cubic-bezier(0.32, 0.72, 0, 1)',
        }}
      />
      {MODES.map((m, i) => {
        const active = m === mode;
        return (
          <button
            key={m}
            ref={(el) => {
              btnRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={LABELS[m]}
            tabIndex={active ? 0 : -1}
            onClick={(e) => {
              e.stopPropagation();
              if (!active) onChange(m);
            }}
            className="relative z-[1] flex h-[34px] w-[48px] items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            {m === 'conditions' && <SwitcherCloudSun active={active} />}
            {m === 'precipitation' && <SwitcherDrop active={active} />}
            {m === 'wind' && <SwitcherWind active={active} />}
          </button>
        );
      })}
    </div>
  );
}
