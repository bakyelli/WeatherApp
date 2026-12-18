import { useLayoutEffect, useRef, type CSSProperties } from 'react';

export interface FitTextMetrics {
  fontSize: number;
  shouldWrap: boolean;
}

/**
 * Pure: computes the fitted single-line font size given measured text width (`neededPx`) at
 * `maxPx`, available container width (`availPx`), and floor `minPx`. If the text still
 * overflows at `minPx` and `maxLines > 1`, signals `shouldWrap: true`.
 */
export function computeFitText(
  neededPx: number,
  availPx: number,
  maxPx: number,
  minPx: number,
  maxLines: 1 | 2 = 1,
): FitTextMetrics {
  if (!(availPx > 0) || !(neededPx > 0) || neededPx <= availPx + 0.5) {
    return { fontSize: maxPx, shouldWrap: false };
  }
  // Slight 0.985 factor accounts for font hinting / kerning differences when stepping down.
  const scaled = Math.floor((maxPx * availPx * 0.985) / neededPx);
  if (scaled >= minPx) {
    return { fontSize: Math.min(maxPx, scaled), shouldWrap: false };
  }
  return { fontSize: minPx, shouldWrap: maxLines > 1 };
}

export interface FitTextProps {
  text: string;
  as?: 'h1' | 'div' | 'span';
  /** Full font size (px) when the text fits comfortably. */
  maxPx: number;
  /** Optional smaller base font size (px) when the container itself is narrower than `belowWidth`. */
  narrowMax?: { belowWidth: number; maxPx: number };
  /** Minimum font size (px) before wrapping (if maxLines === 2) or truncating with ellipsis. */
  minPx: number;
  /** Maximum lines allowed once `minPx` is reached (1 = single-line shrink + ellipsis, 2 = shrink then wrap up to 2 lines). */
  maxLines?: 1 | 2;
  className?: string;
  style?: CSSProperties;
}

/**
 * Dynamically shrinks text down toward `minPx` to fit its container width without clipping,
 * optionally wrapping cleanly to 2 balanced lines if still too wide at `minPx`. Uses imperative
 * layout measurement (`useLayoutEffect` + `ResizeObserver`) for zero layout flash and zero
 * extra React re-renders.
 */
export function FitText({
  text,
  as = 'div',
  maxPx,
  narrowMax,
  minPx,
  maxLines = 1,
  className = '',
  style,
}: FitTextProps) {
  const ref = useRef<HTMLElement | null>(null);
  const narrowBelow = narrowMax?.belowWidth ?? 0;
  const narrowPx = narrowMax?.maxPx ?? maxPx;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    let lastAvail = -1;

    const fit = (force: boolean) => {
      const avail = el.clientWidth;
      if (avail <= 0) return;
      if (!force && Math.abs(avail - lastAvail) < 0.5) return;
      lastAvail = avail;

      const baseMax = narrowBelow > 0 && avail < narrowBelow ? narrowPx : maxPx;

      // Measure natural single-line width at baseMax.
      el.style.display = 'block';
      el.style.whiteSpace = 'nowrap';
      el.style.webkitLineClamp = '';
      el.style.webkitBoxOrient = '';
      el.style.overflowWrap = '';
      el.style.textWrap = '';
      el.style.fontSize = `${baseMax}px`;

      const needed = el.scrollWidth;
      let { fontSize, shouldWrap } = computeFitText(needed, avail, baseMax, minPx, maxLines);

      // Apply fitted size and verify against real glyph metrics (at most 2 micro-adjustments).
      el.style.fontSize = `${fontSize}px`;
      if (!shouldWrap) {
        let tries = 0;
        while (el.scrollWidth > avail + 0.5 && fontSize > minPx && tries < 2) {
          fontSize -= 1;
          el.style.fontSize = `${fontSize}px`;
          tries += 1;
        }
        if (el.scrollWidth > avail + 0.5 && fontSize <= minPx && maxLines > 1) {
          shouldWrap = true;
        }
      }

      if (shouldWrap) {
        el.style.display = '-webkit-box';
        el.style.webkitBoxOrient = 'vertical';
        el.style.webkitLineClamp = String(maxLines);
        el.style.whiteSpace = 'normal';
        el.style.overflowWrap = 'break-word';
        el.style.textWrap = 'balance';
      }
    };

    fit(true);

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            fit(false);
          })
        : null;
    ro?.observe(el);

    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) fit(true);
      });
    }

    return () => {
      cancelled = true;
      ro?.disconnect();
    };
  }, [text, maxPx, narrowBelow, narrowPx, minPx, maxLines]);

  const Tag = as;
  return (
    <Tag
      ref={ref as never}
      className={`block w-full overflow-hidden text-ellipsis whitespace-nowrap ${className}`}
      style={{ fontSize: `${maxPx}px`, ...style }}
    >
      {text}
    </Tag>
  );
}
