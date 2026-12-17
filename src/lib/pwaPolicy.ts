/*
 * Pure PWA lifecycle policies (unit-tested in pwaPolicy.test.ts).
 */

/** A new build activating this soon after launch reloads straight away (feels like a splash). */
export const BOOT_RELOAD_WINDOW_MS = 6_000;

/**
 * Decides how to pick up a freshly activated service worker (registerType `autoUpdate`):
 * reload right away when nobody is looking (hidden) or the app has only just launched; otherwise
 * show the Update pill and reload the next time the app is backgrounded — never mid-interaction.
 */
export function updateReloadPolicy(env: { hidden: boolean; msSinceBoot: number }): 'now' | 'when-hidden' {
  return env.hidden || env.msSinceBoot < BOOT_RELOAD_WINDOW_MS ? 'now' : 'when-hidden';
}

/** sessionStorage key guarding the one-shot reload after a stale lazy chunk fails to load. */
export const CHUNK_RELOAD_KEY = 'weather_chunk_reload_at_v1';
export const CHUNK_RELOAD_MIN_GAP_MS = 30_000;

/**
 * After a deploy, an open tab running the previous build can request lazy chunks that no longer
 * exist. Reload once to pick up the new build; never loop (at most one reload per 30 s).
 */
export function shouldReloadForChunkError(lastReloadRaw: string | null, nowMs: number): boolean {
  const last = Number(lastReloadRaw);
  return !Number.isFinite(last) || last <= 0 || nowMs - last > CHUNK_RELOAD_MIN_GAP_MS || last > nowMs;
}
