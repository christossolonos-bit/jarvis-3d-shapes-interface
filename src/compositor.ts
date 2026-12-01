import type { Scene, SceneCard, SceneLauncherItem } from './layout'
import type { Rect } from './input-map'

const CYAN = 'rgba(126, 224, 255, 0.92)'
const CYAN_DIM = 'rgba(126, 224, 255, 0.38)'
const INK = 'rgba(186, 230, 255, 0.92)'
const INK_DIM = 'rgba(186, 230, 255, 0.62)'
const AMBER = 'rgba(255, 196, 120, 0.95)'

export type DrawInput = {
  viewWidth: number
  viewHeight: number
  video: HTMLVideoElement | null
  scene: Scene
  captures: Map<string, CanvasImageSource>
  status: string
  pinching: boolean
}

function sourceSize(image: CanvasImageSource): { w: number; h: number } {
  if (image instanceof HTMLVideoElement) return { w: image.videoWidth, h: image.videoHeight }
  if (image instanceof HTMLImageElement) return { w: image.naturalWidth, h: image.naturalHeight }
  if (image instanceof HTMLCanvasElement) return { w: image.width, h: image.height }
  return { w: 0, h: 0 }
}

function drawContain(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: Rect,
): void {
  const size = sourceSize(image)
  if (size.w <= 0 || size.h <= 0) return
  const scale = Math.min(rect.w / size.w, rect.h / size.h)
  const w = size.w * scale
  const h = size.h * scale
  ctx.drawImage(image, rect.x + (rect.w - w) / 2, rect.y + (rect.h - h) / 2, w, h)
}

function traceRound(ctx: CanvasRenderingContext2D, rect: Rect, radius: number): void {
  ctx.beginPath()
  ctx.roundRect(rect.x, rect.y, rect.w, rect.h, radius)
}

function brackets(ctx: CanvasRenderingContext2D, rect: Rect): void {
  const len = 16
  const { x, y, w, h } = rect
  ctx.beginPath()
  ctx.moveTo(x, y + len)
  ctx.lineTo(x, y)
  ctx.lineTo(x + len, y)
  ctx.moveTo(x + w - len, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w, y + len)
  ctx.moveTo(x, y + h - len)
  ctx.lineTo(x, y + h)
  ctx.lineTo(x + len, y + h)
  ctx.moveTo(x + w - len, y + h)
  ctx.lineTo(x + w, y + h)
  ctx.lineTo(x + w, y + h - len)
  ctx.stroke()
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  card: SceneCard,
  captures: Map<string, CanvasImageSource>,
): void {
  ctx.save()
  traceRound(ctx, card.rect, 12)
  ctx.fillStyle = 'rgba(4, 12, 22, 0.72)'
  ctx.fill()
  if (card.active) {
    ctx.shadowColor = 'rgba(126, 224, 255, 0.45)'
    ctx.shadowBlur = 18
  }
  ctx.lineWidth = card.active ? 2 : 1
  ctx.strokeStyle = card.status === 'error' ? 'rgba(255, 140, 120, 0.85)' : card.active ? CYAN : CYAN_DIM
  ctx.stroke()
  ctx.shadowBlur = 0

  ctx.font = '600 13px Segoe UI, sans-serif'
  ctx.fillStyle = INK
  ctx.fillText(card.name, card.rect.x + 14, card.rect.y + 22)
  const label = card.status === 'live' ? 'live' : card.status === 'opening' ? 'opening' : 'error'
  ctx.font = '12px Segoe UI, sans-serif'
  ctx.fillStyle = INK_DIM
  ctx.fillText(label, card.rect.x + card.rect.w - 14 - ctx.measureText(label).width, card.rect.y + 22)

  if (card.status === 'live') {
    const image = captures.get(card.appId)
    ctx.save()
    traceRound(ctx, card.body, 8)
    ctx.clip()
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
    ctx.fillRect(card.body.x, card.body.y, card.body.w, card.body.h)
    if (image) drawContain(ctx, image, card.body)
    ctx.restore()
  } else {
    ctx.font = '14px Segoe UI, sans-serif'
    ctx.fillStyle = INK
    const text = card.error ?? 'Opening…'
    ctx.fillText(text, card.body.x + 8, card.body.y + 24, card.body.w - 16)
  }
  ctx.restore()
}

function drawLauncherItem(
  ctx: CanvasRenderingContext2D,
  item: SceneLauncherItem,
  hovered: boolean,
): void {
  ctx.save()
  traceRound(ctx, item.rect, 22)
  ctx.fillStyle = hovered ? 'rgba(10, 28, 42, 0.82)' : 'rgba(4, 12, 22, 0.66)'
  ctx.fill()
  ctx.lineWidth = hovered ? 2 : 1
  ctx.strokeStyle = hovered ? CYAN : CYAN_DIM
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(item.rect.x + 22, item.rect.y + item.rect.h / 2, 5, 0, Math.PI * 2)
  ctx.fillStyle = item.open ? CYAN : 'rgba(126, 224, 255, 0.25)'
  ctx.fill()
  ctx.font = '600 18px Segoe UI, sans-serif'
  ctx.fillStyle = INK
  ctx.fillText(item.name, item.rect.x + 40, item.rect.y + item.rect.h / 2 + 6)
  if (hovered) {
    ctx.font = '13px Segoe UI, sans-serif'
    ctx.fillStyle = 'rgba(255, 196, 120, 0.95)'
    const cue = 'pinch'
    ctx.fillText(cue, item.rect.x + item.rect.w - 16 - ctx.measureText(cue).width, item.rect.y + item.rect.h / 2 + 5)
  }
  ctx.restore()
}

export function drawHud(ctx: CanvasRenderingContext2D, input: DrawInput): void {
  const { viewWidth, viewHeight, video, scene, captures, status, pinching } = input
  ctx.clearRect(0, 0, viewWidth, viewHeight)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, viewWidth, viewHeight)

  if (video && video.readyState >= 2 && scene.cover.w > 0) {
    const { x, y, w, h } = scene.cover
    ctx.save()
    ctx.translate(x + w / 2, y + h / 2)
    ctx.scale(-1, 1)
    ctx.drawImage(video, -w / 2, -h / 2, w, h)
    ctx.restore()
  }

  const vignette = ctx.createRadialGradient(
    viewWidth / 2,
    viewHeight / 2,
    viewWidth * 0.2,
    viewWidth / 2,
    viewHeight / 2,
    viewWidth * 0.72,
  )
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)')
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.5)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, viewWidth, viewHeight)

  if (scene.dock) {
    ctx.save()
    ctx.strokeStyle = 'rgba(126, 224, 255, 0.45)'
    ctx.lineWidth = 1.5
    brackets(ctx, scene.dock)
    ctx.restore()
  }

  for (const card of scene.cards) drawCard(ctx, card, captures)
  for (const item of scene.launcher) {
    drawLauncherItem(ctx, item, item.appId === scene.hoveredLauncherId)
  }

  if (scene.cursor) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(scene.cursor.x, scene.cursor.y, pinching ? 16 : 13, 0, Math.PI * 2)
    ctx.strokeStyle = pinching ? AMBER : CYAN
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(scene.cursor.x, scene.cursor.y, 3, 0, Math.PI * 2)
    ctx.fillStyle = pinching ? AMBER : CYAN
    ctx.fill()
    ctx.restore()
  }

  const hint = status || 'Open palm for apps    pinch to click    fist to close    Esc exits'
  ctx.save()
  ctx.font = '13px Segoe UI, sans-serif'
  ctx.fillStyle = 'rgba(186, 230, 255, 0.78)'
  ctx.textAlign = 'center'
  ctx.fillText(hint, viewWidth / 2, viewHeight - 22)
  ctx.restore()
}
