import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  browserPopupRedirectResolver,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ADMIN_EMAILS,
  allowedEmails,
  auth,
  googleProvider,
  isFirebaseConfigured,
  resetFirestore,
} from '../lib/firebase';
import {
  POPUP_FALLBACK_CODES,
  REDIRECT_PENDING_KEY,
  authErrorMessage,
  chooseSignInMethod,
  detectStandalone,
  errorCode,
  isRedirectPending,
} from '../lib/authFlow';
import { clearCloudMirror } from '../services/storage';
import { clearForecastCache } from '../services/cache';

export interface AuthState {
  uid: string | null;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  /** Verified admin email (may write shared /appConfig/secrets). Always false in local preview. */
  isAdmin: boolean;
  loading: boolean;
  /** True while a popup is open or the app is navigating to / returning from Google. */
  signingIn: boolean;
  isCloudMode: boolean;
  accessDenied: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

function readPendingRedirect(): boolean {
  try {
    return isRedirectPending(window.sessionStorage.getItem(REDIRECT_PENDING_KEY), Date.now());
  } catch {
    return false;
  }
}

function setPendingRedirect(on: boolean): void {
  try {
    if (on) window.sessionStorage.setItem(REDIRECT_PENDING_KEY, String(Date.now()));
    else window.sessionStorage.removeItem(REDIRECT_PENDING_KEY);
  } catch {
    /* ignore (storage disabled) */
  }
}

/** Removes every trace of the signed-in account from this device (best effort, never throws). */
async function wipeLocalAccountData(): Promise<void> {
  clearCloudMirror();
  try {
    clearForecastCache();
  } catch {
    /* ignore */
  }
  await resetFirestore();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(!isFirebaseConfigured);
  // Returning from signInWithRedirect: keep the splash up until the result is processed, so
  // the login screen never flashes between Google and the app.
  const [redirectPending, setRedirectPending] = useState<boolean>(() => isFirebaseConfigured && readPendingRedirect());
  const [popupOpen, setPopupOpen] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;
    let alive = true;

    // Only returning from signInWithRedirect pays for the resolver (gapi iframe) at startup.
    if (readPendingRedirect()) {
      getRedirectResult(auth, browserPopupRedirectResolver)
        .catch((err: unknown) => {
          if (alive) setAuthError(authErrorMessage(err));
        })
        .finally(() => {
          setPendingRedirect(false);
          if (alive) setRedirectPending(false);
        });
    }

    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });

    // Back-swipe from Google restores this page from the bfcache with stale "signing in" state.
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setPendingRedirect(false);
      setRedirectPending(false);
      setPopupOpen(false);
    };
    window.addEventListener('pageshow', onPageShow);

    return () => {
      alive = false;
      unsub();
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  // Signed out: pick up a redirect result whose app-side marker was lost (Firebase keeps its own
  // pending-redirect flag, so this returns immediately when there is none). The resolver itself
  // is NOT warmed at startup; if Safari blocks the popup because the tap's activation expired
  // while it initialised, signInWithGoogle falls back to the redirect flow (same-origin, works).
  const warmedRef = useRef(false);
  useEffect(() => {
    if (!isFirebaseConfigured || !auth || !authReady || user || redirectPending || warmedRef.current) return;
    warmedRef.current = true;
    getRedirectResult(auth, browserPopupRedirectResolver).catch(() => {
      /* offline / blocked: the tap will retry */
    });
  }, [authReady, user, redirectPending]);

  const signInWithGoogle = useCallback(async () => {
    if (!auth || !googleProvider) return;
    setAuthError(null);
    const redirect = async () => {
      setPendingRedirect(true);
      setRedirectPending(true);
      try {
        await signInWithRedirect(auth!, googleProvider!, browserPopupRedirectResolver);
      } catch (err) {
        setPendingRedirect(false);
        setRedirectPending(false);
        setAuthError(authErrorMessage(err));
      }
    };

    if (chooseSignInMethod({ standalone: detectStandalone() }) === 'redirect') {
      await redirect();
      return;
    }
    setPopupOpen(true);
    try {
      await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
    } catch (err: unknown) {
      if (POPUP_FALLBACK_CODES.has(errorCode(err))) {
        await redirect();
        return;
      }
      setAuthError(authErrorMessage(err));
    } finally {
      setPopupOpen(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    if (!auth) return;
    setAuthError(null);
    try {
      await signOut(auth);
    } finally {
      await wipeLocalAccountData();
    }
  }, []);

  const emailLower = user?.email?.toLowerCase() || '';
  const accessDenied = Boolean(
    isFirebaseConfigured &&
      user &&
      allowedEmails.length > 0 &&
      !allowedEmails.includes(emailLower),
  );

  const isAdmin = Boolean(
    isFirebaseConfigured && user && !accessDenied && user.emailVerified && ADMIN_EMAILS.includes(emailLower),
  );

  const value: AuthState = isFirebaseConfigured
    ? {
        uid: user && !accessDenied ? user.uid : null,
        email: user?.email || null,
        displayName: user?.displayName || null,
        photoURL: user?.photoURL || null,
        isAdmin,
        // A user restored from persistence renders immediately; otherwise wait for a pending
        // redirect result so the login screen doesn't flash on the way back from Google.
        loading: !authReady || (!user && redirectPending),
        signingIn: popupOpen || redirectPending,
        isCloudMode: true,
        accessDenied,
        authError,
        signInWithGoogle,
        signOutUser,
      }
    : {
        uid: 'local-preview',
        email: null,
        displayName: 'Local Preview',
        photoURL: null,
        isAdmin: false,
        loading: false,
        signingIn: false,
        isCloudMode: false,
        accessDenied: false,
        authError: null,
        signInWithGoogle: async () => {},
        signOutUser: async () => {},
      };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
