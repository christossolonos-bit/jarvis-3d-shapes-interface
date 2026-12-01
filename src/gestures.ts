import type { Point } from './types'

export type GestureKind = 'pinch' | 'palm' | 'fist' | 'point' | 'scroll' | 'neutral'

export type GestureFrame = {
  kind: GestureKind
  indexTip: Point | null
  pinchEdge: 'down' | 'up' | null
  palmToggle: boolean
  fistEdge: boolean
  scrollPixels: number
}

const PINCH_DOWN = 0.28
const PINCH_UP = 0.4
const PALM_HOLD_MS = 450
const FIST_HOLD_MS = 280
const SCROLL_PIXELS = 28

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function fingerOut(points: Point[], tip: number, pip: number): boolean {
  return distance(points[tip], points[0]) > distance(points[pip], points[0]) * 1.08
}

function thumbOut(points: Point[]): boolean {
  return distance(points[4], points[9]) > distance(points[3], points[9]) * 1.02
}

export function poseOf(points: Point[]): { kind: GestureKind; pinchRatio: number } {
  const palm = Math.max(distance(points[0], points[9]), 1e-4)
  const pinchRatio = distance(points[4], points[8]) / palm
  const indexReach = distance(points[8], points[0]) / palm
  // A fist also brings the thumb and index together. A pinch keeps the index out.
  if (pinchRatio < PINCH_DOWN && indexReach > 1.15) return { kind: 'pinch', pinchRatio }
  const index = fingerOut(points, 8, 6)
  const middle = fingerOut(points, 12, 10)
  const ring = fingerOut(points, 16, 14)
  const pinky = fingerOut(points, 20, 18)
  if (index && middle && ring && pinky) return { kind: 'palm', pinchRatio }
  if (index && middle && !ring && !pinky) return { kind: 'scroll', pinchRatio }
  if (index && !middle && !ring && !pinky) return { kind: 'point', pinchRatio }
  if (!index && !middle && !ring && !pinky && !thumbOut(points)) return { kind: 'fist', pinchRatio }
  return { kind: 'neutral', pinchRatio }
}

function pickHand(hands: Point[][], previous: Point | null): Point[] | null {
  const usable = hands.filter((hand) => hand.length >= 21)
  if (!usable.length) return null
  if (!previous) return usable[0]
  let best = usable[0]
  let bestDistance = Infinity
  for (const hand of usable) {
    const gap = distance(hand[8], previous)
    if (gap < bestDistance) {
      best = hand
      bestDistance = gap
    }
  }
  return best
}

export function createGestureTracker() {
  let pinching = false
  let previousTip: Point | null = null
  let palmSince: number | null = null
  let palmOrigin: Point | null = null
  let palmArmed = true
  let fistSince: number | null = null
  let fistArmed = true
  let lastScrollY: number | null = null
  let scrollAccum = 0

  function idle(edge: 'up' | null): GestureFrame {
    return {
      kind: 'neutral',
      indexTip: null,
      pinchEdge: edge,
      palmToggle: false,
      fistEdge: false,
      scrollPixels: 0,
    }
  }

  return {
    update(hands: Point[][], now: number, viewHeight: number): GestureFrame {
      const hand = pickHand(hands, previousTip)
      if (!hand) {
        const edge = pinching ? 'up' : null
        pinching = false
        previousTip = null
        palmSince = null
        palmOrigin = null
        palmArmed = true
        fistSince = null
        fistArmed = true
        lastScrollY = null
        scrollAccum = 0
        return idle(edge)
      }

      const tip = hand[8]
      previousTip = tip
      const pose = poseOf(hand)
      const palmSize = Math.max(distance(hand[0], hand[9]), 1e-4)
      const indexReach = distance(hand[8], hand[0]) / palmSize
      let pinchEdge: 'down' | 'up' | null = null
      if (pinching) {
        if (pose.pinchRatio > PINCH_UP || indexReach < 1.05) {
          pinching = false
          pinchEdge = 'up'
        }
      } else if (pose.kind === 'pinch') {
        pinching = true
        pinchEdge = 'down'
      }
      const kind: GestureKind = pinching ? 'pinch' : pose.kind

      let palmToggle = false
      if (kind === 'palm') {
        if (palmSince == null || (palmOrigin && distance(tip, palmOrigin) > 0.08)) {
          palmSince = now
          palmOrigin = tip
        }
        if (palmArmed && now - palmSince >= PALM_HOLD_MS) {
          palmToggle = true
          palmArmed = false
        }
      } else {
        palmSince = null
        palmOrigin = null
        palmArmed = true
      }

      let fistEdge = false
      if (kind === 'fist') {
        if (fistSince == null) fistSince = now
        if (fistArmed && now - fistSince >= FIST_HOLD_MS) {
          fistEdge = true
          fistArmed = false
        }
      } else {
        fistSince = null
        fistArmed = true
      }

      let scrollPixels = 0
      if (kind === 'scroll') {
        if (lastScrollY != null) {
          scrollAccum += (tip.y - lastScrollY) * viewHeight
          if (Math.abs(scrollAccum) >= SCROLL_PIXELS) {
            scrollPixels = scrollAccum
            scrollAccum = 0
          }
        }
        lastScrollY = tip.y
      } else {
        lastScrollY = null
        scrollAccum = 0
      }

      return { kind, indexTip: tip, pinchEdge, palmToggle, fistEdge, scrollPixels }
    },
  }
}
