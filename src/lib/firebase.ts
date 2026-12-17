import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';

/*
 * authDomain MUST be the Hosting domain that serves the app (`weather-app-bakyelli.web.app`),
 * not `*.firebaseapp.com`: Hosting serves `/__/auth/*` on every site domain, so the redirect /
 * popup handler is first-party. A cross-site authDomain breaks sign-in on Safari / iOS PWAs
 * (third-party storage partitioning) and on browsers that block third-party cookies.
 * `https://<authDomain>/__/auth/handler` must be an authorized redirect URI of the Google OAuth
 * client (set via the CLI `auth` deploy target: `googleSignIn.authorizedRedirectUris`).
 */
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() || '',
};

/** False in local preview mode (`VITE_FIREBASE_API_KEY=""`): storage falls back to localStorage. */
export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId,
);

/** Hostname that serves `/__/auth/handler` (used to decide popup vs. redirect). */
export const authDomain = firebaseConfig.authDomain;

export const allowedEmails: string[] = (import.meta.env.VITE_ALLOWED_EMAILS || '')
  .split(',')
  .map((e: string) => e.trim().toLowerCase())
  .filter(Boolean);

/** Admin may write shared `/appConfig/secrets` (mirrors firestore.rules `isAdmin()`). */
export const ADMIN_EMAILS: string[] = ['bakyelli@gmail.com'];

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let googleProvider: GoogleAuthProvider | null = null;

if (isFirebaseConfigured) {
  const existingApps = getApps();
  app = existingApps.length > 0 ? existingApps[0] : initializeApp(firebaseConfig);
  // initializeAuth WITHOUT a popupRedirectResolver: getAuth() installs one, and on mobile/Safari
  // its proactive init makes the first onAuthStateChanged wait for Google's gapi iframe (seconds
  // on slow networks) — a blank screen for an already signed-in user. AuthContext passes
  // `browserPopupRedirectResolver` explicitly and warms it only on the login screen.
  try {
    auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  } catch {
    auth = getAuth(app); // already initialized (HMR)
  }
  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
}

export type FirestoreModule = typeof import('firebase/firestore');
export interface FirestoreHandle {
  fs: FirestoreModule;
  db: Firestore;
}

let firestorePromise: Promise<FirestoreHandle> | null = null;

/**
 * Lazily loads the Firestore SDK (~160 kB gz) off the critical path and initializes it with a
 * persistent multi-tab IndexedDB cache (falls back to the memory cache in restricted contexts).
 * Returns null in local preview mode. A failed chunk download is not cached, so the next call
 * retries (e.g. first launch while offline).
 */
export function loadFirestore(): Promise<FirestoreHandle> | null {
  if (!isFirebaseConfigured || !app) return null;
  if (!firestorePromise) {
    const firebaseApp = app;
    const p = import('firebase/firestore').then((fs) => {
      let db: Firestore;
      try {
        db = fs.initializeFirestore(firebaseApp, {
          localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
        });
      } catch {
        db = fs.getFirestore(firebaseApp);
      }
      return { fs, db };
    });
    firestorePromise = p;
    p.catch(() => {
      if (firestorePromise === p) firestorePromise = null;
    });
  }
  return firestorePromise;
}

/**
 * Sign-out cleanup: shuts Firestore down and wipes its IndexedDB cache (saved cities, settings,
 * personal API keys) so nothing of the previous account stays on the device. The next
 * `loadFirestore()` creates a fresh instance. Never throws (other open tabs can keep the cache
 * locked; it is then cleared on their next sign-out).
 */
export async function resetFirestore(): Promise<void> {
  const p = firestorePromise;
  if (!p) return;
  firestorePromise = null;
  try {
    const { fs, db } = await p;
    await fs.terminate(db);
    await fs.clearIndexedDbPersistence(db).catch(() => {});
  } catch {
    /* ignore */
  }
}

export { app, auth, googleProvider };
