import { describe, expect, it } from 'vitest';
import { BOOT_RELOAD_WINDOW_MS, shouldReloadForChunkError, updateReloadPolicy } from './pwaPolicy';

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
