import type { Point } from './types'

export type Cover = { x: number; y: number; w: number; h: number }

export function coverRect(srcW: number, srcH: number, dstW: number, dstH: number): Cover {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
    return { x: 0, y: 0, w: Math.max(dstW, 0), h: Math.max(dstH, 0) }
  }
  const scale = Math.max(dstW / srcW, dstH / srcH)
  const w = srcW * scale
  const h = srcH * scale
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h }
}

export function tipToNdc(
  tip: Point,
  cover: Cover,
  viewW: number,
  viewH: number,
): { x: number; y: number; sx: number; sy: number } {
  const sx = cover.x + tip.x * cover.w
  const sy = cover.y + tip.y * cover.h
  return {
    x: viewW > 0 ? (sx / viewW) * 2 - 1 : 0,
    y: viewH > 0 ? -((sy / viewH) * 2 - 1) : 0,
    sx,
    sy,
  }
}

/**
 * Stretch a hand position away from a point just above the middle of the screen,
 * so a hand that stays inside the camera frame can still reach the screen corners.
 */
export function reachPoint(x: number, y: number, viewW: number, viewH: number, gain = 1.4): Point {
  const cx = viewW / 2
  const cy = viewH * 0.42
  return { x: cx + (x - cx) * gain, y: cy + (y - cy) * gain }
}

export function wrapAngle(angle: number): number {
  let value = angle
  while (value > Math.PI) value -= Math.PI * 2
  while (value < -Math.PI) value += Math.PI * 2
  return value
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
