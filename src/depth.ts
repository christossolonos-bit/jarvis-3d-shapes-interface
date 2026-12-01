import type { Point } from './types'

/** Nearest and farthest a held shape can go, in world units in front of the camera. */
export const MIN_DEPTH = 1.1
export const MAX_DEPTH = 6
/** Small changes in hand size are noise, not a push or pull. */
const DEAD_ZONE = 0.06
/** Above 1 makes a small push travel further. */
const REACH = 1.6

/**
 * How big the hand looks: the triangle between the wrist and the index and pinky knuckles.
 * It barely changes when the fingers close, so it works for a fist.
 * `aspect` is the video's width over height, so x and y are measured alike.
 */
export function palmSpan(hand: Point[], aspect: number): number {
  if (hand.length < 21) return 0
  const gap = (a: number, b: number): number =>
    Math.hypot((hand[a].x - hand[b].x) * aspect, hand[a].y - hand[b].y)
  return (gap(0, 5) + gap(0, 17) + gap(5, 17)) / 3
}

/**
 * Depth for a held shape. A hand that looks bigger is closer to the camera,
 * so the shape comes toward you; a smaller hand sends it away.
 */
export function depthFromSpan(startDepth: number, startSpan: number, span: number): number {
  if (startSpan <= 0 || span <= 0) return startDepth
  let ratio = startSpan / span
  if (Math.abs(ratio - 1) < DEAD_ZONE) ratio = 1
  else ratio = ratio > 1 ? ratio - DEAD_ZONE : ratio + DEAD_ZONE
  const depth = startDepth * Math.pow(ratio, REACH)
  return Math.max(MIN_DEPTH, Math.min(MAX_DEPTH, depth))
}
