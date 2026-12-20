import { describe, expect, it } from 'vitest';
import { computeAutoScrollVelocity, findReorderTarget, moveItemInOrder, type CardRect } from './listReorder';

function singleColRects(ids: string[], height = 124, gap = 12, top0 = 100): CardRect[] {
  return ids.map((id, i) => ({
    id,
    left: 16,
    right: 374,
    top: top0 + i * (height + gap),
    bottom: top0 + i * (height + gap) + height,
  }));
}

describe('findReorderTarget (single column)', () => {
  const order = ['a', 'b', 'c', 'd'];
  const rects = singleColRects(order); // a:100..224, b:236..360, c:372..496, d:508..632

  it('swaps downward once card center crosses 10% into the next static slot, ignoring horizontal drift', () => {
    // Dragging 'a' downward onto 'b' (236..360, 10% inset = 248.4)
    expect(findReorderTarget('a', 5, 240, order, rects)).toBeNull();
    expect(findReorderTarget('a', 5, 255, order, rects)).toBe(1);
  });

  it('swaps upward once card center crosses 10% into the previous static slot', () => {
    // Dragging 'c' upward onto 'b' (236..360, bottom - 10% = 347.6)
    expect(findReorderTarget('c', 180, 355, order, rects)).toBeNull();
    expect(findReorderTarget('c', 180, 340, order, rects)).toBe(1);
  });

  it('never oscillates back at the same coordinate immediately after swapping', () => {
    // Drag 'b' upward to centerY=205 (inside 'a' 100..224 with 10% inset -> swaps to index 0)
    const target = findReorderTarget('b', 180, 205, order, rects);
    expect(target).toBe(0);
    const swappedOrder = moveItemInOrder(order, 'b', target!)!;
    const swappedRects = singleColRects(swappedOrder);
    // At the exact same centerY=205, 'b' is now in slot 0 and 'a' is in slot 1 (236..360): must NOT swap back!
    expect(findReorderTarget('b', 180, 205, swappedOrder, swappedRects)).toBeNull();
  });

  it('jumps to first/last when dragged past the list extremes', () => {
    expect(findReorderTarget('c', 180, 40, order, rects)).toBe(0);
    expect(findReorderTarget('a', 180, 40, order, rects)).toBeNull();
    expect(findReorderTarget('b', 180, 700, order, rects)).toBe(3);
    expect(findReorderTarget('d', 180, 700, order, rects)).toBeNull();
  });
});

describe('findReorderTarget (two-column tablet grid)', () => {
  const order = ['a', 'b', 'c', 'd'];
  const rects: CardRect[] = [
    { id: 'a', left: 24, right: 350, top: 100, bottom: 224 },
    { id: 'b', left: 364, right: 690, top: 100, bottom: 224 },
    { id: 'c', left: 24, right: 350, top: 238, bottom: 362 },
    { id: 'd', left: 364, right: 690, top: 238, bottom: 362 },
  ];

  it('matches the hovered card in 2D', () => {
    expect(findReorderTarget('a', 500, 160, order, rects)).toBe(1);
    expect(findReorderTarget('a', 500, 300, order, rects)).toBe(3);
    expect(findReorderTarget('d', 100, 160, order, rects)).toBe(0);
  });

  it('returns null when hovering the gap between columns', () => {
    expect(findReorderTarget('a', 357, 160, order, rects)).toBeNull();
  });
});

describe('moveItemInOrder', () => {
  it('reorders cleanly and returns null on no-op', () => {
    expect(moveItemInOrder(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveItemInOrder(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveItemInOrder(['a', 'b', 'c'], 'b', 1)).toBeNull();
    expect(moveItemInOrder(['a', 'b', 'c'], 'missing', 0)).toBeNull();
  });
});

describe('computeAutoScrollVelocity', () => {
  it('scrolls up near top, down near bottom, and 0 in the middle', () => {
    expect(computeAutoScrollVelocity(400, 0, 800)).toBe(0);
    expect(computeAutoScrollVelocity(20, 0, 800)).toBeLessThan(0);
    expect(computeAutoScrollVelocity(760, 0, 800)).toBeGreaterThan(0);
    expect(computeAutoScrollVelocity(0, 0, 800)).toBeLessThan(computeAutoScrollVelocity(60, 0, 800));
  });
});
