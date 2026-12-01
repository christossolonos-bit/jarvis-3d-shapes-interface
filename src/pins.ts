import { FINGER_BONES, FINGER_NAMES, FINGER_TIPS } from './fingers'
import { coverRect, type Cover } from './hub-math'
import type { Point } from './types'

export type PinHand = {
  image: Point[]
  label?: string
  score?: number
}

function at(cover: Cover, point: Point): { x: number; y: number } {
  return {
    x: cover.x + point.x * cover.w,
    y: cover.y + point.y * cover.h,
  }
}

/**
 * Draw skeleton in the same cover-crop space as `object-fit: cover` video.
 * Landmarks must be in the video frame's native 0–1 space (not pre-mirrored).
 */
export function drawHandPins(
  ctx: CanvasRenderingContext2D,
  hands: PinHand[],
  width: number,
  height: number,
  videoWidth: number,
  videoHeight: number,
): void {
  ctx.clearRect(0, 0, width, height)
  const cover = coverRect(videoWidth, videoHeight, width, height)

  for (const hand of hands) {
    if (hand.image.length < 21) continue

    ctx.strokeStyle = 'rgba(120, 210, 255, 0.75)'
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    for (const bone of FINGER_BONES) {
      ctx.beginPath()
      bone.forEach((index, step) => {
        const point = at(cover, hand.image[index])
        if (step === 0) ctx.moveTo(point.x, point.y)
        else ctx.lineTo(point.x, point.y)
      })
      ctx.stroke()
    }

    ctx.beginPath()
    const palm = [0, 5, 9, 13, 17, 0]
    palm.forEach((index, step) => {
      const point = at(cover, hand.image[index])
      if (step === 0) ctx.moveTo(point.x, point.y)
      else ctx.lineTo(point.x, point.y)
    })
    ctx.strokeStyle = 'rgba(100, 200, 255, 0.45)'
    ctx.stroke()

    for (let index = 0; index < 21; index += 1) {
      const tip = FINGER_TIPS.includes(index)
      const point = at(cover, hand.image[index])
      const r = tip ? 5 : index === 0 || index === 9 ? 4 : 2.4
      ctx.beginPath()
      ctx.arc(point.x, point.y, r, 0, Math.PI * 2)
      ctx.fillStyle = tip ? '#ffcc66' : index === 0 ? '#7ecbff' : '#e8f7ff'
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
  }
}

export function handShapeLines(hand: PinHand): string[] {
  if (hand.image.length < 21) return ['Hand incomplete']
  const wrist = hand.image[0]
  const palm = Math.max(Math.hypot(hand.image[9].x - wrist.x, hand.image[9].y - wrist.y), 1e-4)
  const side = hand.label || 'Hand'
  const conf = hand.score != null ? ` ${(hand.score * 100).toFixed(0)}%` : ''
  const lines = [`${side}${conf}`]
  FINGER_NAMES.forEach((name, finger) => {
    const tip = hand.image[FINGER_TIPS[finger]]
    const reach = Math.hypot(tip.x - wrist.x, tip.y - wrist.y) / palm
    const extended = reach > 1.15
    lines.push(
      `${name.padEnd(6)} ${extended ? 'open' : 'curl'}  reach ${reach.toFixed(2)}  tip (${tip.x.toFixed(2)}, ${tip.y.toFixed(2)})`,
    )
  })
  return lines
}
