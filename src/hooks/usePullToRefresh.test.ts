import { describe, expect, it } from 'vitest';
import { PULL_MAX_PX, PULL_THRESHOLD_PX, computePullDistance } from './usePullToRefresh';

describe('computePullDistance', () => {
  it('returns 0 within the initial deadzone or for upward/invalid deltas', () => {
    expect(computePullDistance(-20)).toBe(0);
    expect(computePullDistance(0)).toBe(0);
    expect(computePullDistance(8)).toBe(0);
    expect(computePullDistance(Number.NaN)).toBe(0);
  });

  it('applies damped rubber-band pull up to threshold and clamps at PULL_MAX_PX', () => {
    expect(computePullDistance(48)).toBeGreaterThan(0);
    expect(computePullDistance(48)).toBeLessThan(PULL_THRESHOLD_PX);
    expect(computePullDistance(150)).toBeGreaterThanOrEqual(PULL_THRESHOLD_PX);
    expect(computePullDistance(500)).toBe(PULL_MAX_PX);
  });
});
