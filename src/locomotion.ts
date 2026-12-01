import type { Point } from './types'

export type LocomotionInput = {
  /** Normalized landmarks (mirrored), 21 points. */
  landmarks: Point[]
  now: number
}

export type LocomotionFrame = {
  /** Walk along look: positive = forward, negative = back. */
  forward: number
  /** Yaw rate: positive = turn right, negative = turn left. */
  turn: number
  active: boolean
}

const PALM_DEAD = 0.035
const TURN_DEAD = 0.012
const FORWARD_GAIN = 4.2
const TURN_GAIN = 3.4
const MAX_FORWARD = 1
const MAX_TURN = 1.2
const GRACE_MS = 280

function gap(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function fingerOut(points: Point[], tip: number, joint: number): boolean {
  return gap(points[tip], points[0]) > gap(points[joint], points[0]) * 1.08
}

/** Open palm: index through pinky extended. A fist or pinch is not locomotion. */
export function isSteerHand(points: Point[]): boolean {
  if (points.length < 21) return false
  const palm = Math.max(gap(points[0], points[9]), 1e-4)
  const pinch = gap(points[4], points[8]) / palm
  if (pinch < 0.35) return false
  return fingerOut(points, 8, 6) && fingerOut(points, 12, 10) && fingerOut(points, 16, 14) && fingerOut(points, 20, 18)
}

function palmSize(points: Point[]): number {
  return Math.max(gap(points[0], points[9]), 1e-4)
}

/**
 * Push the open hand toward the camera (hand grows) to walk forward.
 * Pull it back (hand shrinks) to walk backward.
 * Slide left / right to turn.
 */
export function createLocomotion() {
  let baseline = 0
  let lastX: number | null = null
  let lastNow = 0
  let seen = 0
  let armed = false

  function idle(): LocomotionFrame {
    return { forward: 0, turn: 0, active: false }
  }

  function update(input: LocomotionInput | null): LocomotionFrame {
    if (!input || !isSteerHand(input.landmarks)) {
      if (input && input.now - seen > GRACE_MS) {
        baseline = 0
        lastX = null
        armed = false
      }
      return idle()
    }
    seen = input.now
    const palm = palmSize(input.landmarks)
    const x = input.landmarks[9].x
    if (!armed) {
      baseline = palm
      lastX = x
      lastNow = input.now
      armed = true
      return { forward: 0, turn: 0, active: true }
    }
    const dt = Math.max(0.016, Math.min(0.08, (input.now - lastNow) / 1000))
    lastNow = input.now
    // Hand closer to the camera looks larger → push → forward.
    const depth = (palm - baseline) / Math.max(baseline, 1e-3)
    let forward = 0
    if (Math.abs(depth) > PALM_DEAD) {
      forward = Math.max(-MAX_FORWARD, Math.min(MAX_FORWARD, depth * FORWARD_GAIN))
      baseline += (palm - baseline) * 0.08
    }
    let turn = 0
    if (lastX != null) {
      const dx = (x - lastX) / dt
      // Mirrored camera: hand moving to screen-left is world turn left (negative yaw rate if +yaw is right).
      if (Math.abs(dx) > TURN_DEAD / dt) {
        turn = Math.max(-MAX_TURN, Math.min(MAX_TURN, -dx * TURN_GAIN * 0.02))
      }
    }
    lastX = x
    return { forward, turn, active: true }
  }

  return { update }
}
