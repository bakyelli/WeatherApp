import { useMemo } from 'react';
import { LogOut, ShieldAlert } from 'lucide-react';

interface LoginScreenProps {
  accessDenied: boolean;
  email: string | null;
  authError: string | null;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

/** Deterministic star field (no Math.random → stable across renders / SSR). */
function makeStars(count: number) {
  const stars: Array<{ x: number; y: number; r: number; o: number; d: number }> = [];
  let s = 1337;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let i = 0; i < count; i++) {
    stars.push({ x: rand() * 100, y: rand() * 62, r: 0.5 + rand() * 1.1, o: 0.35 + rand() * 0.6, d: rand() * 4 });
  }
  return stars;
}

function GoogleG() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

/** Atmospheric dark-sky Google Sign-In & access-denied screen. */
export function LoginScreen({ accessDenied, email, authError, onSignIn, onSignOut }: LoginScreenProps) {
  const stars = useMemo(() => makeStars(70), []);

  return (
    <div className="relative flex min-h-[100dvh] flex-col items-center justify-center overflow-hidden px-6 py-12 text-white">
      {/* Night sky */}
      <div
        className="absolute inset-0"
        style={{ background: 'linear-gradient(180deg, #0B1426 0%, #17264A 45%, #2C3E6B 78%, #48506B 100%)' }}
        aria-hidden="true"
      />
      <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
        {stars.map((st, i) => (
          <circle
            key={i}
            cx={`${st.x}%`}
            cy={`${st.y}%`}
            r={st.r}
            fill="#fff"
            opacity={st.o}
            className="twinkle"
            style={{ animation: `login-twinkle ${3 + st.d}s ease-in-out ${st.d}s infinite alternate` }}
          />
        ))}
      </svg>
      {/* Moon glow */}
      <div
        className="absolute top-[12%] left-[18%] h-24 w-24 rounded-full"
        style={{
          background: 'radial-gradient(circle at 38% 36%, #FFFDF4 0%, #ECE7D6 46%, #C9C3B2 70%, rgba(201,195,178,0) 72%)',
          boxShadow: '0 0 60px 18px rgba(220, 228, 255, 0.18)',
        }}
        aria-hidden="true"
      />
      {/* Soft cloud bank */}
      <div
        className="absolute inset-x-[-20%] bottom-[-8%] h-[38%] rounded-[50%] opacity-55 blur-2xl"
        style={{ background: 'radial-gradient(ellipse at 50% 30%, rgba(120,134,170,0.75) 0%, rgba(72,80,107,0) 70%)' }}
        aria-hidden="true"
      />

      <style>{`@keyframes login-twinkle { from { opacity: .25 } to { opacity: .95 } }`}</style>

      <div className="liquid-glass-menu relative w-full max-w-sm rounded-[32px] p-7 text-center">
        {accessDenied ? (
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#FF453A]/18">
            <ShieldAlert className="h-8 w-8 text-[#FF6B61]" aria-hidden="true" />
          </div>
        ) : (
          <img src="/icon.svg" alt="" className="mx-auto h-16 w-16 rounded-[18px] shadow-lg" />
        )}

        <h1 className="mt-5 text-[32px] leading-tight font-bold tracking-[-0.025em]">Weather</h1>
        <p className="mt-1 text-[13px] font-semibold tracking-[0.03em] text-white/62 uppercase">
          {accessDenied ? 'Access restricted' : 'Your private forecast'}
        </p>

        {accessDenied ? (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl bg-[#FF453A]/14 p-3.5 text-[14px] leading-snug text-white/90">
              <strong className="break-all">{email}</strong> is not on the allowlist for this app.
            </div>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-white/14 px-4 py-3 text-[15px] font-semibold transition hover:bg-white/22 active:scale-[0.98]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </button>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            <p className="text-[15px] leading-relaxed text-white/78">
              Sign in with your approved Google account to sync your cities, units and data sources across devices.
            </p>
            {authError && (
              <div className="rounded-2xl bg-[#FF453A]/14 p-3 text-[13px] text-white/90" role="alert">
                {authError}
              </div>
            )}
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="flex w-full items-center justify-center gap-2.5 rounded-full bg-white px-5 py-3.5 text-[16px] font-semibold text-[#1C2333] transition hover:bg-white/92 active:scale-[0.98]"
            >
              <GoogleG />
              Continue with Google
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
