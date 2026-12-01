/**
 * Hand-motion physics for the holograms: throwing a shape away and spinning one with a swipe.
 * All speeds are in screen pixels per second.
 */

export type Sample = { x: number; y: number; t: number }
export type Velocity = { x: number; y: number }

/** Release speed that counts as a throw. A normal drag ends well below this. */
export const THROW_SPEED = 1400
/** Open-hand speed that starts to spin a shape it passes over. Reaching for a shape stays below it. */
export const SPIN_SPEED = 800
/** How quickly a spin dies down (per second). */
export const SPIN_DAMPING = 0.9
/** Fastest spin, radians per second. */
export const MAX_SPIN = 14

/** Keep only the last `windowMs` of a trail. */
export function trimTrail(trail: Sample[], now: number, windowMs = 200): void {
  while (trail.length && now - trail[0].t > windowMs) trail.shift()
}

function velocityBetween(trail: Sample[], from: number, to: number): Velocity | null {
  const part = trail.filter((s) => s.t >= from && s.t <= to)
  if (part.length < 2) return null
  const a = part[0]
  const b = part[part.length - 1]
  const dt = (b.t - a.t) / 1000
  if (dt < 0.025) return null
  return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt }
}

/**
 * Hand speed at the moment of release.
 * Opening a fist takes a moment and the hand slows while it opens,
 * so also look a little further back and keep the faster reading.
 */
export function releaseVelocity(trail: Sample[]): Velocity {
  if (trail.length < 2) return { x: 0, y: 0 }
  const end = trail[trail.length - 1].t
  const recent = velocityBetween(trail, end - 120, end)
  const earlier = velocityBetween(trail, end - 170, end - 40)
  const options = [recent, earlier].filter((v): v is Velocity => Boolean(v))
  if (!options.length) return { x: 0, y: 0 }
  return options.reduce((best, v) => (Math.hypot(v.x, v.y) > Math.hypot(best.x, best.y) ? v : best))
}

export function isThrow(velocity: Velocity): boolean {
  return Math.hypot(velocity.x, velocity.y) >= THROW_SPEED
}

/** Smoothed hand velocity from one frame to the next. */
export function nextVelocity(previous: Velocity, from: Sample, to: Sample): Velocity {
  const dt = (to.t - from.t) / 1000
  if (dt <= 0 || dt > 0.25) return { x: 0, y: 0 }
  const instant = { x: (to.x - from.x) / dt, y: (to.y - from.y) / dt }
  return {
    x: previous.x + (instant.x - previous.x) * 0.5,
    y: previous.y + (instant.y - previous.y) * 0.5,
  }
}

const clampSpin = (value: number): number => Math.max(-MAX_SPIN, Math.min(MAX_SPIN, value))

/**
 * Spin from a swipe, like turning a globe: the front of the shape moves with the hand.
 * Returns radians per second around the screen's vertical (y) and horizontal (x) axes.
 * `radiusPx` is the shape's size on screen.
 */
export function swipeSpin(
  current: { x: number; y: number },
  hand: Velocity,
  radiusPx: number,
): { x: number; y: number } {
  const speed = Math.hypot(hand.x, hand.y)
  if (speed < SPIN_SPEED) return current
  const r = Math.max(radiusPx, 40)
  const target = { y: hand.x / r, x: hand.y / r }
  // Blend toward the hand's surface speed, so one quick pass is enough but it does not jump.
  return {
    x: clampSpin(current.x + (target.x - current.x) * 0.5),
    y: clampSpin(current.y + (target.y - current.y) * 0.5),
  }
}

/** Spin after `dt` seconds of damping. Tiny spins stop. */
export function dampSpin(spin: { x: number; y: number }, dt: number): { x: number; y: number } {
  const keep = Math.exp(-SPIN_DAMPING * dt)
  const x = spin.x * keep
  const y = spin.y * keep
  return Math.hypot(x, y) < 0.02 ? { x: 0, y: 0 } : { x, y }
}
