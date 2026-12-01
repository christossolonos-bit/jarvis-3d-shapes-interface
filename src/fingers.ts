import type { Point } from './types'

export const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const
export const FINGER_TIPS = [4, 8, 12, 16, 20]
export const FINGER_JOINTS = [3, 6, 10, 14, 18]
export const FINGER_BONES = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [0, 9, 10, 11, 12],
  [0, 13, 14, 15, 16],
  [0, 17, 18, 19, 20],
]

export type WindowEdge =
  | 'body'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'

const EDGE_MARGIN = 0.16

export function fingerReach(hand: Point[], finger: number): number {
  const palm = Math.max(Math.hypot(hand[9].x - hand[0].x, hand[9].y - hand[0].y), 1e-4)
  const tip = FINGER_TIPS[finger]
  return Math.hypot(hand[tip].x - hand[0].x, hand[tip].y - hand[0].y) / palm
}

export function fingerExtended(hand: Point[], finger: number): boolean {
  const tip = FINGER_TIPS[finger]
  const joint = FINGER_JOINTS[finger]
  return (
    Math.hypot(hand[tip].x - hand[0].x, hand[tip].y - hand[0].y) >
    Math.hypot(hand[joint].x - hand[0].x, hand[joint].y - hand[0].y) * 1.08
  )
}

export function closedFingers(hand: Point[]): number {
  let count = 0
  for (let finger = 1; finger < 5; finger += 1) {
    if (!fingerExtended(hand, finger)) count += 1
  }
  return count
}

/**
 * Closed-fist grab. Wide hysteresis so the grip does not drop mid-drag.
 */
export function isGrabbing(hand: Point[], wasGrabbing = false): boolean {
  if (hand.length < 21) return false
  const closed = closedFingers(hand)
  const thumbIn =
    Math.hypot(hand[4].x - hand[9].x, hand[4].y - hand[9].y) <=
    Math.hypot(hand[3].x - hand[9].x, hand[3].y - hand[9].y) * 1.25
  // Start needs a clear fist; release only when the hand opens a lot.
  if (wasGrabbing) return closed >= 1
  return closed >= 3 && thumbIn
}

/** Palm / knuckle center — better grab cursor than a curled fingertip. */
export function grabPoint(hand: Point[]): Point {
  if (hand.length < 21) return { x: 0.5, y: 0.5 }
  return {
    x: (hand[0].x + hand[5].x + hand[9].x + hand[13].x + hand[17].x) / 5,
    y: (hand[0].y + hand[5].y + hand[9].y + hand[13].y + hand[17].y) / 5,
  }
}

export function edgeAt(u: number, v: number): WindowEdge {
  const left = u < EDGE_MARGIN
  const right = u > 1 - EDGE_MARGIN
  const top = v < EDGE_MARGIN
  const bottom = v > 1 - EDGE_MARGIN
  if (top && left) return 'top-left'
  if (top && right) return 'top-right'
  if (bottom && left) return 'bottom-left'
  if (bottom && right) return 'bottom-right'
  if (left) return 'left'
  if (right) return 'right'
  if (top) return 'top'
  if (bottom) return 'bottom'
  return 'body'
}

export function edgeAffects(edge: WindowEdge, side: 'left' | 'right' | 'top' | 'bottom'): boolean {
  return edge === side || edge.startsWith(`${side}-`) || edge.endsWith(`-${side}`)
}
