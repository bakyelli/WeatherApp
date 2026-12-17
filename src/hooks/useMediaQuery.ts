import { useSyncExternalStore } from 'react';

function getMql(query: string): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(query);
}

/** Subscribes to a CSS media query (tear-free via useSyncExternalStore). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = getMql(query);
      if (!mql) return () => {};
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => getMql(query)?.matches ?? false,
    () => false,
  );
}

/** `>= 720px` — iPad mini portrait and up (Tailwind `min-[720px]:`). */
export function useIsTablet(): boolean {
  return useMediaQuery('(min-width: 720px)');
}

/** `>= 1024px` — split view (Tailwind `min-[1024px]:`). */
export function useIsWide(): boolean {
  return useMediaQuery('(min-width: 1024px)');
}

/** `prefers-reduced-motion: reduce`. */
export function usePrefersReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)');
}
