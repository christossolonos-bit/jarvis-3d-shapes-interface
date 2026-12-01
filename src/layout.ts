import { clamp, contains, type Rect } from './input-map'
import type { FaceBox, Point } from './types'

const HEADER = 34
const MARGIN = 16
const CARD_ALPHA = 0.18
const CURSOR_ALPHA = 0.62

export type CardSpec = {
  appId: string
  name: string
  hwnd: string
  aspect: number
  status: 'opening' | 'live' | 'error'
  error?: string
}

export type AppSpec = { id: string; name: string }

export type SceneCard = CardSpec & {
  rect: Rect
  body: Rect
  active: boolean
}

export type SceneLauncherItem = {
  appId: string
  name: string
  open: boolean
  rect: Rect
}

export type Scene = {
  cursor: Point | null
  dock: Rect | null
  cards: SceneCard[]
  launcher: SceneLauncherItem[]
  cover: Rect
  hoveredCardId: string | null
  hoveredBodyId: string | null
  hoveredLauncherId: string | null
}

class Exp {
  private value = 0
  private ready = false

  constructor(private readonly alpha: number) {}

  reset(): void {
    this.ready = false
  }

  get has(): boolean {
    return this.ready
  }

  hold(): number {
    return this.value
  }

  next(target: number): number {
    if (!this.ready) {
      this.ready = true
      this.value = target
      return target
    }
    this.value += (target - this.value) * this.alpha
    return this.value
  }
}

function coverRect(srcW: number, srcH: number, dstW: number, dstH: number): Rect {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
    return { x: 0, y: 0, w: dstW, h: dstH }
  }
  const scale = Math.max(dstW / srcW, dstH / srcH)
  const w = srcW * scale
  const h = srcH * scale
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h }
}

export function createScene() {
  let viewW = 1280
  let viewH = 720
  let videoW = 0
  let videoH = 0
  let face: FaceBox | null = null
  let seenFace = false
  const boxMinX = new Exp(CARD_ALPHA)
  const boxMinY = new Exp(CARD_ALPHA)
  const boxMaxX = new Exp(CARD_ALPHA)
  const boxMaxY = new Exp(CARD_ALPHA)
  const cursorX = new Exp(CURSOR_ALPHA)
  const cursorY = new Exp(CURSOR_ALPHA)
  let cursor: Point | null = null
  let cards: CardSpec[] = []
  let apps: AppSpec[] = []
  let launcherOpen = false
  let activeId: string | null = null

  function smoothedFace(): FaceBox {
    if (face) {
      if (!seenFace) {
        boxMinX.reset()
        boxMinY.reset()
        boxMaxX.reset()
        boxMaxY.reset()
        seenFace = true
      }
      return {
        minX: boxMinX.next(face.minX),
        minY: boxMinY.next(face.minY),
        maxX: boxMaxX.next(face.maxX),
        maxY: boxMaxY.next(face.maxY),
      }
    }
    if (seenFace && boxMinX.has) {
      return {
        minX: boxMinX.hold(),
        minY: boxMinY.hold(),
        maxX: boxMaxX.hold(),
        maxY: boxMaxY.hold(),
      }
    }
    return { minX: 0.36, minY: 0.22, maxX: 0.64, maxY: 0.78 }
  }

  return {
    resize(width: number, height: number): void {
      viewW = width
      viewH = height
    },
    setVideoSize(width: number, height: number): void {
      videoW = width
      videoH = height
    },
    setFace(next: FaceBox | null): void {
      face = next
    },
    setCursor(next: Point | null): void {
      if (!next) {
        cursor = null
        cursorX.reset()
        cursorY.reset()
        return
      }
      cursor = { x: cursorX.next(next.x), y: cursorY.next(next.y) }
    },
    setCards(next: CardSpec[]): void {
      cards = next
    },
    setApps(next: AppSpec[]): void {
      apps = next
    },
    setLauncher(open: boolean): void {
      launcherOpen = open
    },
    setActive(id: string | null): void {
      activeId = id
    },
    frame(): Scene {
      const cover = coverRect(videoW, videoH, viewW, viewH)
      const box = smoothedFace()
      const leftPx = cover.x + box.minX * cover.w
      const rightPx = cover.x + box.maxX * cover.w
      const topPx = cover.y + box.minY * cover.h
      const bottomPx = cover.y + box.maxY * cover.h
      const centerY = (topPx + bottomPx) / 2
      const faceW = Math.max(1, rightPx - leftPx)
      const side = viewW - rightPx >= leftPx ? 'right' : 'left'

      let cardW = clamp(faceW * 1.35, 280, Math.min(680, viewW * 0.46))
      const drafts = cards.map((card) => {
        const aspect = card.aspect > 0.2 ? card.aspect : 0.75
        return { card, aspect, bodyH: cardW * aspect }
      })
      for (const draft of drafts) {
        const maxBody = viewH * 0.62
        if (draft.bodyH > maxBody) draft.bodyH = maxBody
      }
      let total =
        drafts.reduce((sum, draft) => sum + draft.bodyH + HEADER, 0) +
        Math.max(0, drafts.length - 1) * 12
      const available = viewH - MARGIN * 2
      if (drafts.length && total > available) {
        const scale = available / total
        cardW *= scale
        for (const draft of drafts) draft.bodyH *= scale
        total =
          drafts.reduce((sum, draft) => sum + draft.bodyH + HEADER, 0) +
          Math.max(0, drafts.length - 1) * 12
      }

      let top = clamp(centerY - total / 2, MARGIN, Math.max(MARGIN, viewH - MARGIN - total))
      let left = side === 'right' ? rightPx + 18 : leftPx - 18 - cardW
      left = clamp(left, MARGIN, Math.max(MARGIN, viewW - MARGIN - cardW))

      const placed: SceneCard[] = drafts.map((draft) => {
        const rect = { x: left, y: top, w: cardW, h: draft.bodyH + HEADER }
        const body = {
          x: rect.x + 8,
          y: rect.y + HEADER,
          w: Math.max(1, rect.w - 16),
          h: Math.max(1, draft.bodyH - 8),
        }
        top += rect.h + 12
        return { ...draft.card, rect, body, active: false }
      })

      const cursorPx = cursor
        ? { x: cover.x + cursor.x * cover.w, y: cover.y + cursor.y * cover.h }
        : null
      const hoveredCard = cursorPx
        ? placed.find((card) => contains(card.rect, cursorPx.x, cursorPx.y)) ?? null
        : null
      const hoveredBody = cursorPx
        ? placed.find((card) => contains(card.body, cursorPx.x, cursorPx.y)) ?? null
        : null
      if (hoveredCard) activeId = hoveredCard.appId
      for (const card of placed) card.active = card.appId === activeId

      const launcher: SceneLauncherItem[] = []
      if (launcherOpen && apps.length) {
        const itemW = 220
        const itemH = 64
        const gap = 12
        const stack = apps.length * itemH + (apps.length - 1) * gap
        const launchSide = placed.length === 0 ? side : side === 'right' ? 'left' : 'right'
        let itemX = launchSide === 'right' ? rightPx + 18 : leftPx - 18 - itemW
        itemX = clamp(itemX, MARGIN, Math.max(MARGIN, viewW - MARGIN - itemW))
        let itemY = clamp(centerY - stack / 2, MARGIN, Math.max(MARGIN, viewH - MARGIN - stack))
        for (const app of apps) {
          launcher.push({
            appId: app.id,
            name: app.name,
            open: cards.some((card) => card.appId === app.id && card.status !== 'error'),
            rect: { x: itemX, y: itemY, w: itemW, h: itemH },
          })
          itemY += itemH + gap
        }
      }

      let dock: Rect | null = null
      if (!placed.length && launcher.length === 0) {
        const markW = 78
        const markH = 56
        const markX = side === 'right' ? rightPx + 16 : leftPx - 16 - markW
        dock = {
          x: clamp(markX, MARGIN, Math.max(MARGIN, viewW - MARGIN - markW)),
          y: clamp(centerY - markH / 2, MARGIN, Math.max(MARGIN, viewH - MARGIN - markH)),
          w: markW,
          h: markH,
        }
      }

      const hoveredLauncher =
        cursorPx && launcherOpen
          ? launcher.find((item) => contains(item.rect, cursorPx.x, cursorPx.y)) ?? null
          : null

      return {
        cursor: cursorPx,
        dock,
        cards: placed,
        launcher,
        cover,
        hoveredCardId: hoveredCard?.appId ?? null,
        hoveredBodyId: hoveredBody?.appId ?? null,
        hoveredLauncherId: hoveredLauncher?.appId ?? null,
      }
    },
  }
}
