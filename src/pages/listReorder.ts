/**
 * Pure geometry and state helpers for long-press / drag-to-reorder in ListPage.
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
 * Given the dragged card id, current pointer coordinates, current order, and bounding rects
 * of all reorderable cards, returns the target index to move `draggedId` to (or null if the
 * order should stay unchanged).
 */
export function findReorderTarget(
  draggedId: string,
  pointerX: number,
  pointerY: number,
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
  if (pointerY < minTop) {
    return currentIndex === 0 ? null : 0;
  }
  if (pointerY > maxBottom) {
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

      if (i < currentIndex) {
        // Moving upward: swap once pointer crosses into the upper 60% of the sibling card.
        if (pointerY >= r.top - 16 && pointerY <= r.top + h * 0.6) {
          return i;
        }
      } else {
        // Moving downward: swap once pointer crosses into the lower 60% of the sibling card.
        if (pointerY >= r.top + h * 0.4 && pointerY <= r.bottom + 16) {
          return i;
        }
      }
    }
    return null;
  }

  // Multi-column grid (tablet / iPad): 2D hit-test with slight vertical inset to avoid edge jitter.
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    if (id === draggedId) continue;
    const r = byId.get(id);
    if (!r) continue;
    const insetY = (r.bottom - r.top) * 0.1;
    if (pointerX >= r.left && pointerX <= r.right && pointerY >= r.top + insetY && pointerY <= r.bottom - insetY) {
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
