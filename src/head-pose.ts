import type { Point } from './types'

/**
 * Which way the head points, from the face landmarks, as seen by you on the mirrored screen.
 * yaw: + when you turn your head to your right. pitch: + when you look up. roll: + when you tilt
 * your head toward your right shoulder. All roughly in radians; small and noisy, so smooth them.
 */
export type HeadPose = { yaw: number; pitch: number; roll: number }

// MediaPipe face mesh points.
const NOSE_TIP = 1
const CHIN = 152
const FOREHEAD = 10
const EYE_A = 33 // outer corner of the eye on the image's left
const EYE_B = 263 // outer corner of the eye on the image's right
const CHEEK_A = 234
const CHEEK_B = 454

/**
 * `aspect` is the video's width over height, so x and y are measured alike.
 * The video is not mirrored, but the screen is, so left and right are flipped here.
 */
export function headPose(points: Point[], aspect: number): HeadPose | null {
  if (points.length < 468) return null
  const p = (i: number): Point => ({ x: points[i].x * aspect, y: points[i].y })
  const nose = p(NOSE_TIP)
  const a = p(CHEEK_A)
  const b = p(CHEEK_B)
  const width = Math.hypot(b.x - a.x, b.y - a.y)
  if (width < 1e-4) return null
  // Nose left or right of the cheeks' middle. In the camera image, turning to your right moves the nose to the image's left.
  const yaw = -(((nose.x - (a.x + b.x) / 2) / width) * 2)
  // Nose above or below the middle of forehead and chin.
  const top = p(FOREHEAD)
  const chin = p(CHIN)
  const height = Math.max(Math.hypot(chin.x - top.x, chin.y - top.y), 1e-4)
  const pitch = -(((nose.y - (top.y + chin.y) / 2) / height) * 2) - 0.1
  // The line between the eyes; mirrored, so the sign flips.
  const eyeA = p(EYE_A)
  const eyeB = p(EYE_B)
  const roll = -Math.atan2(eyeB.y - eyeA.y, eyeB.x - eyeA.x)
  return { yaw, pitch, roll }
}

/** Smooth a pose toward a new reading; `amount` 0–1 per frame. */
export function smoothPose(from: HeadPose, to: HeadPose, amount: number): HeadPose {
  return {
    yaw: from.yaw + (to.yaw - from.yaw) * amount,
    pitch: from.pitch + (to.pitch - from.pitch) * amount,
    roll: from.roll + (to.roll - from.roll) * amount,
  }
}
