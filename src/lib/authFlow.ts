/*
 * Pure helpers for the Google sign-in flow (unit-tested in authFlow.test.ts).
 *
 * - Installed PWAs (iOS/iPadOS Home Screen, Android WebAPK, desktop app windows) use
 *   `signInWithRedirect`: iOS opens `window.open` popups in a separate browsing context that
 *   can't message the standalone app back, and Android WebAPK popups land in a Custom Tab.
 * - Browser tabs use `signInWithPopup` (keeps app state) and fall back to redirect when the
 *   popup is blocked or unsupported.
 * Both work on WebKit only because authDomain is the app's own Hosting domain (see firebase.ts).
 */

export type SignInMethod = 'popup' | 'redirect';

export interface SignInEnv {
  /** Running as an installed app (display-mode standalone/fullscreen/minimal-ui or iOS `navigator.standalone`). */
  standalone: boolean;
}

export function chooseSignInMethod(env: SignInEnv): SignInMethod {
  return env.standalone ? 'redirect' : 'popup';
}

/** Popup failures that should transparently retry with a full-page redirect. */
export const POPUP_FALLBACK_CODES: ReadonlySet<string> = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
]);

/** User-initiated cancellations: never shown as errors. */
export const SILENT_CODES: ReadonlySet<string> = new Set([
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/user-cancelled',
  'auth/redirect-cancelled-by-user',
]);

export function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
}

/** Short, human sign-in error copy (never leaks raw SDK messages like "Firebase: Error (…)"). */
export function authErrorMessage(err: unknown): string | null {
  const code = errorCode(err);
  if (SILENT_CODES.has(code)) return null;
  switch (code) {
    case 'auth/network-request-failed':
    case 'auth/timeout':
      return "Couldn't reach Google. Check your connection and try again.";
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a moment and try again.';
    case 'auth/unauthorized-domain':
      return 'This address is not authorized for sign-in. Open the app from weather-app-bakyelli.web.app.';
    case 'auth/user-disabled':
      return 'This Google account has been disabled.';
    case 'auth/web-storage-unsupported':
      return 'Sign-in needs website storage. Turn off private browsing or allow cookies and try again.';
    case 'auth/missing-initial-state':
    case 'auth/internal-error':
      return 'Sign-in was interrupted. Please try again.';
    case 'auth/account-exists-with-different-credential':
      return 'This email is linked to a different sign-in method.';
    default:
      return 'Sign-in failed. Please try again.';
  }
}

/** sessionStorage marker set right before `signInWithRedirect` navigates away. */
export const REDIRECT_PENDING_KEY = 'weather_auth_redirect_v1';
/** A redirect that hasn't come back within this window is considered abandoned. */
export const REDIRECT_PENDING_MAX_MS = 10 * 60_000;

export function isRedirectPending(raw: string | null, nowMs: number): boolean {
  if (!raw) return false;
  const t = Number(raw);
  return Number.isFinite(t) && t <= nowMs + 60_000 && nowMs - t < REDIRECT_PENDING_MAX_MS;
}

/** Detects an installed-app display mode (iOS Home Screen web app, WebAPK, desktop PWA window). */
export function detectStandalone(win: Window | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (!win) return false;
  if ((win.navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
  const mq = (q: string) => {
    try {
      return Boolean(win.matchMedia?.(q).matches);
    } catch {
      return false;
    }
  };
  return (
    mq('(display-mode: standalone)') ||
    mq('(display-mode: fullscreen)') ||
    mq('(display-mode: minimal-ui)') ||
    mq('(display-mode: window-controls-overlay)')
  );
}
