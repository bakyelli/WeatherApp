import { describe, expect, it } from 'vitest';
import {
  POPUP_FALLBACK_CODES,
  REDIRECT_PENDING_MAX_MS,
  authErrorMessage,
  chooseSignInMethod,
  detectStandalone,
  errorCode,
  isRedirectPending,
} from './authFlow';

function fakeWindow(opts: { standalone?: boolean; displayModes?: string[]; throws?: boolean } = {}): Window {
  return {
    navigator: { standalone: opts.standalone } as unknown as Navigator,
    matchMedia: (q: string) => {
      if (opts.throws) throw new Error('nope');
      return { matches: (opts.displayModes ?? []).some((m) => q.includes(`display-mode: ${m}`)) } as MediaQueryList;
    },
  } as unknown as Window;
}

describe('chooseSignInMethod', () => {
  it('uses redirect in installed apps (iOS Home Screen popups cannot message back)', () => {
    expect(chooseSignInMethod({ standalone: true })).toBe('redirect');
  });
  it('uses a popup in browser tabs (keeps app state)', () => {
    expect(chooseSignInMethod({ standalone: false })).toBe('popup');
  });
});

describe('detectStandalone', () => {
  it('detects iOS navigator.standalone', () => {
    expect(detectStandalone(fakeWindow({ standalone: true }))).toBe(true);
  });
  it('detects display-mode standalone / fullscreen / minimal-ui (Android WebAPK, desktop PWA)', () => {
    expect(detectStandalone(fakeWindow({ displayModes: ['standalone'] }))).toBe(true);
    expect(detectStandalone(fakeWindow({ displayModes: ['fullscreen'] }))).toBe(true);
    expect(detectStandalone(fakeWindow({ displayModes: ['minimal-ui'] }))).toBe(true);
  });
  it('is false for a normal tab, SSR, or a throwing matchMedia', () => {
    expect(detectStandalone(fakeWindow({ displayModes: ['browser'] }))).toBe(false);
    expect(detectStandalone(undefined)).toBe(false);
    expect(detectStandalone(fakeWindow({ throws: true }))).toBe(false);
  });
});

describe('auth errors', () => {
  it('extracts codes safely', () => {
    expect(errorCode({ code: 'auth/popup-blocked' })).toBe('auth/popup-blocked');
    expect(errorCode(new Error('x'))).toBe('');
    expect(errorCode(null)).toBe('');
  });
  it('falls back to redirect for blocked / unsupported popups', () => {
    expect(POPUP_FALLBACK_CODES.has('auth/popup-blocked')).toBe(true);
    expect(POPUP_FALLBACK_CODES.has('auth/operation-not-supported-in-this-environment')).toBe(true);
    expect(POPUP_FALLBACK_CODES.has('auth/popup-closed-by-user')).toBe(false);
  });
  it('stays silent for user cancellations and maps known codes to friendly copy', () => {
    expect(authErrorMessage({ code: 'auth/popup-closed-by-user' })).toBeNull();
    expect(authErrorMessage({ code: 'auth/cancelled-popup-request' })).toBeNull();
    expect(authErrorMessage({ code: 'auth/network-request-failed' })).toMatch(/connection/);
    expect(authErrorMessage({ code: 'auth/unauthorized-domain' })).toMatch(/web\.app/);
    const generic = authErrorMessage(new Error('Firebase: Error (auth/foo).'));
    expect(generic).toBe('Sign-in failed. Please try again.');
    expect(generic).not.toMatch(/Firebase/);
  });
});

describe('isRedirectPending', () => {
  const now = 1_800_000_000_000;
  it('is true for a fresh marker only', () => {
    expect(isRedirectPending(String(now - 5_000), now)).toBe(true);
    expect(isRedirectPending(String(now - REDIRECT_PENDING_MAX_MS - 1), now)).toBe(false);
    expect(isRedirectPending(null, now)).toBe(false);
    expect(isRedirectPending('garbage', now)).toBe(false);
    expect(isRedirectPending(String(now + 3_600_000), now)).toBe(false); // clock skew / tampering
  });
});
