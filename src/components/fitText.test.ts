import { describe, expect, it } from 'vitest';
import { computeFitText } from './FitText';

describe('computeFitText', () => {
  it('keeps maxPx when text already fits', () => {
    expect(computeFitText(180, 320, 36, 20, 1)).toEqual({ fontSize: 36, shouldWrap: false });
    expect(computeFitText(320, 320, 36, 20, 1)).toEqual({ fontSize: 36, shouldWrap: false });
  });

  it('shrinks proportionally to fit long city names on 1 line above minPx', () => {
    // e.g. "İzmir Adnan Menderes Airport" (~475px at 36px) in a 328px hero
    const r = computeFitText(475, 328, 36, 20, 1);
    expect(r.shouldWrap).toBe(false);
    expect(r.fontSize).toBeGreaterThanOrEqual(22);
    expect(r.fontSize).toBeLessThan(36);
  });

  it('clamps to minPx with ellipsis on 1-line surfaces when extremely long', () => {
    const r = computeFitText(900, 320, 36, 20, 1);
    expect(r).toEqual({ fontSize: 20, shouldWrap: false });
  });

  it('wraps at minPx on 2-line surfaces when text still overflows at minPx', () => {
    // e.g. narrow city card (220px) with long airport name (~380px at 25px)
    const r = computeFitText(380, 220, 25, 17, 2);
    expect(r).toEqual({ fontSize: 17, shouldWrap: true });
  });

  it('stays single-line on 2-line surfaces when shrinking alone fits', () => {
    // e.g. "İzmir Adnan Menderes" (~280px at 25px) in a 235px city card
    const r = computeFitText(280, 235, 25, 17, 2);
    expect(r.shouldWrap).toBe(false);
    expect(r.fontSize).toBeGreaterThanOrEqual(20);
    expect(r.fontSize).toBeLessThan(25);
  });

  it('handles zero or invalid container width safely', () => {
    expect(computeFitText(200, 0, 27, 17, 2)).toEqual({ fontSize: 27, shouldWrap: false });
    expect(computeFitText(0, 200, 27, 17, 2)).toEqual({ fontSize: 27, shouldWrap: false });
  });
});
