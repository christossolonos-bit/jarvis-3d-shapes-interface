import { coverRect, clamp } from './hub-math'
import type { FaceBox } from './types'

export type Box = { x: number; y: number; w: number; h: number }

export type BesideIcon = { id: string; name: string; rect: Box }

export type BesideLayout = {
  icons: BesideIcon[]
  add: Box
  trash: Box
  pane: Box | null
  side: 'left' | 'right'
}

function screenBox(face: FaceBox, cover: { x: number; y: number; w: number; h: number }): Box {
  return {
    x: cover.x + face.minX * cover.w,
    y: cover.y + face.minY * cover.h,
    w: Math.max(1, (face.maxX - face.minX) * cover.w),
    h: Math.max(1, (face.maxY - face.minY) * cover.h),
  }
}

export function layoutBeside(input: {
  face: FaceBox | null
  viewW: number
  viewH: number
  videoW: number
  videoH: number
  apps: { id: string; name: string }[]
  paneAspect: number | null
}): BesideLayout {
  const viewW = Math.max(1, input.viewW)
  const viewH = Math.max(1, input.viewH)
  const cover = coverRect(input.videoW, input.videoH, viewW, viewH)
  const person = input.face
    ? screenBox(input.face, cover)
    : { x: viewW * 0.42, y: viewH * 0.18, w: viewW * 0.22, h: viewH * 0.58 }
  const side = 'left' as const
  const count = input.apps.length + 2
  const gap = 14
  const size = clamp(Math.min(92, (Math.min(person.h, viewH - 80) - gap * (count - 1)) / count), 68, 92)
  const stackH = count * size + (count - 1) * gap
  let y = person.y + person.h / 2 - stackH / 2
  y = clamp(y, 28, Math.max(28, viewH - stackH - 28))
  const gapFromFace = clamp(person.w * 0.7, 110, 180)
  const x = Math.max(16, person.x - gapFromFace - size)
  const icons: BesideIcon[] = input.apps.map((app, index) => ({
    id: app.id,
    name: app.name,
    rect: { x, y: y + index * (size + gap), w: size, h: size },
  }))
  const add = { x, y: y + input.apps.length * (size + gap), w: size, h: size }
  const trash = { x, y: y + (input.apps.length + 1) * (size + gap), w: size, h: size }
  let pane: Box | null = null
  if (input.paneAspect && input.paneAspect > 0) {
    const paneH = clamp(Math.max(person.h * 1.2, viewH * 0.62), 420, viewH * 0.82)
    const paneW = clamp(paneH / input.paneAspect, 280, viewW * 0.48)
    const paneY = clamp(person.y + person.h / 2 - paneH / 2, 28, Math.max(28, viewH - paneH - 28))
    const paneX = clamp(person.x + person.w + gapFromFace, 16, Math.max(16, viewW - paneW - 16))
    pane = { x: paneX, y: paneY, w: paneW, h: paneH }
  }
  return { icons, add, trash, pane, side }
}
