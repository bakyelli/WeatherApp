import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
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
} from '../lib/firebase';

export interface AuthState {
  uid: string | null;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  /** Verified admin email (may write shared /appConfig/secrets). Always false in local preview. */
  isAdmin: boolean;
  loading: boolean;
  isCloudMode: boolean;
  accessDenied: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      return;
    }

    getRedirectResult(auth).catch((err) => {
      setAuthError(err instanceof Error ? err.message : 'Sign-in redirect failed.');
    });

    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setLoading(false);
    });

    return () => unsub();
  }, []);

  const signInWithGoogle = async () => {
    if (!auth || !googleProvider) return;
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      if (code !== 'auth/popup-closed-by-user') {
        setAuthError(err instanceof Error ? err.message : 'Failed to sign in with Google.');
      }
    }
  };

  const signOutUser = async () => {
    if (!auth) return;
    await signOut(auth);
  };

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
        loading,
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
