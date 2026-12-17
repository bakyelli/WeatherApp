// Pure layout math for the City Detail view (collapsing hero + soft fade). Unit-tested.

// ---------------------------------------------------------------------------
// Collapsing hero math (spec §5.1.1) — driven by CSS custom properties set in rAF.
// ---------------------------------------------------------------------------

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Pure: CSS variable values for a raw scrollTop. Exported for tests. */
export function heroVars(scrollTop: number): Record<string, string> {
  const sy = Math.min(150, Math.max(0, scrollTop));
  const p = clamp01(sy / 130);
  const tempT = clamp01((sy - 30) / 75);
  return {
    '--sy': sy.toFixed(1),
    '--hero-y': `${(-32 * p).toFixed(2)}px`,
    '--hl-o': (1 - clamp01(sy / 40)).toFixed(3),
    '--cond-o': (1 - clamp01((sy - 15) / 45)).toFixed(3),
    '--temp-o': (1 - tempT).toFixed(3),
    '--temp-s': (1 - 0.16 * tempT).toFixed(4),
    '--sub-o': clamp01((sy - 85) / 45).toFixed(3),
  };
}

/** Height of the soft fade under the collapsed hero (SPEC §5.1.1). */
export const HERO_FADE_PX = 26;
/** Glass surfaces inside the detail pane that fade themselves under the collapsed hero. */
export const FADE_SELECTOR = '.weather-card, [data-glass]';

/**
 * Pure: the mask-image for one glass element (top/bottom relative to the slide) given the
 * hero line. '' = no mask. The pinned sticky header stays crisp; the hourly body is skipped
 * while the header is stuck (that part is clip-path'ed behind the header anyway).
 */
export function fadeMaskFor(top: number, bottom: number, line: number, isStickyHeader: boolean, skip: boolean): string {
  if (skip || bottom <= line || top >= line + HERO_FADE_PX) return '';
  if (isStickyHeader && top >= line - 0.5) return '';
  const a = line - top;
  return `linear-gradient(to bottom, transparent ${a.toFixed(1)}px, #000 ${(a + HERO_FADE_PX).toFixed(1)}px)`;
}

/**
 * Pure: opacity of the pinned Hourly sticky header as the Hourly card scrolls out beneath the
 * collapsed hero (F2.5). Fades to 0 before the last 12 px so the switcher pill is never sliced.
 */
export function stickyExitOpacity(cardBottom: number, line: number): number {
  return clamp01((cardBottom - line - 12) / 52);
}

