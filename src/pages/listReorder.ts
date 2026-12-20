/**
 * Pure geometry and state helpers for long-press / drag-to-reorder in ListPage.
 * Hit-testing operates strictly on static layout slot rects (unaffected by CSS transforms),
 * preventing mid-transition FLIP animations from causing swap oscillation/wobble.
 * Unit-tested in listReorder.test.ts.
 */

export const LONG_PRESS_MS = 300;
export const HOLD_MOVE_SLOP_PX = 8;

export interface CardRect {
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Given the dragged card id, the dragged card's current visual center `(centerX, centerY)`
 * in scroll-content coordinates, the current order, and the **static layout slot rects** of
 * all reorderable cards, returns the target index to move `draggedId` to (or null if unchanged).
 */
export function findReorderTarget(
  draggedId: string,
  centerX: number,
  centerY: number,
  order: readonly string[],
  rects: readonly CardRect[],
): number | null {
  const currentIndex = order.indexOf(draggedId);
  if (currentIndex < 0 || order.length < 2 || rects.length < 2) return null;

  const byId = new Map<string, CardRect>();
  let minLeft = Infinity;
  let maxLeft = -Infinity;
  let minTop = Infinity;
  let maxBottom = -Infinity;

  for (const r of rects) {
    byId.set(r.id, r);
    if (r.left < minLeft) minLeft = r.left;
    if (r.left > maxLeft) maxLeft = r.left;
    if (r.top < minTop) minTop = r.top;
    if (r.bottom > maxBottom) maxBottom = r.bottom;
  }

  const isSingleColumn = maxLeft - minLeft < 40;

  // Clamped extremes: dragging past the top or bottom of the list jumps cleanly to first/last.
  if (centerY < minTop) {
    return currentIndex === 0 ? null : 0;
  }
  if (centerY > maxBottom) {
    return currentIndex === order.length - 1 ? null : order.length - 1;
  }

  if (isSingleColumn) {
    for (let i = 0; i < order.length; i++) {
      const id = order[i];
      if (id === draggedId) continue;
      const r = byId.get(id);
      if (!r) continue;
      const h = r.bottom - r.top;
      if (h <= 0) continue;

      // 10% inset creates a ~37px symmetric deadband across adjacent slots so a swap never oscillates.
      const inset = h * 0.1;
      if (i < currentIndex) {
        if (centerY >= r.top && centerY <= r.bottom - inset) {
          return i;
        }
      } else {
        if (centerY >= r.top + inset && centerY <= r.bottom) {
          return i;
        }
      }
    }
    return null;
  }

  // Multi-column grid (tablet / iPad): 2D hit-test with 10% inset on both axes to avoid edge jitter.
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    if (id === draggedId) continue;
    const r = byId.get(id);
    if (!r) continue;
    const insetX = (r.right - r.left) * 0.1;
    const insetY = (r.bottom - r.top) * 0.1;
    if (
      centerX >= r.left + insetX &&
      centerX <= r.right - insetX &&
      centerY >= r.top + insetY &&
      centerY <= r.bottom - insetY
    ) {
      return i;
    }
  }
  return null;
}

/** Moves `draggedId` to `targetIndex`, returning null if the order would not change. */
export function moveItemInOrder(order: readonly string[], draggedId: string, targetIndex: number): string[] | null {
  const from = order.indexOf(draggedId);
  if (from < 0 || targetIndex < 0 || targetIndex >= order.length || from === targetIndex) return null;
  const next = order.filter((id) => id !== draggedId);
  next.splice(targetIndex, 0, draggedId);
  return next;
}

/**
 * Computes smooth per-frame vertical auto-scroll velocity (px/frame) when dragging near the
 * top or bottom edge of the scroll container (leaving extra bottom margin for the search pill).
 */
export function computeAutoScrollVelocity(pointerY: number, containerTop: number, containerBottom: number): number {
  const TOP_ZONE = 84;
  const BOTTOM_ZONE = 128;
  const MAX_SPEED = 14;

  const topDist = pointerY - containerTop;
  if (topDist < TOP_ZONE) {
    const t = Math.min(1, Math.max(0, (TOP_ZONE - topDist) / TOP_ZONE));
    return -Math.round(3 + t * (MAX_SPEED - 3));
  }

  const bottomDist = containerBottom - pointerY;
  if (bottomDist < BOTTOM_ZONE) {
    const t = Math.min(1, Math.max(0, (BOTTOM_ZONE - bottomDist) / BOTTOM_ZONE));
    return Math.round(3 + t * (MAX_SPEED - 3));
  }

  return 0;
}
