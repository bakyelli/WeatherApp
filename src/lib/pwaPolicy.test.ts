import { describe, expect, it } from 'vitest';
import {
  BOOT_RELOAD_WINDOW_MS,
  buildForceRefreshUrl,
  formatVersionLabel,
  isRemoteNewer,
  parseVersionManifest,
  shouldReloadForChunkError,
  stripRefreshParam,
  updateReloadPolicy,
} from './pwaPolicy';

describe('updateReloadPolicy', () => {
  it('reloads immediately right after launch or while hidden', () => {
    expect(updateReloadPolicy({ hidden: false, msSinceBoot: 1200 })).toBe('now');
    expect(updateReloadPolicy({ hidden: true, msSinceBoot: 3_600_000 })).toBe('now');
  });
  it('never reloads under the user mid-session; waits for the app to be backgrounded', () => {
    expect(updateReloadPolicy({ hidden: false, msSinceBoot: BOOT_RELOAD_WINDOW_MS + 1 })).toBe('when-hidden');
  });
});

describe('shouldReloadForChunkError', () => {
  const now = 1_800_000_000_000;
  it('reloads the first time', () => {
    expect(shouldReloadForChunkError(null, now)).toBe(true);
    expect(shouldReloadForChunkError('junk', now)).toBe(true);
  });
  it('does not loop within 30 s, but recovers on a later deploy', () => {
    expect(shouldReloadForChunkError(String(now - 5_000), now)).toBe(false);
    expect(shouldReloadForChunkError(String(now - 31_000), now)).toBe(true);
    expect(shouldReloadForChunkError(String(now + 60_000), now)).toBe(true);
  });
});

describe('version manifest helpers', () => {
  it('parses valid version.json payloads and rejects invalid ones', () => {
    expect(
      parseVersionManifest({
        version: '1.1.0',
        buildId: '20261217.205042',
        buildTime: '2026-12-17T20:50:42.000Z',
      }),
    ).toEqual({
      version: '1.1.0',
      buildId: '20261217.205042',
      buildTime: '2026-12-17T20:50:42.000Z',
    });
    expect(parseVersionManifest(null)).toBeNull();
    expect(parseVersionManifest({ version: '1.1.0' })).toBeNull();
  });

  it('detects when deployed buildId differs from running buildId', () => {
    const remote = { version: '1.1.1', buildId: '20261217.210000', buildTime: '2026-12-17T21:00:00.000Z' };
    expect(isRemoteNewer('20261217.205042', remote)).toBe(true);
    expect(isRemoteNewer('20261217.210000', remote)).toBe(false);
    expect(isRemoteNewer('', remote)).toBe(false);
    expect(isRemoteNewer('20261217.205042', null)).toBe(false);
  });

  it('formats version labels cleanly', () => {
    expect(formatVersionLabel('1.1.0', 'invalid')).toBe('v1.1.0');
    expect(formatVersionLabel('1.1.0', '2026-12-17T20:50:42.000Z')).toMatch(/^v1\.1\.0 · /);
  });

  it('adds and strips the force-refresh cache-buster param cleanly', () => {
    const busted = buildForceRefreshUrl('https://weather-app-bakyelli.web.app/?foo=1#bar', 12345);
    expect(busted).toBe('https://weather-app-bakyelli.web.app/?foo=1&_refresh=12345#bar');
    expect(stripRefreshParam(busted)).toBe('/?foo=1#bar');
    expect(stripRefreshParam('https://weather-app-bakyelli.web.app/')).toBeNull();
  });
});
