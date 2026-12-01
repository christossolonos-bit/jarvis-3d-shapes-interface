import { grabPoint, isGrabbing } from './fingers'
import { createAimSmoother, handKeys, pickPrimary } from './hand-pointers'
import { coverRect } from './hub-math'
import { drawHandPins } from './pins'
import { createPropLayer } from './prop-layer'
import { createShapeMenu, type ShapeMenuHit } from './shape-menu'
import type { ShapeKind } from './shapes'
import type { Point } from './types'
import { createVision } from './vision'

const camera = document.querySelector('#camera') as HTMLVideoElement
const pins = document.querySelector('#pins') as HTMLCanvasElement
const world = document.querySelector('#world') as HTMLCanvasElement
const hint = document.querySelector('#hint') as HTMLDivElement
const stats = document.querySelector('#stats') as HTMLDivElement
const cursor = document.querySelector('#cursor') as HTMLDivElement
const pinsCtx = pins.getContext('2d')
const props = createPropLayer(world)
const menu = createShapeMenu(document.body)

let status = 'Starting camera'
let vision: Awaited<ReturnType<typeof createVision>> | null = null
let propLabel = 'Icosahedron'
const wasGrabbing = new Map<string, boolean>()
const aimSmoother = createAimSmoother()
let primaryKey: string | null = null
/** Last time each frame error was logged, so a repeating error does not flood the log. */
const errorLogged = new Map<string, number>()
let armedMenu: ShapeMenuHit | null = null
let wasAnyGrab = false
/** Shape was held over the trash — delete when the fist opens. */
let wasOverTrash = false

function showHint(text?: string): void {
  const next = text ?? status
  if (hint.textContent !== next) hint.textContent = next
}

function showStats(lines: string[]): void {
  const text = lines.join('\n')
  if (stats.textContent !== text) stats.textContent = text
}

function sizePins(): void {
  const dpr = window.devicePixelRatio || 1
  const w = window.innerWidth
  const h = window.innerHeight
  const pw = Math.round(w * dpr)
  const ph = Math.round(h * dpr)
  if (pins.width !== pw || pins.height !== ph) {
    pins.width = pw
    pins.height = ph
    pins.style.width = `${w}px`
    pins.style.height = `${h}px`
  }
  pinsCtx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  props.resize(w, h)
}

function tipScreen(point: Point, videoW: number, videoH: number, viewW: number, viewH: number): Point {
  const cover = coverRect(videoW, videoH, viewW, viewH)
  const sx = cover.x + point.x * cover.w
  const sy = cover.y + point.y * cover.h
  return { x: viewW - sx, y: sy }
}

async function openCamera(video: MediaTrackConstraints | true): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ video, audio: false })
}

async function startCamera(): Promise<void> {
  const attempts: Array<MediaTrackConstraints | true> = [
    { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    { facingMode: 'user' },
    true,
  ]
  let last: unknown = null
  for (const video of attempts) {
    try {
      const stream = await openCamera(video)
      camera.srcObject = stream
      await camera.play()
      const track = stream.getVideoTracks()[0]
      window.jarvis.log(`camera: ${track?.label || 'default'} ${JSON.stringify(track?.getSettings() ?? {})}`)
      return
    } catch (error) {
      last = error
      window.jarvis.log(`camera attempt failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const message = last instanceof Error ? last.message : String(last)
  if (/NotReadableError|Could not start|in use|busy/i.test(message)) {
    throw new Error('Camera is busy. Close Zoom/Teams/browser tabs using it, then run Start Jarvis.bat again.')
  }
  if (/NotAllowedError|Permission|denied/i.test(message)) {
    throw new Error('Camera permission was blocked. Allow the camera for Jarvis and try again.')
  }
  throw new Error(message || 'Could not open the camera.')
}

function castShape(kind: ShapeKind): void {
  const loaded = props.castShape(kind)
  propLabel = loaded.name
  status = loaded.replaced
    ? `${loaded.name} cast (replaced ${loaded.replaced}). Cap ${props.count()}/6.`
    : `${loaded.name} ready — fist move · two fists scale + turn · trash to delete.`
  showHint()
  window.jarvis.log(`shape cast: ${kind.id}`)
}

function confirmMenu(hit: ShapeMenuHit): void {
  if (hit.kind === 'card' && hit.shape) castShape(hit.shape)
}

function tick(): void {
  requestAnimationFrame(tick)
  sizePins()
  props.render()
  if (!vision || !pinsCtx || camera.readyState < 2) return
  try {
    const now = performance.now()
    const frame = vision.detect(camera, now, false)
    const viewW = window.innerWidth
    const viewH = window.innerHeight
    drawHandPins(pinsCtx, frame.hands, viewW, viewH, camera.videoWidth, camera.videoHeight)

    const keys = handKeys(frame.hands.map((hand) => hand.label))
    const liveKeys = new Set(keys)
    const handPtrs = frame.hands.map((hand, index) => {
      const key = keys[index]
      const prev = wasGrabbing.get(key) ?? false
      const grabbing = isGrabbing(hand.image, prev)
      const rawAim = grabbing ? grabPoint(hand.image) : hand.image[8]
      const aim = aimSmoother.next(key, rawAim, grabbing, now)
      const tip = tipScreen(aim, camera.videoWidth, camera.videoHeight, viewW, viewH)
      const edgeDown = grabbing && !prev
      wasGrabbing.set(key, grabbing)
      return { key, grabbing, tip, edgeDown }
    })
    for (const key of [...wasGrabbing.keys()]) {
      if (!liveKeys.has(key)) wasGrabbing.delete(key)
    }
    aimSmoother.keep(liveKeys)

    primaryKey = pickPrimary(handPtrs, primaryKey)
    const primary = handPtrs.find((h) => h.key === primaryKey)
    const grabCount = handPtrs.filter((h) => h.grabbing).length
    const anyGrab = grabCount > 0

    if (primary) {
      cursor.style.display = 'block'
      cursor.style.left = `${primary.tip.x}px`
      cursor.style.top = `${primary.tip.y}px`
      cursor.classList.toggle('pinch', anyGrab)
      cursor.classList.toggle('grab', anyGrab)
    } else {
      cursor.style.display = 'none'
      menu.setHover(null)
      armedMenu = null
    }

    let menuLine =
      grabCount >= 2
        ? 'Two fists: spread to scale · twist to turn'
        : 'Fist-grab to move · drop on trash to delete'
    let overMenu = false

    if (primary && !primary.grabbing) {
      menu.tickScroll(primary.tip.x, primary.tip.y, now)
      const hit = menu.hitTest(primary.tip.x, primary.tip.y)
      overMenu = Boolean(hit) && hit?.kind !== 'trash'
      if (hit?.kind === 'card' && hit.shape) {
        menu.setHover(hit.shape.id)
        armedMenu = hit
        menuLine = `Ready: ${hit.shape.name} — make a fist to cast`
      } else if (hit?.kind === 'scroll' && hit.scroll) {
        menu.setHover(null)
        armedMenu = null
        menuLine = hit.scroll === 'up' ? 'Scroll up' : 'Scroll down'
      } else if (hit?.kind === 'trash') {
        menu.setHover(null)
        armedMenu = null
        menuLine = 'Trash — drag a shape here'
      } else {
        menu.setHover(null)
        armedMenu = null
      }
    } else if (primary && primary.grabbing && grabCount < 2) {
      overMenu = Boolean(armedMenu)
    }

    if (primary?.edgeDown && armedMenu && grabCount < 2) {
      confirmMenu(armedMenu)
      armedMenu = null
      menu.setHover(null)
      overMenu = false
    }

    const drag = props.update({
      // Primary first, so a one-fist drag always follows the same hand as the cursor.
      hands: [...handPtrs]
        .sort((p, q) => Number(q.key === primaryKey) - Number(p.key === primaryKey))
        .map((h) => ({ x: h.tip.x, y: h.tip.y, grabbing: h.grabbing })),
      viewW,
      viewH,
      menuBlocks: overMenu && grabCount < 2,
    })
    if (drag.label) propLabel = drag.label

    // Trash: highlight while holding a shape over it; delete when the fist opens.
    const aimForTrash = primary?.tip ?? null
    const shapeScreen = props.activeScreen(viewW, viewH)
    const hoveringTrash = Boolean(
      (aimForTrash && menu.trashHit(aimForTrash.x, aimForTrash.y)) ||
        (shapeScreen && menu.trashHit(shapeScreen.x, shapeScreen.y)),
    )
    const trashHot = drag.held && hoveringTrash
    if (trashHot) wasOverTrash = true
    menu.setTrashHot(trashHot)

    if (wasAnyGrab && !anyGrab) {
      if (wasOverTrash || hoveringTrash) {
        const removed = props.removeActive()
        if (removed) {
          propLabel = ''
          status = `${removed} deleted.`
          showHint()
          window.jarvis.log(`trashed: ${removed}`)
        }
      }
      wasOverTrash = false
      menu.setTrashHot(false)
    }

    wasAnyGrab = anyGrab

    const grip = drag.dual ? 'two-hand scale + turn' : drag.held ? (trashHot ? 'drop on trash…' : 'moving') : ''
    const gesture =
      grabCount >= 2 ? 'two fists' : anyGrab ? 'fist grab' : frame.hands.length ? 'open / point' : 'no hand'

    showStats(
      [
        menuLine,
        propLabel ? `Active: ${propLabel}${grip ? ` · ${grip}` : ''}` : 'Active: none',
        `Shapes ${props.count()}/6 · ${gesture}`,
      ].filter(Boolean),
    )
  } catch (error) {
    // Skip the bad frame, but say why — at most once every 5 s per message.
    const message = error instanceof Error ? `${error.message}
${error.stack ?? ''}` : String(error)
    const now = performance.now()
    if (now - (errorLogged.get(message) ?? -Infinity) > 5000) {
      errorLogged.set(message, now)
      console.error(error)
      window.jarvis.log(`frame error: ${message}`)
    }
  }
}

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') void window.jarvis.quit()
})

window.addEventListener('resize', sizePins)

requestAnimationFrame(tick)

async function main(): Promise<void> {
  try {
    sizePins()
    showHint('Starting camera')
    await startCamera()
    status = 'Loading hand tracking'
    showHint()
    vision = await createVision(await window.jarvis.assets())
    status = 'Fist moves · two fists scale + turn · drag onto trash to delete.'
    showHint()
    window.jarvis.log('hands-only + trash ready')
  } catch (error) {
    status = error instanceof Error ? error.message : String(error)
    showHint()
    window.jarvis.log(status)
  }
}

void main()
