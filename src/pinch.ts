import type { Point } from './types'

export type PinchCursor = { x: number; y: number; pressed: boolean; scrolling: boolean }

export type PinchEvent =
  | { type: 'down'; x: number; y: number }
  | { type: 'move'; x: number; y: number; dx: number; dy: number }
  | { type: 'up'; x: number; y: number }
  | { type: 'scroll'; x: number; y: number; dy: number }

export type PinchFrame = { cursors: PinchCursor[]; events: PinchEvent[] }

/** Thumb tip to index tip, as a share of the palm length. */
const DOWN = 0.28
const UP = 0.42
/** The aim point follows the index tip only while the hand is this open. */
const AIM = 0.45
/** Index tip to wrist, as a share of the palm. A fist falls below this. A pinch stays above it. */
const REACH = 1.0
/** How long a hand may drop out of tracking before its pinch is released. */
const GRACE_MS = 300
/** Index and middle out, ring and pinky in: scroll a page by moving that hand up or down. */
const SCROLL_STEP = 28

type Track = {
  wrist: Point
  palm: number
  hover: Point
  anchor: Point
  grip: Point
  travel: Point
  pinched: boolean
  armed: boolean
  scrolling: boolean
  scrollY: number | null
  scrollAccum: number
  seen: number
}

function gap(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function out(hand: Point[], tip: number, joint: number): boolean {
  return gap(hand[tip], hand[0]) > gap(hand[joint], hand[0]) * 1.08
}

function isScroll(hand: Point[]): boolean {
  return out(hand, 8, 6) && out(hand, 12, 10) && !out(hand, 16, 14) && !out(hand, 20, 18)
}

function measure(hand: Point[]) {
  const palm = Math.max(gap(hand[0], hand[9]), 1e-3)
  return {
    wrist: hand[0],
    palm,
    ratio: gap(hand[4], hand[8]) / palm,
    reach: gap(hand[8], hand[0]) / palm,
    tip: hand[8],
    mid: { x: (hand[4].x + hand[8].x) / 2, y: (hand[4].y + hand[8].y) / 2 },
    scroll: isScroll(hand),
  }
}

/**
 * Turns tracked hands into a pointer per hand and one press at a time.
 *
 * Hands are 21 landmarks each, in screen pixels. A press lands where the index
 * finger was aimed before the fingers closed, because the fingertip moves as it
 * curls. A fist is never a press. Index + middle alone scrolls a page under the tip.
 */
export function createPinchTracker() {
  let tracks: Track[] = []
  let active: Track | null = null

  function position(track: Track): Point {
    return { x: track.anchor.x + track.travel.x, y: track.anchor.y + track.travel.y }
  }

  function update(hands: Point[][], now: number): PinchFrame {
    const events: PinchEvent[] = []
    const seen = hands.filter((hand) => hand.length >= 21).map(measure)

    const pairs: { hand: number; track: number; far: number }[] = []
    seen.forEach((hand, h) => {
      tracks.forEach((track, t) => {
        const far = gap(hand.wrist, track.wrist)
        if (far < Math.max(hand.palm, track.palm) * 3) pairs.push({ hand: h, track: t, far })
      })
    })
    pairs.sort((a, b) => a.far - b.far)
    const handOf = new Map<number, number>()
    const takenHands = new Set<number>()
    for (const pair of pairs) {
      if (handOf.has(pair.track) || takenHands.has(pair.hand)) continue
      handOf.set(pair.track, pair.hand)
      takenHands.add(pair.hand)
    }

    const next: Track[] = []
    tracks.forEach((track, t) => {
      const index = handOf.get(t)
      if (index === undefined) {
        if (now - track.seen <= GRACE_MS) {
          next.push(track)
          return
        }
        if (track === active) {
          const at = position(track)
          events.push({ type: 'up', x: at.x, y: at.y })
          active = null
        }
        return
      }
      const hand = seen[index]
      track.wrist = hand.wrist
      track.palm = hand.palm
      track.seen = now
      if (track.pinched) {
        track.scrolling = false
        track.scrollY = null
        track.scrollAccum = 0
        const grip = {
          x: track.grip.x + (hand.mid.x - track.grip.x) * 0.6,
          y: track.grip.y + (hand.mid.y - track.grip.y) * 0.6,
        }
        const dx = grip.x - track.grip.x
        const dy = grip.y - track.grip.y
        track.grip = grip
        track.travel = { x: track.travel.x + dx, y: track.travel.y + dy }
        const at = position(track)
        if (dx !== 0 || dy !== 0) events.push({ type: 'move', x: at.x, y: at.y, dx, dy })
        if (hand.ratio > UP) {
          track.pinched = false
          track.hover = hand.tip
          events.push({ type: 'up', x: at.x, y: at.y })
          if (track === active) active = null
        }
      } else {
        if (hand.ratio > UP) track.armed = true
        if (hand.ratio > AIM) {
          const blend = Math.max(0.25, Math.min(0.9, gap(hand.tip, track.hover) / (hand.palm * 0.6)))
          track.hover = {
            x: track.hover.x + (hand.tip.x - track.hover.x) * blend,
            y: track.hover.y + (hand.tip.y - track.hover.y) * blend,
          }
        }
        if (hand.scroll && !active) {
          track.scrolling = true
          if (track.scrollY == null) track.scrollY = hand.tip.y
          else {
            track.scrollAccum += hand.tip.y - track.scrollY
            track.scrollY = hand.tip.y
            while (Math.abs(track.scrollAccum) >= SCROLL_STEP) {
              const step = track.scrollAccum > 0 ? SCROLL_STEP : -SCROLL_STEP
              track.scrollAccum -= step
              events.push({ type: 'scroll', x: track.hover.x, y: track.hover.y, dy: step })
            }
          }
        } else {
          track.scrolling = false
          track.scrollY = null
          track.scrollAccum = 0
          if (track.armed && !active && hand.ratio < DOWN && hand.reach > REACH) {
            track.pinched = true
            track.anchor = track.hover
            track.grip = hand.mid
            track.travel = { x: 0, y: 0 }
            active = track
            events.push({ type: 'down', x: track.anchor.x, y: track.anchor.y })
          }
        }
      }
      next.push(track)
    })

    seen.forEach((hand, h) => {
      if (takenHands.has(h)) return
      next.push({
        wrist: hand.wrist,
        palm: hand.palm,
        hover: hand.ratio > AIM ? hand.tip : hand.mid,
        anchor: hand.tip,
        grip: hand.mid,
        travel: { x: 0, y: 0 },
        pinched: false,
        armed: hand.ratio > UP,
        scrolling: hand.scroll,
        scrollY: hand.scroll ? hand.tip.y : null,
        scrollAccum: 0,
        seen: now,
      })
    })

    tracks = next
    return {
      events,
      cursors: tracks.map((track) => {
        const at = track.pinched ? position(track) : track.hover
        return { x: at.x, y: at.y, pressed: track.pinched, scrolling: track.scrolling }
      }),
    }
  }

  return { update }
}
