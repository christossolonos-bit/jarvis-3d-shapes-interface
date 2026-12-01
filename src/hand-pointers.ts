import { createVecFilter } from './hand-space'
import type { Point } from './types'

/**
 * Smoothing for the aim point, in the video's own 0–1 units.
 * Low minCutoff calms the jitter when the hand rests; high beta keeps fast moves snappy.
 */
const MIN_CUTOFF = 1.0
const BETA = 8

type Filter = ReturnType<typeof createVecFilter>

/** Unique key per hand. Two hands can get the same handedness label; keep them apart. */
export function handKeys(labels: string[]): string[] {
  const seen = new Set<string>()
  return labels.map((label, index) => {
    let key = label || `hand-${index}`
    if (seen.has(key)) key = `${key}-${index}`
    seen.add(key)
    return key
  })
}

/**
 * The hand that drives the cursor and menu.
 * Keep last frame's primary while it is still seen, so it does not flip between hands.
 * Otherwise take a grabbing hand first, then the first hand.
 */
export function pickPrimary(
  hands: Array<{ key: string; grabbing: boolean }>,
  previous: string | null,
): string | null {
  if (!hands.length) return null
  if (previous && hands.some((hand) => hand.key === previous)) return previous
  return (hands.find((hand) => hand.grabbing) ?? hands[0]).key
}

/** One smoothing filter per hand; reset when the aim jumps between fingertip and fist. */
export function createAimSmoother() {
  const filters = new Map<string, { filter: Filter; grabbing: boolean }>()

  return {
    next(key: string, aim: Point, grabbing: boolean, now: number): Point {
      let entry = filters.get(key)
      if (!entry) {
        entry = { filter: createVecFilter(MIN_CUTOFF, BETA), grabbing }
        filters.set(key, entry)
      }
      if (entry.grabbing !== grabbing) {
        entry.filter.reset()
        entry.grabbing = grabbing
      }
      const out = entry.filter.next({ x: aim.x, y: aim.y, z: 0 }, now)
      return { x: out.x, y: out.y }
    },
    /** Forget hands that left the frame. */
    keep(live: Set<string>): void {
      for (const key of [...filters.keys()]) {
        if (!live.has(key)) filters.delete(key)
      }
    },
  }
}
