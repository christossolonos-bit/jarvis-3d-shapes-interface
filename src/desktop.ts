import { clamp } from './hub-math'
import type { HubApp } from './types'

export type Rect = { x: number; y: number; w: number; h: number }
export type Stage = { w: number; h: number }

export type Zone =
  | 'close'
  | 'title'
  | 'body'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'

/** Height of the grab bar drawn above the app picture. */
export const TITLE = 46
/** Width of the resize band. It sits outside the window, so the whole app stays clickable. */
export const HALO = 30
/** How far a held window lifts toward the viewer, in pixels. */
export const LIFT = 70
/** Must match the CSS perspective on #stage. */
export const PERSPECTIVE = 1600
/** Largest tilt, in radians, for a window at the far left or right. */
export const TILT_MAX = 0.45

const CLOSE = 52
const DOCK = 140
const MIN_W = 280
const MIN_H = 180

export function onDesk(rect: Rect, viewW: number, viewH: number): Rect {
  const floor = Math.max(200, viewH - DOCK)
  let { x, y, w, h } = rect
  w = clamp(w, MIN_W, Math.max(MIN_W, viewW - 16))
  h = clamp(h, MIN_H, Math.max(MIN_H, floor - 16))
  x = clamp(x, 8, Math.max(8, viewW - w - 8))
  y = clamp(y, 8, Math.max(8, floor - h))
  return { x, y, w, h }
}

export function chrome(viewW: number, viewH: number): { plus: Rect; trash: Rect; lyra: Rect } {
  const size = 86
  const margin = 28
  return {
    plus: { x: margin, y: viewH - margin - size, w: size, h: size },
    trash: { x: viewW - margin - size, y: viewH - margin - size, w: size, h: size },
    lyra: { x: viewW / 2 - size / 2, y: viewH - margin - size, w: size, h: size },
  }
}

export function freshRect(index: number, viewW: number, viewH: number): Rect {
  const w = clamp(viewW * 0.46, 420, 900)
  const h = clamp(viewH * 0.55, 300, 660)
  return onDesk(
    {
      x: (viewW - w) / 2 + ((index % 5) - 2) * 90,
      y: (viewH - DOCK - h) / 2 + ((index % 3) - 1) * 40,
      w,
      h,
    },
    viewW,
    viewH,
  )
}

export function placedRect(app: HubApp, index: number, viewW: number, viewH: number): Rect {
  const saved =
    app.w && app.h && app.w >= 160 && app.h >= 120 && app.x >= 0 && app.y >= 0 && app.x < viewW && app.y < viewH
      ? { x: app.x, y: app.y, w: app.w, h: app.h }
      : freshRect(index, viewW, viewH)
  return onDesk(saved, viewW, viewH)
}

/** The part of a window that shows the app. */
export function contentRect(rect: Rect): Rect {
  return { x: rect.x, y: rect.y + TITLE, w: rect.w, h: Math.max(1, rect.h - TITLE) }
}

/**
 * Size a window so its picture area has the app's own shape.
 * `aspect` is the app's height divided by its width. The width is kept when it fits.
 */
export function fitAspect(rect: Rect, aspect: number, viewW: number, viewH: number): Rect {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return onDesk(rect, viewW, viewH)
  const maxH = Math.max(MIN_H, viewH - DOCK - 16)
  let w = clamp(rect.w, MIN_W, Math.max(MIN_W, viewW - 16))
  let h = w * aspect + TITLE
  if (h > maxH) {
    h = maxH
    w = Math.max(MIN_W, (h - TITLE) / aspect)
  }
  if (h < MIN_H) {
    h = MIN_H
    w = clamp((h - TITLE) / aspect, MIN_W, Math.max(MIN_W, viewW - 16))
  }
  return onDesk({ x: rect.x, y: rect.y, w, h }, viewW, viewH)
}

/** Where a point falls on a window, in the window's own flat coordinates. */
export function zoneAt(rect: Rect, x: number, y: number): Zone | null {
  const left = x < rect.x
  const right = x > rect.x + rect.w
  const top = y < rect.y
  const bottom = y > rect.y + rect.h
  if (!left && !right && !top && !bottom) {
    if (y - rect.y >= TITLE) return 'body'
    return rect.x + rect.w - x <= CLOSE ? 'close' : 'title'
  }
  if (x < rect.x - HALO || x > rect.x + rect.w + HALO || y < rect.y - HALO || y > rect.y + rect.h + HALO) return null
  if (top && left) return 'top-left'
  if (top && right) return 'top-right'
  if (bottom && left) return 'bottom-left'
  if (bottom && right) return 'bottom-right'
  if (left) return 'left'
  if (right) return 'right'
  if (top) return 'top'
  return 'bottom'
}

export function contains(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x <= rect.x + rect.w && y <= rect.y + rect.h
}

export function movedRect(origin: Rect, dx: number, dy: number, viewW: number, viewH: number): Rect {
  return onDesk({ ...origin, x: origin.x + dx, y: origin.y + dy }, viewW, viewH)
}

export function resizedRect(origin: Rect, zone: Zone, dx: number, dy: number, viewW: number, viewH: number): Rect {
  let { x, y, w, h } = origin
  const onLeft = zone === 'left' || zone === 'top-left' || zone === 'bottom-left'
  const onRight = zone === 'right' || zone === 'top-right' || zone === 'bottom-right'
  const onTop = zone === 'top' || zone === 'top-left' || zone === 'top-right'
  const onBottom = zone === 'bottom' || zone === 'bottom-left' || zone === 'bottom-right'
  if (onLeft) {
    const next = Math.max(MIN_W, w - dx)
    x += w - next
    w = next
  }
  if (onRight) w = Math.max(MIN_W, w + dx)
  if (onTop) {
    const next = Math.max(MIN_H, h - dy)
    y += h - next
    h = next
  }
  if (onBottom) h = Math.max(MIN_H, h + dy)
  return onDesk({ x, y, w, h }, viewW, viewH)
}

/**
 * Windows turn to face the middle of the screen, like panels on a curved wall.
 * A window left of center has its outer edge nearer the viewer.
 */
export function tiltOf(rect: Rect, stage: Stage): number {
  const half = Math.max(1, stage.w / 2)
  return clamp((half - (rect.x + rect.w / 2)) / half, -1, 1) * TILT_MAX
}

/**
 * Screen position of a flat window point after the tilt, the lift and the perspective.
 * This mirrors the CSS on .widget: `translateZ(lift) rotateY(tilt)` inside a
 * `perspective: 1600px` parent whose origin is the middle of the screen.
 */
export function project(rect: Rect, stage: Stage, lift: number, x: number, y: number): { x: number; y: number } {
  const cx = rect.x + rect.w / 2
  const tilt = tiltOf(rect, stage)
  const lx = x - cx
  const px = cx + lx * Math.cos(tilt)
  const pz = lift - lx * Math.sin(tilt)
  const scale = PERSPECTIVE / (PERSPECTIVE - pz)
  const ox = stage.w / 2
  const oy = stage.h / 2
  return { x: ox + (px - ox) * scale, y: oy + (y - oy) * scale }
}

/** The flat window point that appears at a screen position. Inverse of `project`. */
export function unproject(rect: Rect, stage: Stage, lift: number, sx: number, sy: number): { x: number; y: number } | null {
  const cx = rect.x + rect.w / 2
  const tilt = tiltOf(rect, stage)
  const ox = stage.w / 2
  const oy = stage.h / 2
  const dx = sx - ox
  const denom = PERSPECTIVE * Math.cos(tilt) - dx * Math.sin(tilt)
  if (Math.abs(denom) < 1e-6) return null
  const lx = (dx * (PERSPECTIVE - lift) - PERSPECTIVE * (cx - ox)) / denom
  const depth = PERSPECTIVE - (lift - lx * Math.sin(tilt))
  if (depth <= 1) return null
  const scale = PERSPECTIVE / depth
  return { x: cx + lx, y: (sy - oy) / scale + oy }
}

export type Picked = { index: number; zone: Zone; x: number; y: number }

/**
 * The window under a screen point. `items` are in drawing order, so the last one is on top.
 * A window's resize band belongs to it, so it also covers the windows underneath.
 */
export function pick(items: { rect: Rect; lift: number }[], stage: Stage, sx: number, sy: number): Picked | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    const flat = unproject(item.rect, stage, item.lift, sx, sy)
    if (!flat) continue
    const zone = zoneAt(item.rect, flat.x, flat.y)
    if (zone) return { index, zone, x: flat.x, y: flat.y }
  }
  return null
}

/** Lower case, with every run of punctuation turned into one space. */
export function plain(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Apps whose name matches the query: exact first, then names that start with it, then the rest. */
export function searchApps<T extends { name: string }>(programs: T[], query: string): T[] {
  const needle = plain(query)
  if (!needle) return programs.slice(0, 8)
  const scored: { app: T; rank: number }[] = []
  for (const app of programs) {
    const name = plain(app.name)
    const rank = name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : -1
    if (rank >= 0) scored.push({ app, rank })
  }
  scored.sort((a, b) => a.rank - b.rank || a.app.name.length - b.app.name.length)
  return scored.slice(0, 8).map((item) => item.app)
}
