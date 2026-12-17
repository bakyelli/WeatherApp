import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';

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
  auth = getAuth(app);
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
 * Returns null in local preview mode.
 */
export function loadFirestore(): Promise<FirestoreHandle> | null {
  if (!isFirebaseConfigured || !app) return null;
  if (!firestorePromise) {
    const firebaseApp = app;
    firestorePromise = import('firebase/firestore').then((fs) => {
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
  }
  return firestorePromise;
}

export { app, auth, googleProvider };
