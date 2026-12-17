/** First-paint cache read by the inline script in index.html. */
export const THEME_COLOR_KEY = 'weather_last_theme_color_v1';
export const LIST_THEME_COLOR = '#48505B';
/** Top colour of the login / access-denied night sky. */
export const LOGIN_THEME_COLOR = '#0B1426';
/** Top colour of the empty split-view detail pane. */
export const EMPTY_PANE_THEME_COLOR = '#3A5A8C';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Syncs `<meta name="theme-color">` (Android status bar / iOS overscroll) and the root background
 * with the visible scene. `persist` stores it for the next cold start's first paint.
 */
export function applyThemeColor(color: string, persist = true): void {
  if (!HEX_RE.test(color) || typeof document === 'undefined') return;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && meta.getAttribute('content') !== color) meta.setAttribute('content', color);
  document.documentElement.style.backgroundColor = color;
  if (!persist) return;
  try {
    window.localStorage.setItem(THEME_COLOR_KEY, color);
  } catch {
    /* ignore */
  }
}
