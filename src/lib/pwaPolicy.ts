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

export interface VersionManifest {
  version: string;
  buildId: string;
  buildTime: string;
}

export function parseVersionManifest(raw: unknown): VersionManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.version !== 'string' || !r.version.trim()) return null;
  if (typeof r.buildId !== 'string' || !r.buildId.trim()) return null;
  if (typeof r.buildTime !== 'string' || !r.buildTime.trim()) return null;
  return {
    version: r.version.trim(),
    buildId: r.buildId.trim(),
    buildTime: r.buildTime.trim(),
  };
}

/** True when the deployed `/version.json` reports a different build than this running bundle. */
export function isRemoteNewer(localBuildId: string, remote: VersionManifest | null): boolean {
  if (!localBuildId || !remote) return false;
  return remote.buildId !== localBuildId;
}

export function formatBuildTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Current build';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function formatVersionLabel(version: string, buildTime: string): string {
  const v = version ? `v${version.replace(/^v/i, '')}` : 'v1.0.0';
  const time = formatBuildTime(buildTime);
  return time === 'Current build' ? v : `${v} · ${time}`;
}

const REFRESH_PARAM = '_refresh';

/** Appends a cache-busting query param for hard reload after SW/cache eviction. */
export function buildForceRefreshUrl(href: string, nowMs: number): string {
  try {
    const u = new URL(href);
    u.searchParams.set(REFRESH_PARAM, String(nowMs));
    return u.toString();
  } catch {
    return `/?${REFRESH_PARAM}=${nowMs}`;
  }
}

/** Returns a cleaned relative URL if `_refresh` is present, otherwise null. */
export function stripRefreshParam(href: string): string | null {
  try {
    const u = new URL(href);
    if (!u.searchParams.has(REFRESH_PARAM)) return null;
    u.searchParams.delete(REFRESH_PARAM);
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return null;
  }
}
