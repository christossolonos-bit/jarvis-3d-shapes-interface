export type Rect = { x: number; y: number; w: number; h: number }

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function contains(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h
}

/** Map a screen point into a card body. Values can fall outside 0–1 during a drag. */
export function pointToCardUv(x: number, y: number, body: Rect): { u: number; v: number } {
  return {
    u: body.w > 0 ? (x - body.x) / body.w : 0,
    v: body.h > 0 ? (y - body.y) / body.h : 0,
  }
}

/**
 * Map a card UV into the captured window image.
 * The capture is the outer window, so this pixel lines up with that image,
 * and with the window's screen rectangle.
 */
export function cardUvToWindowPixel(
  u: number,
  v: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const uu = clamp(u, 0, 1)
  const vv = clamp(v, 0, 1)
  return {
    x: Math.round(uu * Math.max(0, width - 1)),
    y: Math.round(vv * Math.max(0, height - 1)),
  }
}
